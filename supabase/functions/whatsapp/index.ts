// WhatsApp for school fees and parent communication (Evolution API + Gemini).
//
//   POST ?hook=<secret>        Evolution webhook. Incoming messages are logged; payment receipts
//                              are read by Gemini, matched to a family, and sent to the
//                              proprietress with a link to confirm.
//   POST { action, ... }       The app. Finance staff (signed in) or the proprietress's link (token).
//
// Deployed with verify_jwt off: the webhook has no Supabase login, and every action checks the
// caller itself (staff JWT + duty, or the secret token in the confirmation link).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";
import { decodeBase64, encodeBase64 } from "jsr:@std/encoding@1/base64";
import * as wa from "./evolution.ts";
import { draftLetter, draftTemplate, geminiConfigured, readPayment, writeMessage } from "./gemini.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Problem extends Error { constructor(msg: string, public status = 400) { super(msg); } }

const db: SupabaseClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const naira = (n: number | string | null | undefined) =>
  "₦" + Number(n ?? 0).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const longDate = (d: string | null | undefined) =>
  d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
const lagosToday = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
const titleCase = (s: string) => String(s ?? "").toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
/** "Mrs. Eyen", "Mr. Eyen" or "Mr. and Mrs. Eyen" (same rule as the app's messages.js). */
function parentName(f: any, to: string | null): string {
  const s = f?.surname ? titleCase(f.surname) : "";
  if (!s) return "Parent";
  if (to === "mother") return `Mrs. ${s}`;
  if (to === "father") return `Mr. ${s}`;
  if (f.mother_phone && !f.father_phone) return `Mrs. ${s}`;
  if (f.father_phone && !f.mother_phone) return `Mr. ${s}`;
  return `Mr. and Mrs. ${s}`;
}
const PURPOSES: Record<string, string> = { school_fees: "School fees", uniform: "Uniform", lesson: "Lesson fee", books: "Books", other: "Other" };
type Item = { purpose: string; amount: number; description?: string | null };
/** The parts of a payment that are not school fees, cleaned. */
function cleanItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((i: any) => ({
    purpose: PURPOSES[i?.purpose] && i.purpose !== "school_fees" ? String(i.purpose) : "other",
    amount: Math.round(Number(i?.amount) * 100) / 100,
    description: i?.description ? String(i.description).slice(0, 120) : null,
  })).filter((i) => i.amount > 0);
}
const itemText = (i: Item) => `${i.purpose === "other" ? (i.description || "Other") : PURPOSES[i.purpose]}${i.purpose !== "other" && i.description ? ` (${i.description})` : ""}`;
const itemsTotal = (items: Item[]) => items.reduce((a, i) => a + i.amount, 0);

async function webhookSecret(): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("whatsapp-webhook")));
  return Array.from(sig.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}
const webhookUrl = async () => `${Deno.env.get("SUPABASE_URL")}/functions/v1/whatsapp?hook=${await webhookSecret()}`;

function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return encodeBase64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function settings() {
  const { data, error } = await db.from("school_settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}

// ------------------------------------------------------------------ who is calling
type Staff = { id: string; isAdmin: boolean; isSuper: boolean; isFinance: boolean; name: string };
async function staffFrom(req: Request): Promise<Staff | null> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  if (!data?.user) return null;
  const { data: p } = await db.from("profiles").select("id, role, roles, full_name, super_admin").eq("id", data.user.id).maybeSingle();
  if (!p) return null;
  const isSuper = !!p.super_admin;
  const isAdmin = isSuper || p.role === "admin";
  return { id: p.id, isAdmin, isSuper, isFinance: isAdmin || (p.roles ?? []).includes("finance"), name: p.full_name };
}
function mustBeFinance(s: Staff | null): Staff {
  if (!s?.isFinance) throw new Problem("Only financial administrators can do this.", 403);
  return s;
}

// ------------------------------------------------------------------ logging
async function logMessage(row: Record<string, unknown>) {
  const { data } = await db.from("wa_messages").insert(row).select("id").single();
  return data?.id as string | undefined;
}
async function send(to: string, text: string, log: Record<string, unknown>) {
  const problem = wa.configured();
  if (problem) throw new Problem(problem, 503);
  try {
    const id = await wa.sendText(to, text);
    await logMessage({ ...log, direction: "out", phone: wa.intlPhone(to), body: text, wa_id: id, status: "sent" });
    return id;
  } catch (e) {
    await logMessage({ ...log, direction: "out", phone: wa.intlPhone(to), body: text, status: "failed", error: String((e as Error).message) });
    throw e;
  }
}

// ------------------------------------------------------------------ family facts
async function familyFacts(familyId: string, termId: string | null) {
  const [fam, kids, status] = await Promise.all([
    db.from("families").select("id, surname, father_name, mother_name, father_phone, mother_phone").eq("id", familyId).single(),
    db.from("students").select("surname, first_name, other_names, child_order, classes(name)").eq("family_id", familyId).eq("active", true).order("child_order"),
    termId ? db.from("fee_followup_status").select("*").eq("family_id", familyId).eq("term_id", termId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (fam.error) throw fam.error;
  const children = (kids.data ?? []).map((k: any) => ({
    name: [k.first_name, k.surname].filter(Boolean).join(" ").toUpperCase() || k.surname,
    first_name: k.first_name, class: k.classes?.name ?? "",
  }));
  return { family: fam.data, children, status: status.data as any };
}
const mainPhone = (f: any) => f?.mother_phone || f?.father_phone || null;
/** "mother" or "father": who the confirmation goes to, for Mrs./Mr. in the greeting. */
function recipientOf(claim: any, f: any): string | null {
  if (claim.source === "whatsapp" && claim.sender_phone) {
    const k = wa.phoneKey(claim.sender_phone);
    if (f.mother_phone && wa.phoneKey(f.mother_phone) === k) return "mother";
    if (f.father_phone && wa.phoneKey(f.father_phone) === k) return "father";
    return null;
  }
  return f.mother_phone ? "mother" : f.father_phone ? "father" : null;
}

// ------------------------------------------------------------------ approval request to the proprietress
async function requestApproval(claimId: string, by: Staff | null) {
  const s = await settings();
  if (!s.proprietress_phone) throw new Problem("Add the proprietress's WhatsApp number in Finance → Settings.");
  if (!s.app_url) throw new Problem("Add the app's web address in Finance → Settings so the confirmation link opens it.");
  const { data: c, error } = await db.from("payment_claims").select("*").eq("id", claimId).single();
  if (error) throw error;
  if (!c.family_id) throw new Problem("Choose the family this payment belongs to first.");
  if (!(Number(c.amount) > 0)) throw new Problem("Type the amount first.");
  if (["approved", "sent"].includes(c.status)) throw new Problem("This payment is already confirmed.");
  const termId = c.term_id ?? s.fees_term_id;
  const { family, children, status } = await familyFacts(c.family_id, termId);
  const token = newToken();
  const recorded = !!c.payment_id;
  const items = cleanItems(c.items);
  const feePart = Number(c.amount) - itemsTotal(items);
  const balanceNow = Number(status?.balance ?? 0);
  const after = recorded ? balanceNow : balanceNow - feePart;
  const lines = [
    `*Payment to confirm* (${c.source === "whatsapp" ? "sent on WhatsApp" : "recorded at the office"})`,
    "",
    `Family: *${family.surname}*`,
    children.length ? `Children: ${children.map((k) => `${k.name} (${k.class})`).join(", ")}` : "",
    `Amount: *${naira(c.amount)}*${c.method ? ` · ${c.method}` : ""}${c.paid_on ? ` · ${longDate(c.paid_on)}` : ""}`,
    items.length ? `Split: school fees ${naira(feePart)}, ${items.map((i) => `${itemText(i).toLowerCase()} ${naira(i.amount)}`).join(", ")}` : "",
    c.reference ? `Reference: ${c.reference}` : "",
    c.source === "whatsapp" ? `From: +${wa.intlPhone(c.sender_phone)}${c.sender_name ? ` (${c.sender_name})` : ""}` : "",
    c.ai?.duplicate ? `⚠️ ${c.ai.duplicate}` : "",
    c.ai?.beneficiary_ok === false ? "⚠️ The receipt does not show the school's account as the receiver." : "",
    "",
    recorded ? `Balance after this payment: ${naira(after)}` : `Balance now: ${naira(balanceNow)} → after this payment: ${naira(after)}`,
    Number(status?.brought_forward) > 0 ? `Last term's outstanding still unpaid: ${naira(Math.max(0, Number(status.brought_forward) - Number(status.paid) - (recorded ? 0 : feePart)))}` : "",
    "",
    "Tap to see the receipt, confirm the payment and send the parent's confirmation:",
    `${String(s.app_url).replace(/\/+$/, "").replace(/#.*$/, "")}/#/confirm/${token}`,
  ].filter((l, i, a) => l !== "" || (a[i - 1] ?? "") !== "");
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n");
  await db.from("payment_claims").update({
    token, token_expires_at: new Date(Date.now() + 14 * 86400_000).toISOString(), status: "awaiting_approval",
    approval_requested_at: new Date().toISOString(), term_id: termId, error: null,
  }).eq("id", c.id);
  await send(s.proprietress_phone, text, { kind: "approval_request", claim_id: c.id, family_id: c.family_id, sent_by: by?.id ?? null });
  return { ok: true };
}

// ------------------------------------------------------------------ the confirmation link
async function claimFor(body: any, staff: Staff | null) {
  if (body.token) {
    const { data } = await db.from("payment_claims").select("*").eq("token", String(body.token)).maybeSingle();
    if (!data) throw new Problem("This link is not valid any more.", 404);
    if (data.token_expires_at && new Date(data.token_expires_at) < new Date() && !["approved", "sent"].includes(data.status)) {
      throw new Problem("This link has expired. Ask the office to send it again.", 410);
    }
    return { claim: data, via: "link" };
  }
  if (!staff?.isSuper) throw new Problem("Only a super admin (the proprietress or the owner) can confirm payments in the app.", 403);
  const { data, error } = await db.from("payment_claims").select("*").eq("id", body.claim_id).single();
  if (error) throw new Problem("Payment not found", 404);
  return { claim: data, via: "app" };
}

async function claimView(claim: any) {
  const s = await settings();
  const termId = claim.term_id ?? s.fees_term_id;
  const [{ family, children, status }, term, terms, tpl, receipt] = await Promise.all([
    familyFacts(claim.family_id, termId),
    db.from("terms").select("id, name, session").eq("id", termId).maybeSingle(),
    db.from("terms").select("id, name, session, is_current").order("session").order("name"),
    db.from("comm_templates").select("body").eq("key", "payment_confirmation").maybeSingle(),
    claim.receipt_path ? db.storage.from("finance").createSignedUrl(claim.receipt_path, 3600) : Promise.resolve({ data: null }),
  ]);
  return {
    claim: {
      id: claim.id, status: claim.status, source: claim.source, amount: claim.amount, paid_on: claim.paid_on, method: claim.method,
      reference: claim.reference, message_text: claim.message_text, sender_name: claim.sender_name,
      sender_phone: claim.sender_phone ? `+${wa.intlPhone(claim.sender_phone)}` : null,
      summary: claim.ai?.summary ?? null, warnings: [claim.ai?.duplicate, claim.ai?.beneficiary_ok === false ? "The receipt does not show the school's account as the receiver." : null].filter(Boolean),
      recorded: !!claim.payment_id, confirmation_text: claim.confirmation_text, confirmation_sent_at: claim.confirmation_sent_at,
      payoff_date: claim.payoff_date, carry_forward: claim.carry_forward, error: claim.error,
      items: cleanItems(claim.items),
    },
    recipients: confirmationRecipients(claim, family, true).map((r) => ({ to: r.to, name: parentName(family, r.to), ending: wa.intlPhone(r.phone).slice(-4) })),
    family: {
      surname: family.surname, father_name: family.father_name, mother_name: family.mother_name,
      mother_phone: !!family.mother_phone, father_phone: !!family.father_phone, has_phone: !!(claim.sender_phone || mainPhone(family)),
      to: recipientOf(claim, family),
    },
    children,
    status: status && {
      fees_after_discount: status.fees_after_discount, brought_forward: status.brought_forward, total_due: status.total_due,
      paid: status.paid, balance: status.balance,
    },
    term: term.data, terms: terms.data,
    settings: { resumption_date: s.resumption_date, payoff_date: s.payoff_date, accountant_phone: s.accountant_phone, proprietress_name: s.proprietress_name },
    template: tpl.data?.body ?? "",
    receipt_url: (receipt as any).data?.signedUrl ?? null,
  };
}

async function approve(body: any, staff: Staff | null) {
  const { claim, via } = await claimFor(body, staff);
  const both = body.both !== false;
  if (["approved", "sent"].includes(claim.status) && claim.payment_id) {
    if (claim.status === "approved" && body.resend) return deliverConfirmation(claim.id, claim.confirmation_text, staff, both);
    return { ok: true, already: true, status: claim.status };
  }
  if (!["new", "awaiting_approval"].includes(claim.status)) throw new Problem("This payment was marked as not received.");
  const message = String(body.message ?? "").trim();
  if (!message) throw new Problem("The confirmation message is empty.");
  // a payment already recorded keeps its amount; the split can still be changed here
  const amount = claim.payment_id ? Number(claim.amount) : Number(body.amount ?? claim.amount);
  if (!(amount > 0)) throw new Problem("The amount is missing.");
  const items = cleanItems(body.items ?? claim.items);
  if (items.some((i) => i.purpose === "other" && !i.description)) throw new Problem('Say what the "other" part is for.');
  const feePart = Math.round((amount - itemsTotal(items)) * 100) / 100;
  if (feePart < 0) throw new Problem("The uniform, lesson and other parts add up to more than the amount paid.");
  const savedItems = cleanItems(claim.items);
  const savedFeePart = Number(claim.amount) - itemsTotal(savedItems);
  const resplit = !!claim.payment_id && JSON.stringify(items) !== JSON.stringify(savedItems);
  const termId = claim.term_id ?? (await settings()).fees_term_id;

  // Check the figures the proprietress saw are still right before anything is recorded.
  const { status } = await familyFacts(claim.family_id, termId);
  if (!status) throw new Problem("This family has no bill for the term.");
  const expected = claim.payment_id ? Number(status.balance) + savedFeePart - feePart : Number(status.balance) - feePart;
  if (body.expected_balance !== undefined && Math.abs(expected - Number(body.expected_balance)) > 0.5) {
    return { ok: false, changed: true, error: `The tracker changed while you were looking (balance after payment is now ${naira(expected)}). Please check the message again.` };
  }

  // Lock the claim so a double tap cannot record the payment twice.
  const lock = await db.from("payment_claims").update({
    status: "approved", approved_at: new Date().toISOString(), approved_via: via, approved_by: staff?.id ?? null,
    amount, items, paid_on: body.paid_on || claim.paid_on || lagosToday(), method: body.method || claim.method, reference: body.reference ?? claim.reference,
    payoff_date: body.payoff_date || null, carry_forward: !!body.carry_forward, confirmation_text: message, term_id: termId,
  }).eq("id", claim.id).in("status", ["new", "awaiting_approval"]).select("*").maybeSingle();
  if (!lock.data) return { ok: true, already: true };
  const c = lock.data;

  if (!c.payment_id) {
    const group = c.group_id ?? crypto.randomUUID();
    const base = {
      family_id: c.family_id, term_id: termId, paid_on: c.paid_on, method: c.method, reference: c.reference,
      recorded_by: staff?.id ?? null, source: c.source === "whatsapp" ? "whatsapp" : "office", group_id: group, confirmed: true,
    };
    const rows = [
      ...(feePart > 0 ? [{ ...base, amount: feePart, purpose: "school_fees" }] : []),
      ...items.map((i) => ({ ...base, amount: i.amount, purpose: i.purpose, description: i.description })),
    ];
    const pay = await db.from("payments").insert(rows).select("id, purpose");
    if (pay.error) {
      await db.from("payment_claims").update({ status: claim.status, error: pay.error.message }).eq("id", c.id);
      throw pay.error;
    }
    const first = pay.data.find((r: any) => r.purpose === "school_fees") ?? pay.data[0];
    await db.from("payment_claims").update({ payment_id: first.id, group_id: group }).eq("id", c.id);
  } else {
    if (resplit) {
      const r = await db.rpc("resplit_payment", { p_payment: c.payment_id, p_items: items });
      if (r.error) {
        await db.from("payment_claims").update({ status: claim.status, items: claim.items, error: r.error.message }).eq("id", c.id);
        throw new Problem(r.error.message);
      }
    }
    // recorded at the office: those rows are now confirmed and only a super admin can change them
    const { data: now } = await db.from("payment_claims").select("payment_id, group_id").eq("id", c.id).single();
    if (now?.payment_id) await db.from("payments").update({ confirmed: true }).eq("id", now.payment_id);
    if (now?.group_id) await db.from("payments").update({ confirmed: true }).eq("group_id", now.group_id).eq("family_id", c.family_id);
  }
  return deliverConfirmation(c.id, message, staff, both);
}

/** Who gets the confirmation: the parent who sent the receipt first, then the other parent. */
function confirmationRecipients(c: any, f: any, both: boolean): { phone: string; to: string | null }[] {
  const list: { phone: string; to: string | null }[] = [];
  const add = (phone: string | null | undefined, to: string | null) => {
    if (!phone || wa.intlPhone(phone).length < 10) return;
    const k = wa.phoneKey(phone);
    if (!list.some((r) => wa.phoneKey(r.phone) === k)) list.push({ phone, to });
  };
  if (c.source === "whatsapp" && c.sender_phone) add(c.sender_phone, recipientOf(c, f));
  if (both || !list.length) { add(f.mother_phone, "mother"); add(f.father_phone, "father"); }
  return both ? list : list.slice(0, 1);
}

async function deliverConfirmation(claimId: string, message: string, staff: Staff | null, both = true) {
  const { data: c } = await db.from("payment_claims").select("*").eq("id", claimId).single();
  const { family, status } = await familyFacts(c.family_id, c.term_id);
  const to = confirmationRecipients(c, family, both);
  if (!to.length) {
    await db.from("payment_claims").update({ error: "No WhatsApp number for this family." }).eq("id", c.id);
    return { ok: true, recorded: true, sent: false, balance: status?.balance, error: "Payment recorded. This family has no WhatsApp number, so print or call instead." };
  }
  // the message was written to the first parent; the other parent's greeting uses their own name
  const writtenFor = parentName(family, recipientOf(c, family));
  const sent: string[] = [];
  const failed: string[] = [];
  let firstId: string | null = null;
  for (const r of to) {
    const name = parentName(family, r.to);
    const text = name === writtenFor ? message : message.replace(writtenFor, name);
    try {
      const id = await send(r.phone, text, { kind: "payment_confirmation", claim_id: c.id, family_id: c.family_id, sent_by: staff?.id ?? null });
      firstId ??= id;
      sent.push(name);
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message}`);
    }
  }
  if (sent.length) {
    await db.from("payment_claims").update({
      status: "sent", confirmation_sent_at: new Date().toISOString(), confirmation_wa_id: firstId,
      error: failed.length ? `Not sent to ${failed.join("; ")}` : null,
    }).eq("id", c.id);
    return { ok: true, recorded: true, sent: true, sent_to: sent, message_id: firstId, balance: status?.balance,
      warning: failed.length ? `Not sent to ${failed.join("; ")}` : null };
  }
  await db.from("payment_claims").update({ error: failed.join("; ") }).eq("id", c.id);
  return { ok: true, recorded: true, sent: false, balance: status?.balance, error: `Payment recorded, but the message did not go: ${failed.join("; ")}` };
}

// ------------------------------------------------------------------ incoming WhatsApp messages
function phoneOf(d: any): string {
  const candidates = [d?.key?.senderPn, d?.key?.remoteJidAlt, d?.senderPn, d?.key?.remoteJid];
  for (const j of candidates) {
    if (typeof j === "string" && j.includes("@s.whatsapp.net")) return j.split("@")[0];
  }
  // "…@lid" is WhatsApp's hidden id, not a phone number: the family is then found by name
  const jid = String(d?.key?.remoteJid ?? "");
  return jid.endsWith("@lid") ? "" : jid.split("@")[0];
}
/**
 * WhatsApp wraps some messages: disappearing chats, view-once pictures, edited messages, a
 * document with a caption, a picture in an album. The picture or text is inside.
 */
const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension",
  "documentWithCaptionMessage", "editedMessage", "associatedChildMessage", "groupMentionedMessage", "botInvokeMessage"];
function unwrap(m: any): any {
  for (let i = 0; i < 5 && m; i++) {
    const w = WRAPPERS.find((k) => m[k]?.message);
    if (!w) break;
    m = m[w].message;
  }
  return m ?? {};
}
/** The kind of message, for the log when it is neither text nor a picture/PDF. */
const kindOf = (m: any) => Object.keys(m ?? {}).filter((k) => k.endsWith("Message")).join(", ");

function textOf(m: any): string {
  return m?.conversation ?? m?.extendedTextMessage?.text ?? m?.imageMessage?.caption ?? m?.documentMessage?.caption ??
    m?.documentWithCaptionMessage?.message?.documentMessage?.caption ?? "";
}
function mediaOf(m: any): { mimetype: string; fileName?: string } | null {
  const doc = m?.documentMessage ?? m?.documentWithCaptionMessage?.message?.documentMessage;
  if (m?.imageMessage) return { mimetype: m.imageMessage.mimetype ?? "image/jpeg" };
  if (doc && /pdf|image/.test(doc.mimetype ?? "")) return { mimetype: doc.mimetype, fileName: doc.fileName };
  return null;
}
const looksLikePayment = (t: string) => /\d{3,}|\d+\s*k\b|paid|payment|pay|transfer|receipt|deposit|fees?|sent|credit|teller|pos/i.test(t);

async function matchFamily(phone: string, reading: { payer_name: string | null; child_names: string[] }, senderName: string) {
  const key = wa.phoneKey(phone);
  const { data: fams } = await db.from("families").select("id, surname, father_phone, mother_phone, father_name, mother_name");
  const byPhone = (fams ?? []).filter((f) => [f.father_phone, f.mother_phone].some((p) => p && wa.phoneKey(p) === key));
  if (byPhone.length === 1) return { id: byPhone[0].id, note: "Matched by WhatsApp number" };
  const words = [reading.payer_name, senderName, ...reading.child_names].filter(Boolean).join(" ").toUpperCase().split(/[^A-Z]+/).filter((w) => w.length > 2);
  const pool = byPhone.length > 1 ? byPhone : fams ?? [];
  // a surname kept as two words ("JATTO BARTHOLOMEW") matches on either word
  const byName = pool.filter((f) => String(f.surname ?? "").toUpperCase().split(/[^A-Z]+/).filter((w) => w.length > 2).some((w) => words.includes(w)));
  if (byName.length === 1) return { id: byName[0].id, note: byPhone.length > 1 ? "Number shared by families; matched by surname" : "Matched by surname — please check" };
  return { id: null, note: byPhone.length > 1 ? "This number is on more than one family" : "No family has this number — choose the family" };
}

async function duplicateOf(familyId: string, amount: number, paidOn: string | null, exceptClaim?: string) {
  const day = paidOn ?? lagosToday();
  const from = new Date(new Date(day).getTime() - 3 * 86400_000).toISOString().slice(0, 10);
  const to = new Date(new Date(day).getTime() + 3 * 86400_000).toISOString().slice(0, 10);
  const [p, c] = await Promise.all([
    db.from("payments").select("id, paid_on").eq("family_id", familyId).eq("amount", amount).gte("paid_on", from).lte("paid_on", to).limit(1),
    db.from("payment_claims").select("id").eq("family_id", familyId).eq("amount", amount).not("status", "in", "(rejected,not_payment)")
      .gte("created_at", new Date(Date.now() - 4 * 86400_000).toISOString()).neq("id", exceptClaim ?? "00000000-0000-0000-0000-000000000000").limit(1),
  ]);
  if (p.data?.length) return `A payment of ${naira(amount)} dated ${p.data[0].paid_on} is already recorded for this family. This may be the same payment.`;
  if (c.data?.length) return `This family sent a ${naira(amount)} payment in the last few days. This may be the same payment.`;
  return null;
}

async function incoming(d: any, event: any, again?: { logId: string }) {
  const key = d?.key ?? {};
  const jid = String(key.remoteJid ?? "");
  if (key.fromMe || !jid || jid.endsWith("@g.us") || jid.endsWith("@broadcast") || jid.endsWith("@newsletter")) return;
  const waId = String(key.id ?? "");
  if (waId && !again) {
    const seen = await db.from("wa_messages").select("id").eq("wa_id", waId).eq("direction", "in").limit(1);
    if (seen.data?.length) return; // webhook retry
  }
  const phone = phoneOf(d);
  const m = unwrap(d.message ?? {});
  const text = textOf(m);
  const media = mediaOf(m);
  const senderName = d.pushName ?? "";
  const s = await settings();
  const body = text || (media ? "(attachment)" : `(message${kindOf(m) ? `: ${kindOf(m)}` : ""})`);
  const logId = again?.logId ?? await logMessage({
    direction: "in", phone: phone ? wa.intlPhone(phone) : null, body, wa_id: waId || null,
    status: "received", kind: "other", file_name: media?.fileName ?? null,
  });
  if (again?.logId) await db.from("wa_messages").update({ body, file_name: media?.fileName ?? null }).eq("id", again.logId);
  if (phone && s.proprietress_phone && wa.phoneKey(phone) === wa.phoneKey(s.proprietress_phone)) return;
  if (!media && !looksLikePayment(text)) return;
  if (geminiConfigured()) return;

  let file: { base64: string; mimetype: string } | null = null;
  if (media) {
    const inline = m.base64 ?? d.base64 ?? event?.data?.message?.base64;
    file = inline ? { base64: String(inline).replace(/^data:[^,]+,/, ""), mimetype: media.mimetype } : await wa.mediaBase64({ key, message: d.message ?? m });
  }
  const reading = await readPayment(text, file, {
    today: lagosToday(), sender: senderName,
    bank: [s.bank_name, s.bank_account, s.account_name].filter(Boolean).join(", ") || "Unique Star International School",
  });
  if (!reading.is_payment) {
    if (logId) await db.from("wa_messages").update({ body: `${text || "(attachment)"}\n— ${reading.summary}` }).eq("id", logId);
    return;
  }
  const match = await matchFamily(phone, reading, senderName);
  const ai: Record<string, unknown> = { ...reading };
  if (match.id && reading.amount) ai.duplicate = await duplicateOf(match.id, reading.amount, reading.paid_on);

  const { data: claim, error } = await db.from("payment_claims").insert({
    source: "whatsapp", wa_message_id: waId || null, sender_phone: phone ? wa.intlPhone(phone) : null, sender_name: senderName || null,
    message_text: text || null, family_id: match.id, term_id: s.fees_term_id, amount: reading.amount, paid_on: reading.paid_on ?? lagosToday(),
    method: reading.method ?? "Transfer", reference: reading.reference, ai, match_note: match.note,
  }).select("id").single();
  if (error) { if (error.code === "23505") return; throw error; }

  if (file) {
    const ext = file.mimetype.includes("pdf") ? "pdf" : file.mimetype.includes("png") ? "png" : "jpg";
    const path = `receipts/${claim.id}.${ext}`;
    const up = await db.storage.from("finance").upload(path, decodeBase64(file.base64), { contentType: file.mimetype, upsert: true });
    if (!up.error) await db.from("payment_claims").update({ receipt_path: path }).eq("id", claim.id);
  }
  if (logId) await db.from("wa_messages").update({ kind: "payment_claim", claim_id: claim.id, family_id: match.id }).eq("id", logId);

  // Clear cases go straight to the proprietress; anything unsure waits for the office to check.
  if (match.id && reading.amount && reading.confidence >= 0.7 && !ai.duplicate && reading.beneficiary_ok !== false) {
    await requestApproval(claim.id, null).catch((e) => db.from("payment_claims").update({ error: (e as Error).message }).eq("id", claim.id));
  }
  // no thank-you for a message read again later, or when WhatsApp hid the number
  if (s.auto_ack && phone && !again) await thankForReceipt(phone, senderName, match.id, claim.id, Number(s.ack_delay_seconds ?? 60));
}

/**
 * A short thank-you to the parent, sent after a pause so it does not read like a robot, and only
 * once when several receipts arrive together. The confirmation itself follows from the proprietress.
 */
async function thankForReceipt(phone: string, senderName: string, familyId: string | null, claimId: string, delaySeconds: number) {
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: first } = await db.from("payment_claims").select("id").eq("sender_phone", wa.intlPhone(phone))
    .gte("created_at", since).order("created_at").limit(1);
  if (first?.[0] && first[0].id !== claimId) return; // already thanked for this batch
  await new Promise((r) => setTimeout(r, Math.min(110, Math.max(0, delaySeconds)) * 1000));
  let name = senderName;
  if (familyId) {
    const { data: f } = await db.from("families").select("surname, mother_phone, father_phone").eq("id", familyId).maybeSingle();
    if (f) name = parentName(f, recipientOf({ source: "whatsapp", sender_phone: phone }, f));
  }
  const text = `Thank you${name ? `, ${name}` : ""}. We have received your payment details. We will make confirmation and update our record.\n\n*From the office of the accountant*\n*Unique Star School*`;
  await send(phone, text, { kind: "ack", claim_id: claimId, family_id: familyId }).catch(() => {});
}

async function webhook(req: Request, url: URL) {
  if (url.searchParams.get("hook") !== await webhookSecret()) return json({ error: "forbidden" }, 403);
  const event = await req.json().catch(() => null);
  if (!event) return json({ ok: true });
  const name = String(event.event ?? "").toLowerCase().replace(/_/g, ".");
  if (name !== "messages.upsert") return json({ ok: true, ignored: name });
  if (event.instance && String(event.instance).toLowerCase() !== wa.instance().toLowerCase()) return json({ ok: true, ignored: "instance" });
  const items = Array.isArray(event.data) ? event.data : Array.isArray(event.data?.messages) ? event.data.messages : [event.data];
  const work = (async () => {
    for (const d of items) {
      try { await incoming(d, event); } catch (e) { console.error("incoming message", e); }
    }
  })();
  // Answer Evolution at once; Gemini keeps working in the background.
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work); else await work;
  return json({ ok: true });
}

// ------------------------------------------------------------------ app actions
async function sendFromApp(body: any, staff: Staff) {
  const to = body.phone ? String(body.phone) : null;
  if (!to) throw new Problem("No WhatsApp number.");
  const problem = wa.configured();
  if (problem) throw new Problem(problem, 503);
  const log = { kind: body.kind ?? "other", family_id: body.family_id ?? null, campaign_id: body.campaign_id ?? null, sent_by: staff.id };
  const ids: (string | null)[] = [];
  const files: { name: string; path: string | null }[] = [];
  if (body.text) ids.push(await send(to, String(body.text), log));
  for (const a of body.attachments ?? []) {
    let b64 = a.base64 as string | undefined;
    let name = a.fileName ?? "document.pdf";
    let libraryPath: string | null = null;
    if (!b64 && a.file_id) {
      const { data: f } = await db.from("school_files").select("name, path").eq("id", a.file_id).single();
      if (!f) throw new Problem("A library file is missing.");
      const dl = await db.storage.from("finance").download(f.path);
      if (dl.error) throw dl.error;
      b64 = encodeBase64(new Uint8Array(await dl.data.arrayBuffer()));
      name = a.fileName ?? f.name;
      libraryPath = f.path;
    }
    if (!b64) continue;
    // every PDF that leaves the school is kept (only a super admin can delete the copy)
    let path: string | null = libraryPath;
    if (!path) {
      path = `sent/${lagosToday().slice(0, 7)}/${crypto.randomUUID()}-${String(name).replace(/[^\w.-]+/g, "_").slice(0, 80)}`;
      const up = await db.storage.from("finance").upload(path, decodeBase64(b64), { contentType: a.mimetype ?? "application/pdf" });
      if (up.error) path = null;
    }
    try {
      const id = await wa.sendDocument(to, b64, name, a.mimetype ?? "application/pdf", a.caption ?? "");
      ids.push(id);
      files.push({ name, path });
      await logMessage({ ...log, direction: "out", phone: wa.intlPhone(to), body: a.caption ?? null, file_name: name, file_path: path, wa_id: id, status: "sent" });
    } catch (e) {
      await logMessage({ ...log, direction: "out", phone: wa.intlPhone(to), file_name: name, file_path: path, status: "failed", error: (e as Error).message });
      throw e;
    }
  }
  return { ok: true, ids, files };
}

async function act(req: Request, body: any) {
  const staff = await staffFrom(req);
  switch (body.action) {
    // the proprietress's link (or an admin in the app)
    case "claim.get": { const { claim } = await claimFor(body, staff); return claimView(claim); }
    case "claim.approve": return approve(body, staff);
    case "claim.reject": {
      const { claim } = await claimFor(body, staff);
      if (["approved", "sent"].includes(claim.status)) throw new Problem("This payment is already confirmed.");
      await db.from("payment_claims").update({ status: "rejected", note: body.note ?? null, approved_at: new Date().toISOString() }).eq("id", claim.id);
      return { ok: true };
    }
    // finance staff
    case "claim.request": mustBeFinance(staff); return requestApproval(body.claim_id, staff);
    case "claim.recheck": {
      mustBeFinance(staff);
      const { data: c } = await db.from("payment_claims").select("*").eq("id", body.claim_id).single();
      const dup = c?.family_id && c?.amount ? await duplicateOf(c.family_id, Number(c.amount), c.paid_on, c.id) : null;
      await db.from("payment_claims").update({ ai: { ...(c?.ai ?? {}), duplicate: dup } }).eq("id", body.claim_id);
      return { ok: true, duplicate: dup };
    }
    case "message.reread": {
      // a message from a parent that was not read as a payment (e.g. a picture WhatsApp wrapped)
      mustBeFinance(staff);
      const { data: log } = await db.from("wa_messages").select("id, wa_id, direction, claim_id").eq("id", body.message_id).single();
      if (!log?.wa_id || log.direction !== "in") throw new Problem("This message cannot be read again.");
      if (log.claim_id) throw new Problem("This message is already a payment.");
      const d = await wa.findMessage(log.wa_id);
      if (!d) throw new Problem("WhatsApp no longer has this message. Ask the parent to send the receipt again.");
      await incoming(d, null, { logId: log.id });
      const { data: after } = await db.from("wa_messages").select("body, claim_id").eq("id", log.id).single();
      return { ok: true, claim_id: after?.claim_id ?? null, body: after?.body ?? null };
    }
    case "send": return sendFromApp(body, mustBeFinance(staff));
    case "status": {
      mustBeFinance(staff);
      const problem = wa.configured();
      const out: Record<string, unknown> = { whatsapp: problem ?? null, gemini: geminiConfigured(), instance: wa.instance() };
      if (!problem) {
        try { out.state = await wa.connectionState(); } catch (e) { out.whatsapp = (e as Error).message; }
        const hook = await wa.findWebhook().catch(() => null);
        out.webhook = hook ? (hook === await webhookUrl() ? "connected" : "elsewhere") : "off";
      }
      return out;
    }
    case "connect": {
      if (!staff?.isAdmin) throw new Problem("Only an admin can connect the WhatsApp number.", 403);
      const problem = wa.configured();
      if (problem) throw new Problem(problem, 503);
      await wa.setWebhook(await webhookUrl());
      return { ok: true };
    }
    case "ai.write": {
      mustBeFinance(staff);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      return { text: await writeMessage(String(body.skill ?? ""), body.facts ?? {}, String(body.draft ?? "")) };
    }
    case "ai.template": {
      mustBeFinance(staff);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      return draftTemplate(String(body.description ?? ""), body.placeholders ?? []);
    }
    case "ai.letter": {
      mustBeFinance(staff);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      return { text: await draftLetter(String(body.description ?? ""), String(body.facts ?? "")) };
    }
    default: throw new Problem("Unknown action");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const url = new URL(req.url);
  try {
    if (url.searchParams.has("hook")) return await webhook(req, url);
    const body = await req.json().catch(() => ({}));
    return json(await act(req, body));
  } catch (e) {
    const status = e instanceof Problem ? e.status : 500;
    console.error(e);
    return json({ error: (e as Error)?.message ?? String(e) }, status);
  }
});

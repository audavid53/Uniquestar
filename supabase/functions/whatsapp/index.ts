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
import { draftLetter, draftReply, draftTemplate, geminiConfigured, readPayment, rewriteMessage, writeMessage } from "./gemini.ts";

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
  return { id: p.id, isAdmin, isSuper, isFinance: isSuper || (p.roles ?? []).includes("finance"), name: p.full_name };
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
  const byPhone = key.length >= 7 ? (fams ?? []).filter((f) => [f.father_phone, f.mother_phone].some((p) => p && wa.phoneKey(p) === key)) : [];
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

/** The message an edit changes. WhatsApp sends a caption edit as a new message pointing at the picture. */
function editTarget(m: any): string | null {
  if (!m) return null;
  const s = m.secretEncryptedMessage;
  if (s?.targetMessageKey?.id) return String(s.targetMessageKey.id);
  const p = m.protocolMessage;
  if (p?.key?.id && (p.editedMessage || p.type === 14 || p.type === "MESSAGE_EDIT")) return String(p.key.id);
  return null;
}
const editOf = (d: any) => editTarget(d?.message) ?? editTarget(unwrap(d?.message ?? {}));

/**
 * logId: the message is already in the log (Read again, catching up), so its line is updated.
 * ack: thank the parent "later" (after a pause, as for a live message), "now", or not at all.
 */
type Opts = { logId?: string; ack?: "later" | "now" | false };

async function incoming(d: any, event: any, opts: Opts = {}): Promise<void> {
  const key = d?.key ?? {};
  const jid = String(key.remoteJid ?? "");
  if (key.fromMe || !jid || jid.endsWith("@g.us") || jid.endsWith("@broadcast") || jid.endsWith("@newsletter")) return;
  const waId = String(key.id ?? "");
  if (waId && !opts.logId) {
    const seen = await db.from("wa_messages").select("id").eq("wa_id", waId).eq("direction", "in").limit(1);
    if (seen.data?.length) return; // webhook retry
  }
  const target = editOf(d);
  if (target && target !== waId) return edited(d, target, opts);
  const phone = phoneOf(d);
  const m = unwrap(d.message ?? {});
  if (m.protocolMessage || m.reactionMessage) return; // deletes, reactions
  const text = textOf(m);
  const media = mediaOf(m);
  const senderName = d.pushName ?? "";
  const s = await settings();
  const body = text || (media ? "(attachment)" : `(message${kindOf(m) ? `: ${kindOf(m)}` : ""})`);
  const logId = opts.logId ?? await logMessage({
    direction: "in", phone: phone ? wa.intlPhone(phone) : null, body, wa_id: waId || null,
    status: "received", kind: "other", file_name: media?.fileName ?? null,
  });
  if (opts.logId) {
    await db.from("wa_messages").update({ body, file_name: media?.fileName ?? null, wa_id: waId || null, status: "received", error: null }).eq("id", opts.logId);
  }
  if (phone && s.proprietress_phone && wa.phoneKey(phone) === wa.phoneKey(s.proprietress_phone)) return;
  if (!media && !looksLikePayment(text)) return;
  if (geminiConfigured()) return;

  let file: { base64: string; mimetype: string } | null = null;
  let reading: Awaited<ReturnType<typeof readPayment>>;
  try {
    if (media) {
      const inline = m.base64 ?? d.base64 ?? event?.data?.message?.base64;
      file = inline ? { base64: String(inline).replace(/^data:[^,]+,/, ""), mimetype: media.mimetype }
        : await wa.mediaBase64({ key, message: d.message ?? m });
      if (!file) throw new Error("WhatsApp did not pass on the picture");
      if (!inline) file.mimetype = file.mimetype === "application/octet-stream" ? media.mimetype : file.mimetype;
    }
    reading = await readPayment(text, file, {
      today: lagosToday(), sender: senderName,
      bank: [s.bank_name, s.bank_account, s.account_name].filter(Boolean).join(", ") || "Unique Star International School",
    });
  } catch (e) {
    // kept for "Read again" / "Check for missed messages"
    if (logId) await db.from("wa_messages").update({ status: "failed", error: `Not read yet (${(e as Error).message}). Tap Read again.` }).eq("id", logId);
    throw e;
  }
  if (!reading.is_payment) {
    if (logId) await db.from("wa_messages").update({ body: `${text || "(attachment)"}\n— ${reading.summary}` }).eq("id", logId);
    return;
  }
  const claimId = await claimFrom(reading, { text, file, phone, senderName, waId, logId, source: "whatsapp" });
  if (!claimId) return;
  const ack = opts.ack ?? (opts.logId ? false : "later");
  // no thank-you for a message read again later, or when WhatsApp hid the number
  if (s.auto_ack && phone && ack) {
    const { data: c } = await db.from("payment_claims").select("family_id").eq("id", claimId).single();
    await thankForReceipt(phone, senderName, c?.family_id ?? null, claimId, ack === "now" ? 0 : Number(s.ack_delay_seconds ?? 60));
  }
}

/** A payment read from a message or an uploaded receipt: saved for the office, and clear ones sent on to the proprietress. */
async function claimFrom(reading: Awaited<ReturnType<typeof readPayment>>, src: {
  text: string; file: { base64: string; mimetype: string } | null; phone: string; senderName: string; waId: string | null;
  logId?: string; source: "whatsapp" | "office"; familyId?: string | null; createdBy?: string | null;
}): Promise<string | null> {
  const s = await settings();
  const match = src.familyId ? { id: src.familyId, note: "Chosen at the office" } : await matchFamily(src.phone, reading, src.senderName);
  const ai: Record<string, unknown> = { ...reading };
  if (match.id && reading.amount) ai.duplicate = await duplicateOf(match.id, reading.amount, reading.paid_on);

  const { data: claim, error } = await db.from("payment_claims").insert({
    source: src.source, wa_message_id: src.waId || null, sender_phone: src.phone ? wa.intlPhone(src.phone) : null, sender_name: src.senderName || null,
    message_text: src.text || null, family_id: match.id, term_id: s.fees_term_id, amount: reading.amount, paid_on: reading.paid_on ?? lagosToday(),
    method: reading.method ?? "Transfer", reference: reading.reference, ai, match_note: match.note, created_by: src.createdBy ?? null,
  }).select("id").single();
  if (error) { if (error.code === "23505") return null; throw error; }

  if (src.file) {
    const ext = src.file.mimetype.includes("pdf") ? "pdf" : src.file.mimetype.includes("png") ? "png" : "jpg";
    const path = `receipts/${claim.id}.${ext}`;
    const up = await db.storage.from("finance").upload(path, decodeBase64(src.file.base64), { contentType: src.file.mimetype, upsert: true });
    if (!up.error) await db.from("payment_claims").update({ receipt_path: path }).eq("id", claim.id);
  }
  if (src.logId) await db.from("wa_messages").update({ kind: "payment_claim", claim_id: claim.id, family_id: match.id }).eq("id", src.logId);

  // Clear cases go straight to the proprietress; anything unsure waits for the office to check.
  if (match.id && reading.amount && reading.confidence >= 0.7 && !ai.duplicate && reading.beneficiary_ok !== false) {
    await requestApproval(claim.id, null).catch((e) => db.from("payment_claims").update({ error: (e as Error).message }).eq("id", claim.id));
  }
  return claim.id;
}

/**
 * A parent edited a message (often the caption under a receipt). The edit itself cannot be read,
 * so the message it changed is fetched and read instead, unless it was already picked up.
 */
async function edited(d: any, target: string, opts: Opts) {
  const { data: logged } = await db.from("wa_messages").select("id, claim_id").eq("wa_id", target).eq("direction", "in").limit(1);
  const orig = logged?.[0];
  // the edit's own line in the log (from Read again), when the original has a line of its own
  const note = async (body: string) => {
    if (orig && opts.logId && opts.logId !== orig.id) await db.from("wa_messages").update({ body, status: "received", error: null }).eq("id", opts.logId);
  };
  if (orig?.claim_id) return note("(edited a message that was already picked up as a payment)");
  const o = await wa.findMessage(target).catch(() => null);
  if (o && !editOf(o)) {
    await note("(edited the message above, which was read again)");
    // without a line of its own, the original takes over the edit's line (or gets a new one)
    return incoming(o, null, orig ? { ...opts, logId: orig.id } : opts);
  }
  // the original never reached the server: read the new caption if WhatsApp sent it in the clear
  const p = d?.message?.protocolMessage ?? unwrap(d?.message ?? {})?.protocolMessage;
  if (p?.editedMessage) return incoming({ ...d, message: p.editedMessage }, null, opts);
  const body = "(message edited by the parent; the picture itself did not reach the school's WhatsApp server — ask them to send it again, or add it under Payments)";
  if (opts.logId) await db.from("wa_messages").update({ body, status: "received", error: null }).eq("id", opts.logId);
  else await logMessage({ direction: "in", phone: phoneOf(d) ? wa.intlPhone(phoneOf(d)) : null, body, wa_id: String(d?.key?.id ?? "") || null, status: "received", kind: "other" });
}

/** Messages the webhook missed (the server was down, or a picture was not read): read them now. */
async function catchUp(hours: number) {
  const since = Math.floor(Date.now() / 1000) - hours * 3600;
  const all = (await wa.recentMessages(since)).filter((m) => {
    const j = String(m?.key?.remoteJid ?? "");
    return m?.key?.id && !m.key.fromMe && j && !/@(g\.us|broadcast|newsletter)$/.test(j);
  });
  const ids = [...new Set(all.map((m) => String(m.key.id)))];
  const logged = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await db.from("wa_messages").select("id, wa_id, claim_id, body, status").eq("direction", "in").in("wa_id", ids.slice(i, i + 150));
    for (const r of data ?? []) logged.set(r.wa_id, r);
  }
  const retry = (l: any) => !l.claim_id && (l.status === "failed" || /^\((message|attachment)/.test(l.body ?? ""));
  const seen = new Set<string>();
  const todo = all.filter((m) => {
    const id = String(m.key.id);
    if (seen.has(id)) return false;
    seen.add(id);
    const l = logged.get(id);
    return !l || retry(l);
  }).sort((a, b) => wa.sentAt(a) - wa.sentAt(b));

  const started = new Date();
  let missed = 0, again = 0, failed = 0, done = 0;
  for (const m of todo) {
    if (Date.now() - started.getTime() > 80_000) break; // the rest on the next tap
    const l = logged.get(String(m.key.id));
    try {
      await incoming(m, null, l ? { logId: l.id, ack: false } : { ack: "now" });
    } catch (e) {
      failed++;
      console.error("catch up", e);
    }
    done++;
    if (l) again++; else missed++;
  }
  const { count } = await db.from("payment_claims").select("id", { count: "exact", head: true }).eq("source", "whatsapp").gte("created_at", started.toISOString());
  return { checked: all.length, missed, read_again: again, failed, payments: count ?? 0, more: done < todo.length };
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

// ------------------------------------------------------------------ replying to a parent
/**
 * A drafted reply to one incoming message, or (with a family and no message) a message to that
 * family written from the staff member's instructions, with the family's facts. The office edits and sends it.
 */
async function replyFor(messageId: string, hint: string, forFamily: string | null = null) {
  let msg: any = null;
  if (messageId) {
    ({ data: msg } = await db.from("wa_messages").select("id, phone, family_id, direction, body, created_at").eq("id", messageId).maybeSingle());
    if (!msg || msg.direction !== "in") throw new Problem("Choose a message from a parent.");
  } else if (!forFamily) throw new Problem("Choose a message or a family.");
  else msg = { id: null, phone: null, family_id: forFamily, created_at: new Date().toISOString() };
  const s = await settings();
  let familyId = msg.family_id as string | null;
  if (!familyId && msg.phone) {
    const key = wa.phoneKey(msg.phone);
    const { data: fams } = await db.from("families").select("id, father_phone, mother_phone");
    const hits = (fams ?? []).filter((f) => [f.father_phone, f.mother_phone].some((p) => p && wa.phoneKey(p) === key));
    if (hits.length === 1) familyId = hits[0].id;
  }
  // the conversation: this number (or this family when WhatsApp hid the number), up to the message
  let q = db.from("wa_messages").select("direction, body, created_at, kind").lte("created_at", msg.created_at).order("created_at", { ascending: false }).limit(14);
  q = msg.phone ? q.eq("phone", msg.phone) : familyId ? q.eq("family_id", familyId) : q.eq("id", msg.id);
  const { data: rows } = await q;
  const when = (t: string) => new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const thread = (rows ?? []).reverse().filter((r) => r.body).map((r) => ({
    from: r.direction === "in" ? "parent" as const : "school" as const, text: String(r.body).slice(0, 1200), when: when(r.created_at),
  }));
  const facts: Record<string, unknown> = {
    today: lagosToday(),
    school_account: [s.bank_name, s.bank_account, s.account_name].filter(Boolean).join(", ") || null,
    resumption_date: s.resumption_date ? longDate(s.resumption_date) : null,
    accountant_phone: s.accountant_phone ?? null,
  };
  if (familyId) {
    const { family, children, status } = await familyFacts(familyId, s.fees_term_id);
    const to = msg.phone ? recipientOf({ source: "whatsapp", sender_phone: msg.phone }, family) : null;
    facts.parent_name = parentName(family, to);
    facts.children = children.map((k) => `${titleCase(k.name)} (${k.class})`);
    if (status) {
      const { data: term } = await db.from("terms").select("name, session").eq("id", s.fees_term_id).maybeSingle();
      facts.fees = {
        term: term ? `${term.name} ${term.session}` : null, total_due: naira(status.total_due), paid: naira(status.paid),
        balance: naira(Math.max(0, Number(status.balance))), last_term_still_owed: Number(status.brought_forward) > 0 ? naira(Math.max(0, Number(status.brought_forward) - Number(status.paid))) : null,
      };
    }
    const { data: pays } = await db.from("payments").select("amount, purpose, description, paid_on, method, confirmed")
      .eq("family_id", familyId).eq("term_id", s.fees_term_id).order("paid_on", { ascending: false }).limit(8);
    if (pays?.length) {
      facts.payments_this_term = pays.map((p: any) => `${naira(p.amount)} ${p.purpose === "other" ? (p.description || "other") : (PURPOSES[p.purpose] ?? p.purpose).toLowerCase()} by ${String(p.method ?? "transfer").toLowerCase()} on ${longDate(p.paid_on)}${p.confirmed ? "" : " (recorded at the office, not yet confirmed by the proprietress)"}`);
    }
  } else {
    facts.parent_name = null;
    facts.note = "This number is not on any family in the school's records.";
  }
  return { text: await draftReply(thread, facts, hint, !!messageId), family_id: familyId, phone: msg.phone };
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
      if (!d) throw new Problem("WhatsApp no longer has this message. Ask the parent to send the receipt again, or add it under Payments.");
      let problem: string | null = null;
      await incoming(d, null, { logId: log.id, ack: false }).catch((e) => { problem = (e as Error).message; });
      const { data: after } = await db.from("wa_messages").select("body, claim_id, error").eq("id", log.id).single();
      // an edit: the payment is on the picture it changed
      const target = editOf(d);
      const { data: claimed } = !after?.claim_id && target
        ? await db.from("payment_claims").select("id").eq("wa_message_id", target).limit(1) : { data: null };
      const claimId = after?.claim_id ?? claimed?.[0]?.id ?? null;
      if (problem && !claimId) throw new Problem(`Could not read it yet: ${problem}. Try again in a minute.`, 502);
      return { ok: true, claim_id: claimId, body: after?.body ?? null };
    }
    case "messages.catchup": {
      mustBeFinance(staff);
      const problem = wa.configured();
      if (problem) throw new Problem(problem, 503);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      return catchUp(Math.min(72, Math.max(1, Number(body.hours) || 24)));
    }
    case "receipt.upload": {
      // a receipt the parent sent that never came through (or came another way): the office adds it
      const me = mustBeFinance(staff);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      const mimetype = String(body.mimetype ?? "");
      const base64 = String(body.base64 ?? "").replace(/^data:[^,]+,/, "");
      if (!base64 || !/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(mimetype)) throw new Problem("Choose a picture or PDF of the receipt.");
      if (base64.length > 11_000_000) throw new Problem("That file is too big (8 MB at most).");
      const s = await settings();
      const note = String(body.note ?? "").slice(0, 500);
      const reading = await readPayment(note, { base64, mimetype }, {
        today: lagosToday(), sender: "",
        bank: [s.bank_name, s.bank_account, s.account_name].filter(Boolean).join(", ") || "Unique Star International School",
      });
      const claimId = await claimFrom(reading, {
        text: note, file: { base64, mimetype }, phone: "", senderName: "", waId: null, source: "office",
        familyId: body.family_id ? String(body.family_id) : null, createdBy: me.id,
      });
      return { ok: true, claim_id: claimId, is_payment: reading.is_payment, summary: reading.summary };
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
      if (!staff?.isSuper) throw new Problem("Only a super admin can connect the WhatsApp number.", 403);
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
    case "ai.reply": {
      mustBeFinance(staff);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      return replyFor(String(body.message_id ?? ""), String(body.hint ?? "").slice(0, 500), body.family_id ? String(body.family_id) : null);
    }
    case "ai.confirmation": {
      // the payment confirmation, rewritten to the proprietress's (or a super admin's) instructions
      await claimFor(body, staff);
      const g = geminiConfigured(); if (g) throw new Problem(g, 503);
      const draft = String(body.draft ?? "").slice(0, 4000);
      if (!draft.trim()) throw new Problem("The message is empty.");
      return { text: await rewriteMessage(draft, String(body.instructions ?? "").slice(0, 500)) };
    }
    case "ai.letter": {
      // letters & documents belong to administrators; finance staff draft letters too
      if (!staff?.isAdmin && !staff?.isFinance) throw new Problem("Only administrators can do this.", 403);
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

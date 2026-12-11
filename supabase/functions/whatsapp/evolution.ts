// Evolution API (WhatsApp) client for the Unique Star instance ("Unique Star" / "uniquestar").
// Secrets: EVOLUTION_API_URL, EVOLUTION_API_KEY, EVOLUTION_INSTANCE.

/**
 * A secret's value, forgiving how it was pasted: a whole .env line ("NAME=value"), several
 * lines of an .env file, or quotes around the value.
 */
export function secretValue(raw: string | undefined, name: string): string {
  const lines = String(raw ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const own = lines.find((l) => l.startsWith(`${name}=`));
  let v = own ? own.slice(name.length + 1) : (lines[0] ?? "");
  v = v.replace(new RegExp(`^${name}\\s*=\\s*`), "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  return v;
}

/** The Evolution server address. Path parts such as "EVOLUTION_INSTANCE=uniquestar" pasted after it are dropped. */
export function baseUrl(raw: string | undefined): string {
  const v = secretValue(raw, "EVOLUTION_API_URL").split(/\s+/)[0] ?? "";
  try {
    const u = new URL(v);
    const path = u.pathname.split("/").filter((p) => p && !p.includes("=")).join("/");
    return `${u.origin}${path ? `/${path}` : ""}`;
  } catch {
    return v.replace(/\/+$/, "");
  }
}

const base = () => baseUrl(Deno.env.get("EVOLUTION_API_URL"));
const key = () => secretValue(Deno.env.get("EVOLUTION_API_KEY"), "EVOLUTION_API_KEY");
export const instance = () => secretValue(Deno.env.get("EVOLUTION_INSTANCE"), "EVOLUTION_INSTANCE") || "uniquestar";
/** An instance name compared loosely: "Unique Star", "unique-star" and "uniquestar" are the same. */
export const sameInstance = (a: unknown, b: unknown) => {
  const n = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return n(a) === n(b);
};
/** The instance name as it goes in a URL path ("Unique Star" -> "Unique%20Star"). */
const inst = () => encodeURIComponent(instance());

export function configured(): string | null {
  if (!base() || !key()) return "WhatsApp is not set up yet: add EVOLUTION_API_URL and EVOLUTION_API_KEY to the Supabase function secrets.";
  if (!sameInstance(instance(), "uniquestar")) return `The WhatsApp instance is "${instance()}". Messages must go through the Unique Star number (instance "Unique Star").`;
  return null;
}

/** Nigerian numbers in international format, digits only: 0803… -> 234803… */
export function intlPhone(raw: string | null | undefined): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = "234" + d.slice(1);
  if (d.length === 10 && !d.startsWith("0")) d = "234" + d;
  return d;
}
/** Last ten digits: the part of a Nigerian number that is the same in every format. */
export const phoneKey = (raw: string | null | undefined) => intlPhone(raw).slice(-10);

async function call(path: string, body?: unknown, method = body ? "POST" : "GET") {
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: { "Content-Type": "application/json", apikey: key() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

function failure(r: { status: number; data: any }) {
  const m = r.data?.response?.message ?? r.data?.message ?? r.data?.error ?? r.data?.raw ?? "";
  return `WhatsApp refused the message (${r.status}${m ? `: ${typeof m === "string" ? m : JSON.stringify(m)}` : ""})`;
}

export async function connectionState(): Promise<string> {
  const r = await call(`/instance/connectionState/${inst()}`);
  if (!r.ok) throw new Error(failure(r));
  return r.data?.instance?.state ?? r.data?.state ?? "unknown";
}

export async function sendText(number: string, text: string): Promise<string | null> {
  const to = intlPhone(number);
  if (to.length < 11) throw new Error(`"${number}" is not a WhatsApp number`);
  let r = await call(`/message/sendText/${inst()}`, { number: to, text });
  if (r.status === 400 && !r.data?.key) r = await call(`/message/sendText/${inst()}`, { number: to, textMessage: { text } }); // Evolution v1
  if (!r.ok) throw new Error(failure(r));
  return r.data?.key?.id ?? null;
}

export async function sendDocument(number: string, base64: string, fileName: string, mimetype = "application/pdf", caption = ""): Promise<string | null> {
  const to = intlPhone(number);
  if (to.length < 11) throw new Error(`"${number}" is not a WhatsApp number`);
  const mediatype = mimetype.startsWith("image/") ? "image" : "document";
  let r = await call(`/message/sendMedia/${inst()}`, { number: to, mediatype, mimetype, caption, media: base64, fileName });
  if (r.status === 400 && !r.data?.key) {
    r = await call(`/message/sendMedia/${inst()}`, { number: to, mediaMessage: { mediatype, fileName, caption, media: base64 } });
  }
  if (!r.ok) throw new Error(failure(r));
  return r.data?.key?.id ?? null;
}

/** Ask Evolution to send incoming messages to our webhook. */
export async function setWebhook(url: string) {
  const events = ["MESSAGES_UPSERT"];
  let r = await call(`/webhook/set/${inst()}`, { webhook: { enabled: true, url, byEvents: false, base64: true, events } });
  if (!r.ok) r = await call(`/webhook/set/${inst()}`, { enabled: true, url, webhook_by_events: false, webhook_base64: true, events });
  if (!r.ok) throw new Error(failure(r));
  return r.data;
}

export async function findWebhook(): Promise<string | null> {
  const r = await call(`/webhook/find/${inst()}`);
  return r.ok ? (r.data?.url ?? r.data?.webhook?.url ?? null) : null;
}

/** One message the phone received, by its WhatsApp id (as the webhook would have sent it), or null. */
export async function findMessage(id: string): Promise<any | null> {
  const r = await call(`/chat/findMessages/${inst()}`, { where: { key: { id } } });
  if (!r.ok) throw new Error(failure(r));
  // only the message asked for: a server that ignored the filter returns other messages
  return recordsOf(r.data).find((x: any) => x?.key?.id === id) ?? null;
}

const recordsOf = (data: any): any[] =>
  data?.messages?.records ?? data?.messages ?? data?.records ?? (Array.isArray(data) ? data : []);
/** When a message was sent, in seconds (WhatsApp sometimes gives { low, high }). */
export const sentAt = (m: any): number => Number(m?.messageTimestamp?.low ?? m?.messageTimestamp ?? 0);

/**
 * Messages the phone received since a time (seconds), newest first, as the webhook would have
 * sent them: for catching up on messages the webhook missed.
 */
export async function recentMessages(since: number, maxPages = 6): Promise<any[]> {
  const out: any[] = [];
  const where = { messageTimestamp: { gte: new Date(since * 1000).toISOString(), lte: new Date().toISOString() } };
  for (let page = 1; page <= maxPages; page++) {
    const r = await call(`/chat/findMessages/${inst()}`, { where, page, offset: 100 });
    if (!r.ok) throw new Error(failure(r));
    const list = recordsOf(r.data);
    out.push(...list.filter((m) => sentAt(m) >= since));
    const pages = Number(r.data?.messages?.pages ?? 1);
    // older than the window (if the server ignored the date filter), or the last page
    if (!list.length || page >= pages || list.some((m) => sentAt(m) && sentAt(m) < since)) break;
  }
  return out;
}

/** The picture or PDF of an incoming message, when the webhook did not include it. */
export async function mediaBase64(message: unknown): Promise<{ base64: string; mimetype: string } | null> {
  const r = await call(`/chat/getBase64FromMediaMessage/${inst()}`, { message, convertToMp4: false });
  if (!r.ok || !r.data?.base64) return null;
  return { base64: r.data.base64, mimetype: r.data.mimetype ?? "application/octet-stream" };
}

// Google Gemini: reads payment receipts and writes parent messages.
// Secrets: GEMINI_API_KEY (and optionally GEMINI_MODEL).

const model = () => (Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest").trim();

export function geminiConfigured(): string | null {
  return Deno.env.get("GEMINI_API_KEY") ? null : "Gemini is not set up yet: add GEMINI_API_KEY to the Supabase function secrets.";
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

/** Used when the main model is busy ("high demand"). */
const fallbackModel = () => (Deno.env.get("GEMINI_FALLBACK_MODEL") ?? "gemini-flash-lite-latest").trim();
const busy = (status: number, message: string) => status === 429 || status >= 500 || /high demand|overloaded|try again|unavailable/i.test(message);

async function generateWith(name: string, parts: Part[], config: Record<string, unknown>) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${name}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": Deno.env.get("GEMINI_API_KEY") ?? "" },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: config }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = String(data?.error?.message ?? res.status);
    return { error: `Gemini: ${message}`, retry: busy(res.status, message) };
  }
  const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  return text ? { text } : { error: "Gemini returned nothing", retry: true };
}

/** Gemini is sometimes busy for a moment: try again twice, then a lighter model. */
async function generate(parts: Part[], config: Record<string, unknown>): Promise<string> {
  const tries = [{ name: model(), wait: 0 }, { name: model(), wait: 3000 }, { name: fallbackModel(), wait: 2000 }, { name: model(), wait: 8000 }];
  let last = "Gemini returned nothing";
  for (const t of tries) {
    if (t.wait) await new Promise((r) => setTimeout(r, t.wait));
    const r = await generateWith(t.name, parts, config);
    if (r.text) return r.text;
    last = r.error ?? last;
    if (!r.retry) break;
  }
  throw new Error(last);
}

export type PaymentReading = {
  is_payment: boolean;
  amount: number | null;
  paid_on: string | null;
  method: string | null;
  bank: string | null;
  reference: string | null;
  payer_name: string | null;
  beneficiary_name: string | null;
  beneficiary_ok: boolean | null;
  child_names: string[];
  confidence: number;
  summary: string;
};

const schema = {
  type: "OBJECT",
  properties: {
    is_payment: { type: "BOOLEAN" },
    amount: { type: "NUMBER", nullable: true },
    paid_on: { type: "STRING", nullable: true },
    method: { type: "STRING", nullable: true, enum: ["Transfer", "Cash", "POS", "Deposit"] },
    bank: { type: "STRING", nullable: true },
    reference: { type: "STRING", nullable: true },
    payer_name: { type: "STRING", nullable: true },
    beneficiary_name: { type: "STRING", nullable: true },
    beneficiary_ok: { type: "BOOLEAN", nullable: true },
    child_names: { type: "ARRAY", items: { type: "STRING" } },
    confidence: { type: "NUMBER" },
    summary: { type: "STRING" },
  },
  required: ["is_payment", "confidence", "summary", "child_names"],
};

export async function readPayment(
  text: string,
  media: { base64: string; mimetype: string } | null,
  ctx: { today: string; bank: string; sender: string },
): Promise<PaymentReading> {
  const prompt = `You read WhatsApp messages sent to Unique Star International School (Port Harcourt, Nigeria).
Decide whether this message reports or proves a school fees payment: a bank transfer receipt or screenshot, a POS slip,
a bank deposit teller, or a text such as "I have paid 50k for my children's fees". Greetings, questions about fees,
or messages with no payment are not payments.

If it is a payment, read:
- amount in naira as a plain number (50k = 50000; ignore bank charges),
- paid_on as YYYY-MM-DD (today is ${ctx.today}; "today"/"yesterday" are relative to that),
- method: Transfer, Cash, POS or Deposit,
- bank, transaction reference / session id, payer (sender account) name,
- beneficiary (receiving account) name, and beneficiary_ok = true if the money went to the school's account (${ctx.bank}), false if it clearly went elsewhere, null if not shown,
- child_names: any pupils' names mentioned.
confidence (0 to 1) is how sure you are that this is a real fees payment with the amount right.
summary: one short sentence for the school accountant.
WhatsApp sender name: ${ctx.sender || "unknown"}.

Message text:
"""${text || "(no text, see attachment)"}"""`;
  const parts: Part[] = [{ text: prompt }];
  if (media) parts.push({ inline_data: { mime_type: media.mimetype.split(";")[0], data: media.base64 } });
  const out = await generate(parts, { temperature: 0, responseMimeType: "application/json", responseSchema: schema });
  const r = JSON.parse(out);
  return {
    is_payment: !!r.is_payment,
    amount: typeof r.amount === "number" && r.amount > 0 ? Math.round(r.amount * 100) / 100 : null,
    paid_on: /^\d{4}-\d{2}-\d{2}$/.test(r.paid_on ?? "") ? r.paid_on : null,
    method: r.method ?? null,
    bank: r.bank ?? null,
    reference: r.reference ?? null,
    payer_name: r.payer_name ?? null,
    beneficiary_name: r.beneficiary_name ?? null,
    beneficiary_ok: typeof r.beneficiary_ok === "boolean" ? r.beneficiary_ok : null,
    child_names: Array.isArray(r.child_names) ? r.child_names.filter((x: unknown) => typeof x === "string") : [],
    confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)),
    summary: String(r.summary ?? ""),
  };
}

/** One parent message written from a library template's instructions ("skill"). */
export async function writeMessage(skill: string, facts: Record<string, unknown>, draft: string): Promise<string> {
  const prompt = `${skill}

Facts about this family (use only these; never invent amounts, dates or names):
${JSON.stringify(facts, null, 2)}

A plain version of the message, for reference:
"""${draft}"""

Reply with the WhatsApp message text only. WhatsApp formatting: *bold*, _italic_. No markdown headings.`;
  return (await generate([{ text: prompt }], { temperature: 0.6 })).trim();
}

/** A new library entry from a short description. */
export async function draftTemplate(description: string, placeholders: string[]) {
  const prompt = `You help Unique Star International School (Port Harcourt, Nigeria) build a library of WhatsApp messages to parents.
Write a reusable template for: ${description}

Use these placeholders where they fit, written exactly like {{parent_name}}: ${placeholders.join(", ")}.
A line whose placeholder has no value is dropped, so keep each money figure on its own line.
Keep it warm, clear and short, in polite Nigerian school English, with WhatsApp *bold* for the sign-off lines.
Also write "skill": instructions another AI can follow to personalise this message for one family.`;
  const out = await generate([{ text: prompt }], {
    temperature: 0.5,
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      properties: { name: { type: "STRING" }, description: { type: "STRING" }, body: { type: "STRING" }, skill: { type: "STRING" } },
      required: ["name", "body", "skill"],
    },
  });
  return JSON.parse(out) as { name: string; description?: string; body: string; skill: string };
}

/** A letter body for the letterhead from a short description. */
export async function draftLetter(description: string, facts: string): Promise<string> {
  const prompt = `Write the body of a formal letter from Unique Star International School, Port Harcourt, Nigeria.
It will be printed on the school letterhead (the heading and address are already there), so do not repeat them.
About: ${description}
${facts ? `Facts to use: ${facts}` : ""}

Format: plain paragraphs separated by a blank line. You may use **bold**, lines starting "- " for bullet points,
and "| a | b |" rows for a small table. Start with the salutation (e.g. "Dear Parents,") and end with a sign-off
line such as "Yours faithfully," followed by "The Proprietress". No title line, no date, no markdown headings.`;
  return (await generate([{ text: prompt }], { temperature: 0.5 })).trim();
}

/** A reply to a parent's WhatsApp message, from the conversation so far and the school's facts. */
export async function draftReply(thread: { from: "parent" | "school"; text: string; when: string }[], facts: Record<string, unknown>, hint: string, answer = true): Promise<string> {
  const prompt = `You are the office of Unique Star International School, Port Harcourt, Nigeria, ${answer ? "replying to" : "writing to"} a parent on WhatsApp.
Write the next message from the school.${answer ? "" : " It is not an answer to a particular message: write what the staff member asks for (often about a payment just recorded), using the conversation only as background."}

The conversation so far (oldest first${answer ? "; the last parent message is the one to answer" : ""}):
${thread.length ? thread.map((m) => `[${m.when}] ${m.from === "parent" ? "PARENT" : "SCHOOL"}: ${m.text}`).join("\n") : "(no messages yet)"}

Facts you may use (never invent amounts, dates, names or promises that are not here):
${JSON.stringify(facts, null, 2)}
${hint ? `\nThe staff member wants the reply to say: ${hint}\n` : ""}
Rules:
- Warm, polite, short Nigerian school English. Greet the parent by the name in the facts (e.g. "Good afternoon, Mrs. Eyen").
- ${answer ? "Answer what the parent asked." : "Follow the staff member's instructions."} If a fact needed is missing, say the office will check and get back to them.
- A complaint: thank them, apologise for the experience, say the matter will be looked into. Do not argue or admit fault for specifics you do not know.
- Fees: only quote figures from the facts. Payments are confirmed after the accountant checks them.
- WhatsApp formatting only (*bold*). End with:
*From the office of the accountant*
*Unique Star School*
Reply with the message text only.`;
  return (await generate([{ text: prompt }], { temperature: 0.4 })).trim();
}

/** A message rewritten to follow the staff member's instructions, keeping every figure and date. */
export async function rewriteMessage(draft: string, instructions: string): Promise<string> {
  const prompt = `You help the office of Unique Star International School, Port Harcourt, Nigeria, write a WhatsApp message to a parent.
Rewrite the message below so it follows these instructions: ${instructions || "make it warm and natural"}

Keep every amount, date, name, account detail and balance exactly as written; do not add figures, dates or promises
that are not in the message or the instructions. Keep the greeting to the same parent and the closing lines
("*From the office of the accountant*" / "*Unique Star School*") if it has them. Polite Nigerian school English,
WhatsApp formatting only (*bold*). Reply with the message text only.

The message:
"""${draft}"""`;
  return (await generate([{ text: prompt }], { temperature: 0.4 })).trim();
}

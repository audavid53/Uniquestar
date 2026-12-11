// Staff accounts made by a super admin (Admin → Teachers → Add a teacher).
//
//   POST { action: "create", full_name, phone?, email?, password? }
//        A teacher account. With an email they can sign in (with the temporary password, or
//        "Forgot password" on the sign-in page). Without one the account has no login: it puts
//        the teacher's name on classes and result sheets until they are given one.
//   POST { action: "set_login", person_id, email, password? }
//        A login for an account made without one (or a new sign-in email).
//
// Deployed with verify_jwt on; the caller must also be a super admin.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Problem extends Error { constructor(msg: string, public status = 400) { super(msg); } }

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A sign-in address nobody uses, for an account without a login. */
const noLoginEmail = () => `staff-${crypto.randomUUID().slice(0, 12)}@no-login.uniquestar.com.ng`;
const randomPassword = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));

function checkLogin(email: string, password: string) {
  if (!EMAIL.test(email)) throw new Problem("That email address does not look right.");
  if (password && password.length < 8) throw new Problem("The temporary password needs at least 8 characters.");
}
const taken = (m: string) => /already (been )?registered|already exists/i.test(m)
  ? "That email already has an account. The teacher can sign in with it; find them in the list." : m;

async function superAdmin(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = await db.auth.getUser(jwt);
  if (!data?.user) throw new Problem("Please sign in again.", 401);
  const { data: p } = await db.from("profiles").select("super_admin").eq("id", data.user.id).maybeSingle();
  if (!p?.super_admin) throw new Problem("Only a super admin can add teachers.", 403);
  return data.user.id;
}

async function create(body: any) {
  const name = String(body.full_name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 3) throw new Problem("Type the teacher's name as it should appear on result sheets.");
  const phone = String(body.phone ?? "").trim() || null;
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (email) checkLogin(email, password);
  const { data, error } = await db.auth.admin.createUser({
    email: email || noLoginEmail(), password: password || randomPassword(), email_confirm: true,
    user_metadata: { full_name: name, phone },
  });
  if (error || !data.user) throw new Problem(taken(error?.message ?? "Could not add the teacher."));
  // the sign-up trigger made the profile; make sure of the name and phone, and whether they can sign in
  const { error: e2 } = await db.from("profiles").update({ full_name: name, phone, can_sign_in: !!email }).eq("id", data.user.id);
  if (e2) throw new Problem(e2.message);
  return { ok: true, id: data.user.id, can_sign_in: !!email };
}

async function setLogin(body: any) {
  const id = String(body.person_id ?? "");
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  checkLogin(email, password);
  const { data: p } = await db.from("profiles").select("id, super_admin").eq("id", id).maybeSingle();
  if (!p) throw new Problem("Staff member not found.", 404);
  if (p.super_admin) throw new Problem("A super admin's sign-in is changed in their own profile.");
  const { error } = await db.auth.admin.updateUserById(id, { email, email_confirm: true, ...(password ? { password } : {}) });
  if (error) throw new Problem(taken(error.message));
  await db.from("profiles").update({ can_sign_in: true }).eq("id", id);
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    await superAdmin(req);
    const body = await req.json().catch(() => ({}));
    if (body.action === "create") return json(await create(body));
    if (body.action === "set_login") return json(await setLogin(body));
    throw new Problem("Unknown action");
  } catch (e) {
    const status = e instanceof Problem ? e.status : 500;
    console.error(e);
    return json({ error: (e as Error)?.message ?? String(e) }, status);
  }
});

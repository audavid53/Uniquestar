// Import one child's photo from Google Drive, crop it to passport size (35x45)
// and store original + crop in the private "photos" bucket.
//
// POST { student_id } with the signed-in user's JWT. Runs with the caller's
// permissions (RLS), so a teacher can only import photos for their own class.
//
// Drive files are fetched by file id. This works when the photo (or its
// folder) is shared "Anyone with the link - Viewer". Photos that are not shared
// can instead be bulk-uploaded from the app (Manage class -> Upload photos).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { decode, Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const OUT_W = 413; // 35mm at 300dpi
const OUT_H = 531; // 45mm at 300dpi

// Head-and-shoulders crop for a portrait photo taken against a wall:
// 78% of the height, centred horizontally, starting 6% from the top.
export function passportBox(w: number, h: number) {
  let ch = Math.min(h * 0.78, (w * 45) / 35);
  let cw = (ch * 35) / 45;
  if (cw > w) { cw = w; ch = (w * 45) / 35; }
  const x = Math.max(0, (w - cw) / 2);
  const y = Math.min(Math.max(0, h * 0.06), h - ch);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(cw), h: Math.round(ch) };
}

async function fetchDrive(id: string): Promise<Uint8Array> {
  const urls = [
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
  ];
  for (const url of urls) {
    const res = await fetch(url, { redirect: "follow" });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.startsWith("image/")) return new Uint8Array(await res.arrayBuffer());
    await res.body?.cancel();
  }
  throw new Error("Drive did not return an image. Share the photo folder as 'Anyone with the link' or upload the photo in the app.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const { student_id } = await req.json();
    if (!student_id) return json({ error: "student_id is required" }, 400);

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization")! } },
    });
    const { data: student, error } = await supabase
      .from("students").select("id, drive_file_id").eq("id", student_id).maybeSingle();
    if (error) throw error;
    if (!student) return json({ error: "Student not found or not in your class" }, 404);
    if (!student.drive_file_id) return json({ error: "This child has no Drive photo" }, 400);

    const original = await fetchDrive(student.drive_file_id);
    const img = await decode(original);
    if (!(img instanceof Image)) return json({ error: "Unsupported image" }, 415);
    const box = passportBox(img.width, img.height);
    const passport = await img.crop(box.x, box.y, box.w, box.h).resize(OUT_W, OUT_H).encodeJPEG(88);

    const base = `students/${student.id}`;
    const up1 = await supabase.storage.from("photos").upload(`${base}/original.jpg`, original, { contentType: "image/jpeg", upsert: true });
    if (up1.error) throw up1.error;
    const up2 = await supabase.storage.from("photos").upload(`${base}/passport.jpg`, passport, { contentType: "image/jpeg", upsert: true });
    if (up2.error) throw up2.error;
    const upd = await supabase.from("students")
      .update({ photo_path: `${base}/passport.jpg`, photo_original_path: `${base}/original.jpg` })
      .eq("id", student.id);
    if (upd.error) throw upd.error;
    return json({ ok: true, photo_path: `${base}/passport.jpg`, crop: box });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

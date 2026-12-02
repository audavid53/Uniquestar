/** Readable message from a supabase.functions.invoke result (the body holds the real reason). */
export async function functionError(r) {
  if (r.data?.error) return r.data.error;
  if (!r.error) return null;
  try {
    const body = await r.error.context?.json?.();
    if (body?.error) return body.error;
  } catch { /* not JSON */ }
  return r.error.message;
}

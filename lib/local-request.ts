/**
 * Some of Gloss runs only on the reader's own computer: backups to GitHub, and Codex.
 * Those routes answer the local app alone, and a change only from its own page.
 */
export function localRequest(request: Request, mutation = false): boolean {
  if (process.env.VERCEL) return false;
  const host = request.headers.get("host");
  if (!["127.0.0.1:3100", "localhost:3100"].includes(host ?? "")) return false;
  if (request.headers.has("x-forwarded-host") && request.headers.get("x-forwarded-host") !== host) return false;
  if (mutation && (request.headers.get("origin") !== `http://${host}` || request.headers.get("content-type") !== "application/json")) return false;
  return true;
}

import { join } from "node:path";
import { askCodex, CodexError, type CodexEvent } from "@/lib/codex-server";
import { localRequest } from "@/lib/local-request";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Asks the reader's Codex chat on this computer and streams the answer. */
export async function POST(request: Request) {
  if (!localRequest(request, true)) return Response.json({ error: "Codex answers only in Gloss on your own computer." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const message = body?.message;
  if (typeof message !== "string" || !message.trim() || message.length > 20_000) return Response.json({ error: "A message is required." }, { status: 400 });
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: CodexEvent | { type: "error"; text: string }) => {
        if (!request.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      };
      try {
        await askCodex(message, send, { dir: join(process.cwd(), ".data"), signal: request.signal });
      } catch (e) {
        send({ type: "error", text: e instanceof CodexError ? e.message : "Codex could not answer." });
        if (!(e instanceof CodexError)) console.error(e);
      } finally {
        try { controller.close(); } catch { /* The reader has gone. */ }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" } });
}

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { Article } from "../lib/article";
import { askCodexMore, codexHere, retryCodex, startCodexCard, stopCodex } from "../lib/codex-client";
import { indexArticle } from "../lib/doc";
import { useStore } from "../lib/store";

Object.assign(globalThis, { requestAnimationFrame: (f: () => void) => setTimeout(f, 1), cancelAnimationFrame: clearTimeout });

const article: Article = { id: "spark", title: "Infinity", blocks: [{ id: "a", type: "p", runs: [{ text: "What is a typical place like?" }] }] };
const ix = indexArticle(article);
const anchor = { start: { b: "a", o: 0 }, end: { b: "a", o: 29 }, quote: "What is a typical place like?" };
const card = () => useStore.getState().glosses.spark[0];
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok()); };
const idle = () => until(() => !card().turns.at(-1)!.streaming);

let sent: string[] = [];
/** What the server streams back, sent in pieces that do not line up with its events. */
const answers = (...events: object[]) => {
  const bytes = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string).message);
    return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 17) c.enqueue(bytes.slice(i, i + 17)); c.close(); } }));
  }) as typeof fetch;
};
beforeEach(() => { sent = []; useStore.setState({ glosses: {}, activeGloss: null }); });

test("Codex is asked about books, in the local app, and never about a web page", () => {
  const here = { hostname: "127.0.0.1", port: "3100" };
  assert.equal(codexHere({ ...article, format: "epub" }, here), true);
  assert.equal(codexHere({ ...article, origin: "url", sourceUrl: "https://example.com/post" }, here), false);
  assert.equal(codexHere({ ...article, format: "epub" }, { hostname: "gloss.example", port: "" }), false);
});

test("a card opens at once and fills with what Codex writes", async () => {
  answers({ type: "chat", id: "books" }, { type: "content", text: "He asks " }, { type: "content", text: "you to look." });
  const id = startCodexCard(ix, anchor);
  assert.equal(useStore.getState().activeGloss, id);
  assert.equal(card().turns[0].streaming, true);
  await idle();
  assert.equal(card().turns[0].content, "He asks you to look.");
  assert.equal(card().codex?.chat, "books");
  assert.match(sent[0], /^Context for this passage/);
});

test("what was said first gives way to the answer", async () => {
  answers({ type: "content", text: "Let me see." }, { type: "reset" }, { type: "content", text: "The answer." });
  startCodexCard(ix, anchor);
  await idle();
  assert.equal(card().turns[0].content, "The answer.");
});

test("the same request on the same passage reopens its card; a question opens its own", async () => {
  answers({ type: "content", text: "Yes." });
  const first = startCodexCard(ix, anchor);
  await idle();
  useStore.setState({ activeGloss: null });
  assert.equal(startCodexCard(ix, anchor), first);
  assert.equal(useStore.getState().activeGloss, first);
  assert.equal(sent.length, 1);
  assert.notEqual(startCodexCard(ix, anchor, "Why typical?"), first);
});

test("a failure is shown on the card, and trying again asks the same thing", async () => {
  answers({ type: "error", text: "You've hit your usage limit." });
  startCodexCard(ix, anchor, "Why typical?");
  await idle();
  assert.equal(card().turns[0].error, "You've hit your usage limit.");
  answers({ type: "content", text: "Because." });
  retryCodex(ix, card());
  await idle();
  assert.deepEqual([card().turns.length, card().turns[0].content, card().turns[0].error], [1, "Because.", undefined]);
  assert.equal(sent[0], sent[1]);
});

test("a further question keeps the first answer and is asked again on its own after a failure", async () => {
  answers({ type: "content", text: "First." });
  startCodexCard(ix, anchor);
  await idle();
  answers({ type: "waiting" }, { type: "error", text: "No." });
  askCodexMore(ix, card(), "And Earth?");
  await idle();
  assert.equal("queued" in card().turns[2], false);
  answers({ type: "content", text: "Second." });
  retryCodex(ix, card());
  await idle();
  assert.deepEqual(card().turns.map((t) => t.content), ["First.", "And Earth?", "Second."]);
  assert.match(sent[2], /^And Earth\?/);
});

test("deleting a card while Codex writes leaves nothing behind", async () => {
  globalThis.fetch = ((_: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))))) as typeof fetch;
  const id = startCodexCard(ix, anchor);
  stopCodex(id);
  useStore.getState().removeGloss("spark", id);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(useStore.getState().glosses.spark, []);
});

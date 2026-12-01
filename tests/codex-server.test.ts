import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { askCodex, codexIdle, type CodexEvent } from "../lib/codex-server";

const bin = fileURLToPath(new URL("./fixtures/fake-codex.mjs", import.meta.url));
type State = { threads: Record<string, { model?: string; effort?: string }>; log: { method?: string; params?: Record<string, unknown>; queue?: string; message?: string }[]; env?: string[]; args?: string[][] };

async function scene(state: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "gloss-codex-test-"));
  await writeFile(join(dir, "state.json"), JSON.stringify({ threads: {}, log: [], ...state }));
  const events: CodexEvent[] = [];
  const ask = (message = "Context for this passage.", extra: { signal?: AbortSignal; bin?: string; pickup?: number } = {}) =>
    askCodex(message, (e) => events.push(e), { dir, home: dir, bin, poll: 10, ...extra });
  const seen = async () => JSON.parse(await readFile(join(dir, "state.json"), "utf8")) as State;
  const said = () => events.reduce((t, e) => (e.type === "content" ? t + e.text : e.type === "reset" ? "" : t), "");
  /** The chat the reader chose for their books, with its own settings. */
  const bind = (chat: string) => writeFile(join(dir, "codex-chat.json"), JSON.stringify({ chat }));
  const bound = async () => JSON.parse(await readFile(join(dir, "codex-chat.json"), "utf8"));
  /** Settling a chat happens behind the answer. */
  const settled = () => codexIdle();
  return { dir, events, ask, seen, said, bind, bound, settled };
}
const mine = (extra: object = {}) => ({ books: { model: "gpt-6-astra", effort: "high", turns: [], ...extra } });

test("with no chat chosen, the first card opens one and streams the answer into the card", async () => {
  const s = await scene();
  await s.ask();
  assert.equal(s.said(), "Hello there.");
  assert.deepEqual(s.events[0], { type: "chat", id: "thread-1" });
  assert.ok(s.events.filter((e) => e.type === "content").length > 1, "streamed, not sent at once");
  const { log } = await s.seen();
  assert.equal(log.find((l) => l.method === "thread/name/set")?.params?.name, "Gloss");
});

test("the next card goes to the same chat", async () => {
  const s = await scene();
  await s.ask();
  await s.ask("Second.");
  const { log } = await s.seen();
  assert.equal(log.filter((l) => l.method === "thread/start").length, 1);
  assert.equal(log.find((l) => l.method === "thread/resume")?.params?.threadId, "thread-1");
});

test("cards go to the chat the reader chose", async () => {
  const s = await scene({ threads: mine() });
  await s.bind("books");
  await s.ask();
  assert.deepEqual(s.events[0], { type: "chat", id: "books" });
  assert.equal(s.said(), "Hello there.");
  await s.settled();
  assert.equal((await s.bound()).chat, "books");
});

test("the reader's chat keeps its own model, folder, access and instructions, and gets its effort back", async () => {
  const s = await scene({ threads: mine() });
  await s.bind("books");
  await s.ask();
  await s.settled();
  const { log, threads } = await s.seen();
  for (const { params } of log.filter((l) => l.method === "thread/resume" || l.method === "turn/start"))
    for (const setting of ["cwd", "sandbox", "sandboxPolicy", "approvalPolicy", "developerInstructions", "baseInstructions"]) assert.ok(!(setting in params!), setting);
  assert.equal(log.find((l) => l.method === "turn/start")?.params?.effort, "low");
  assert.equal(threads.books.model, "gpt-6-astra");
  assert.equal(threads.books.effort, "high");
  assert.deepEqual(await s.bound(), { chat: "books" });
});

test("an effort left low by a stopped server is still given back", async () => {
  const s = await scene({ threads: mine({ effort: "low" }) });
  await writeFile(join(s.dir, "codex-chat.json"), JSON.stringify({ chat: "books", model: "gpt-6-astra", effort: "high" }));
  await s.ask();
  await s.settled();
  assert.equal((await s.seen()).threads.books.effort, "high");
  assert.deepEqual(await s.bound(), { chat: "books" });
});

test("two cards asked at once wait for each other instead of fighting over the chat", async () => {
  const s = await scene();
  await Promise.all([s.ask("One."), s.ask("Two.")]);
  const { log } = await s.seen();
  assert.equal(log.filter((l) => l.method === "thread/start").length, 1);
  assert.equal(log.filter((l) => l.method === "turn/start").length, 2);
});

test("a chat deleted in Codex is replaced by a new one", async () => {
  const s = await scene();
  await s.bind("gone");
  await s.ask();
  await s.settled();
  assert.deepEqual(s.events[0], { type: "chat", id: "thread-1" });
  assert.equal((await s.bound()).chat, "thread-1");
});

test("with the chat open in the app, the message is queued there and the answer followed", async () => {
  const s = await scene({ threads: { open: { busy: true, turns: [{ id: "old", status: "completed", items: [{ type: "userMessage", content: [{ type: "text", text: "Earlier." }] }, { type: "agentMessage", id: "a", text: "Old answer." }] }] } } });
  await s.bind("open");
  await s.ask("-- What is this?");
  assert.deepEqual(s.events.slice(0, 2), [{ type: "chat", id: "open" }, { type: "waiting" }]);
  assert.equal(s.said(), "Queued answer.");
  const { log } = await s.seen();
  assert.equal(log.find((l) => l.queue)?.message, "-- What is this?");
});

test("a chat the app never picks up ends with a way out, not an endless wait", async () => {
  const s = await scene({ threads: { open: { busy: true, turns: [] } } });
  await s.bind("open");
  const slow = fileURLToPath(new URL("./fixtures/fake-codex-ignores-queue.sh", import.meta.url));
  await assert.rejects(s.ask("Hi.", { bin: slow, pickup: 80 }), /open in Codex/);
});

test("Codex has no tools to act with: no commands, no MCP servers, no web, no project files", async () => {
  const s = await scene({ threads: mine() });
  await s.ask();
  await s.bind("books");
  await s.ask();
  const { log, args } = await s.seen();
  for (const method of ["thread/start", "thread/resume"]) {
    const { config } = log.find((l) => l.method === method)!.params as { config: Record<string, unknown> };
    assert.equal(config["mcp_servers.slack.enabled"], false);
    assert.equal(config["mcp_servers.kuis-jira.enabled"], false);
    assert.equal(config.web_search, "disabled");
    assert.equal(config.project_doc_max_bytes, 0);
  }
  // A chat Gloss opens itself can only read.
  const own = log.find((l) => l.method === "thread/start")!.params!;
  assert.equal(own.sandbox, "read-only");
  assert.equal(own.approvalPolicy, "never");
  for (const run of args!) if (run[0] === "app-server")
    for (const tool of ["shell_tool", "unified_exec", "code_mode_host", "apps", "plugins", "computer_use", "browser_use"]) assert.match(run.join(" "), new RegExp(`--disable ${tool}( |$)`));
});

test("the server's own keys are not handed to Codex", async () => {
  process.env.SPEKO_API_KEY = "test-only";
  try {
    const s = await scene();
    await s.ask();
    const { env } = await s.seen();
    assert.ok(!env!.some((k) => /KEY|TOKEN|SECRET/.test(k)), env!.join(" "));
  } finally { delete process.env.SPEKO_API_KEY; }
});

test("a line said before the answer gives way to it", async () => {
  const s = await scene({ messages: ["Let me see.", "The answer."] });
  await s.ask();
  assert.equal(s.said(), "The answer.");
});

test("what went wrong reaches the reader in Codex's own words", async () => {
  const s = await scene({ fail: "You've hit your usage limit." });
  await assert.rejects(s.ask(), /usage limit/);
});

test("without Codex installed, the card says so", async () => {
  const s = await scene();
  await assert.rejects(s.ask("Hi.", { bin: "/nowhere/codex" }), /Codex is not installed/);
});

test("deleting a card stops the answer being written", async () => {
  const s = await scene({ hang: true });
  const stop = new AbortController();
  const asked = s.ask("Hi.", { signal: stop.signal });
  setTimeout(() => stop.abort(), 600);
  await assert.rejects(asked, /Stopped/);
});

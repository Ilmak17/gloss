/** The reader's Codex chat about books, on this computer: Gloss asks it through the Codex CLI they are already signed in to. */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** `waiting`: the chat is open in the Codex app, so the message is queued there. `reset`: what was said so far gives way to the answer. */
export type CodexEvent = { type: "chat"; id: string } | { type: "waiting" } | { type: "content"; text: string } | { type: "reset" };
export class CodexError extends Error {}

type Options = { dir: string; signal?: AbortSignal; bin?: string; home?: string; poll?: number; pickup?: number };
type Params = Record<string, unknown>;
type Item = { type: string; id?: string; text?: string; content?: { type: string; text?: string }[] };
type Turn = { id: string; status: string; items: Item[]; completedAt?: number | null; error?: { message: string } | null };

/** For a chat Gloss opens itself; a chat of the reader's keeps its model. */
const MODEL = "gpt-6.2-sol";
const EFFORT = "low";
/** How long an answer may take, and how long the app may take to pick up a queued message. */
const ANSWER_MS = 120_000;
const PICKUP_MS = 60_000;

/**
 * A card needs words, not tools. A passage is untrusted text and the reader's own
 * Codex may have full access to this computer, so everything it could act with is
 * off here, whatever access the chat itself has.
 */
const TOOLS_OFF = ["shell_tool", "unified_exec", "code_mode_host", "apps", "plugins", "hooks", "browser_use", "computer_use", "in_app_browser", "image_generation", "view_image", "multi_agent", "memories", "goals", "sleep_tool", "skill_search", "tool_suggest"];

/** Only what Codex needs to run: the server's own keys stay here. */
function environment(home: string): NodeJS.ProcessEnv {
  const pass = Object.fromEntries(["USER", "LOGNAME", "TMPDIR", "LANG", "CODEX_HOME", "HTTPS_PROXY", "SSL_CERT_FILE"].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));
  return { ...pass, HOME: home, PATH: `${process.env.PATH ?? "/usr/bin:/bin"}:/opt/homebrew/bin:/usr/local/bin` } as unknown as NodeJS.ProcessEnv;
}

const notFound = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const missing = () => new CodexError("Codex is not installed on this computer, or Gloss cannot find it.");

/** One `codex app-server`, spoken to in JSON lines. */
class AppServer {
  private child: ChildProcessWithoutNullStreams;
  private next = 0;
  private waiting = new Map<number, { resolve: (r: never) => void; reject: (e: Error) => void }>();
  private ended: Error | null = null;
  onNotice: (method: string, params: Params) => void = () => {};
  onEnd: (e: Error) => void = () => {};

  constructor(bin: string, home: string) {
    this.child = spawn(bin, ["app-server", ...TOOLS_OFF.flatMap((f) => ["--disable", f])], { env: environment(home), stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr.resume();
    this.child.stdin.on("error", () => {});
    this.child.on("error", (e) => this.end(notFound(e) ? missing() : new CodexError(`Codex could not start: ${e.message}`)));
    this.child.on("exit", () => this.end(new CodexError("Codex stopped before it answered.")));
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      let m: { id?: number; method?: string; params?: Params; result?: never; error?: { message?: string } };
      try { m = JSON.parse(line); } catch { return; }
      if (m.method) {
        // Nothing is granted: a request to approve or run something is turned down.
        if (m.id !== undefined) this.write({ id: m.id, error: { code: -32601, message: "Not available here." } });
        else this.onNotice(m.method, m.params ?? {});
        return;
      }
      const w = m.id === undefined ? undefined : this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id!);
      if (m.error) w.reject(new CodexError(m.error.message ?? "Codex refused the request."));
      else w.resolve(m.result as never);
    });
  }

  private write(m: object) { this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`); }

  private end(e: Error) {
    if (this.ended) return;
    this.ended = e;
    for (const w of this.waiting.values()) w.reject(e);
    this.waiting.clear();
    this.onEnd(e);
  }

  call<T>(method: string, params: Params): Promise<T> {
    if (this.ended) return Promise.reject(this.ended);
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (r: never) => void, reject });
      this.write({ id, method, params });
    });
  }

  async start() {
    await this.call("initialize", { clientInfo: { name: "gloss", title: "Gloss", version: "1" }, capabilities: { experimentalApi: true } });
    this.write({ method: "initialized" });
  }

  /** Resolves once the process is gone, which is what lets the chat be opened in the Codex app. */
  async close() {
    if (this.child.exitCode !== null || this.child.signalCode !== null || this.child.pid === undefined) return;
    await new Promise<void>((done) => {
      const force = setTimeout(() => this.child.kill("SIGKILL"), 2000);
      this.child.once("exit", () => { clearTimeout(force); done(); });
      this.child.stdin.end();
      this.child.kill();
    });
  }
}

/* Which chat the cards go to, and the model and effort to give back to it after a card. */
type Chat = { chat: string; model?: string; effort?: string };
const chatFile = (dir: string) => join(dir, "codex-chat.json");
const readChat = async (dir: string): Promise<Partial<Chat>> => JSON.parse(await readFile(chatFile(dir), "utf8").catch(() => "{}"));
async function saveChat(dir: string, chat: Chat) {
  const temp = `${chatFile(dir)}.tmp`;
  await writeFile(temp, JSON.stringify(chat));
  await rename(temp, chatFile(dir));
}

/** One answer at a time: a chat has a single writer. Held globally, as a dev server reloads this module. */
const shared = globalThis as { glossCodexLine?: Promise<unknown> };

/** Resolves once nothing is being asked or tidied up. */
export const codexIdle = async () => { await shared.glossCodexLine; };

/** Asks the reader's chat, opening one if they have not chosen any, and reports the answer as it is written. */
export function askCodex(message: string, on: (e: CodexEvent) => void, opts: Options): Promise<void> {
  const turn = (shared.glossCodexLine ?? Promise.resolve()).then(() => answer(message, on, opts));
  shared.glossCodexLine = turn.catch(() => {}).then(() => settle(opts)).catch(() => {});
  return turn;
}

const settings = async (server: AppServer) => {
  const { config } = await server.call<{ config?: { mcp_servers?: Params } }>("config/read", { includeLayers: false });
  return {
    ...Object.fromEntries(Object.keys(config?.mcp_servers ?? {}).map((name) => [`mcp_servers.${name}.enabled`, false])),
    web_search: "disabled", project_doc_max_bytes: 0,
  };
};

async function answer(message: string, on: (e: CodexEvent) => void, opts: Options): Promise<void> {
  const { dir, signal, home = homedir(), bin = process.env.GLOSS_CODEX_BIN || "codex" } = opts;
  if (signal?.aborted) throw new CodexError("Stopped.");
  const work = join(dir, "codex");
  await mkdir(work, { recursive: true });
  const server = new AppServer(bin, home);
  let stop: (e: Error) => void = () => {};
  const stopped = new Promise<never>((_, reject) => { stop = reject; });
  stopped.catch(() => {});
  server.onEnd = (e) => stop(e);
  const abort = () => stop(new CodexError("Stopped."));
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(() => stop(new CodexError("Codex took too long to answer.")), ANSWER_MS);
  const until = <T>(p: Promise<T>) => Promise.race([p, stopped]);
  try {
    await until(server.start());
    const config = await until(settings(server));
    const saved = await readChat(dir);
    let chat = saved.chat;
    if (chat) {
      try {
        // The chat is the reader's: its model, folder, access and instructions are left alone.
        const now = await until(server.call<{ model?: string; reasoningEffort?: string | null }>("thread/resume", { threadId: chat, excludeTurns: true, config }));
        const { model, effort } = saved.effort ? saved : { model: now.model, effort: now.reasoningEffort };
        if (model && effort && effort !== EFFORT) await saveChat(dir, { chat, model, effort });
      } catch (e) {
        if (!(e instanceof CodexError)) throw e;
        if (/active writer/.test(e.message)) {
          on({ type: "chat", id: chat });
          on({ type: "waiting" });
          return await until(throughQueue(server, chat, message, on, { ...opts, bin, home }));
        }
        // Deleted or archived in Codex: a new chat takes its place.
        if (!/no rollout|not found|archived/i.test(e.message)) throw e;
        chat = undefined;
      }
    }
    if (!chat) {
      const { thread } = await until(server.call<{ thread: { id: string } }>("thread/start", { model: MODEL, cwd: work, sandbox: "read-only", approvalPolicy: "never", config }));
      chat = thread.id;
      await until(server.call("thread/name/set", { threadId: chat, name: "Gloss" }));
      await saveChat(dir, { chat });
    }
    on({ type: "chat", id: chat });
    await until(streamed(server, chat, message, on));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    await server.close();
  }
}

/** A card is answered at low effort, which would stay with the chat: the reader's own is put back. */
async function settle({ dir, home = homedir(), bin = process.env.GLOSS_CODEX_BIN || "codex" }: Options) {
  const { chat, model, effort } = await readChat(dir);
  if (!chat || !model || !effort) return;
  const server = new AppServer(bin, home);
  try {
    await server.start();
    const config = await settings(server);
    // Together: an effort alone would take the chat off its model.
    await server.call("thread/resume", { threadId: chat, excludeTurns: true, model, config: { ...config, model_reasoning_effort: effort } });
    await saveChat(dir, { chat });
  } finally {
    await server.close();
  }
}

/** Runs a turn in this process, word by word. */
async function streamed(server: AppServer, chat: string, message: string, on: (e: CodexEvent) => void) {
  let spoke: string | null = null;
  const done = new Promise<void>((resolve, reject) => {
    server.onNotice = (method, params) => {
      if (params.threadId !== chat) return;
      if (method === "item/agentMessage/delta") {
        const { itemId, delta } = params as { itemId: string; delta: string };
        if (spoke !== null && spoke !== itemId) on({ type: "reset" });
        spoke = itemId;
        on({ type: "content", text: delta });
      } else if (method === "turn/completed") {
        const { status, error } = params.turn as Turn;
        if (status === "completed" && spoke !== null) resolve();
        else reject(new CodexError(error?.message ?? "Codex did not answer."));
      }
    };
  });
  done.catch(() => {});
  await server.call("turn/start", { threadId: chat, effort: EFFORT, input: [{ type: "text", text: message, text_elements: [] }] });
  await done;
}

/** The app holds the chat: it is handed the message, and its answer is read from the chat as it is written. */
async function throughQueue(server: AppServer, chat: string, message: string, on: (e: CodexEvent) => void, opts: Required<Pick<Options, "bin" | "home">> & Options) {
  const { poll = 600, pickup = PICKUP_MS, signal } = opts;
  const turns = async () => (await server.call<{ data: Turn[] }>("thread/turns/list", { threadId: chat, limit: 8, itemsView: "full" })).data;
  const asks = (t: Turn) => t.items.some((i) => i.type === "userMessage" && (i.content ?? []).map((c) => c.text ?? "").join("").trim() === message.trim());
  const before = new Set((await turns()).map((t) => t.id));
  await new Promise<void>((resolve, reject) => execFile(opts.bin, ["queue", `--thread=${chat}`, `--message=${message}`], { env: environment(opts.home), timeout: 20_000 },
    (e) => (e ? reject(notFound(e) ? missing() : new CodexError("Your chat is open in Codex and did not take the message. Close the chat there and try again.")) : resolve())));
  const since = Date.now();
  let said = "";
  while (!signal?.aborted) {
    const mine = (await turns()).find((t) => !before.has(t.id) && asks(t));
    if (mine) {
      const text = mine.items.findLast((i) => i.type === "agentMessage")?.text ?? "";
      if (!text.startsWith(said)) { on({ type: "reset" }); said = ""; }
      if (text.length > said.length) { on({ type: "content", text: text.slice(said.length) }); said = text; }
      if (mine.status === "completed" && said) return;
      // A turn the app is still running reads as interrupted, with no end.
      if (mine.status !== "inProgress" && mine.completedAt) throw new CodexError(mine.error?.message ?? "Codex did not answer.");
    } else if (Date.now() - since > pickup) {
      throw new CodexError("Your chat is open in Codex and has not picked up the message. Open it there, or close it and try again.");
    }
    await new Promise((r) => setTimeout(r, poll));
  }
}

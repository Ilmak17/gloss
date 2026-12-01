#!/usr/bin/env node
// Stands in for the Codex CLI: the app-server protocol over stdio, and `queue`.
// Its state lives in $HOME/state.json, so a test can set the scene and read what happened.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const file = join(process.env.HOME, "state.json");
const load = () => JSON.parse(readFileSync(file, "utf8"));
// Whole or not at all: a test may read it, or stop this process, at any moment.
const save = (s) => { writeFileSync(`${file}.${process.pid}`, JSON.stringify(s)); renameSync(`${file}.${process.pid}`, file); };
const note = (entry) => { const s = load(); s.log.push(entry); save(s); };

const s0 = load();
s0.env = Object.keys(process.env).sort();
s0.args ??= [];
s0.args.push(process.argv.slice(2));
save(s0);

const arg = (name) => process.argv.map((a) => a.match(new RegExp(`^--${name}=([\\s\\S]*)$`))?.[1]).find((v) => v !== undefined);
if (process.argv[2] === "queue") {
  note({ queue: arg("thread"), message: arg("message") });
  const s = load();
  const answer = s.queueAnswer ?? "Queued answer.";
  s.threads[arg("thread")].turns.push({ id: "q", status: "interrupted", completedAt: null, items: [ // how a turn another process is still running reads
    { type: "userMessage", content: [{ type: "text", text: arg("message") }] },
    { type: "agentMessage", id: "m", text: answer.slice(0, 4) }] });
  save(s);
  process.exit(0);
}

const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const turn = async (threadId) => {
  const s = load();
  if (s.hang) return;
  if (s.fail) { send({ method: "turn/completed", params: { threadId, turn: { id: "t", status: "failed", items: [], error: { message: s.fail } } } }); return; }
  for (const [i, text] of (s.messages ?? ["Hello there."]).entries()) {
    send({ method: "item/started", params: { threadId, item: { type: "agentMessage", id: `m${i}` } } });
    for (const delta of text.match(/\S+\s*/g)) {
      send({ method: "item/agentMessage/delta", params: { threadId, itemId: `m${i}`, delta } });
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  send({ method: "turn/completed", params: { threadId, turn: { id: "t", status: "completed", items: [], error: null } } });
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  note({ method, params });
  const s = load();
  const ok = (result) => send({ id, result });
  const no = (message) => send({ id, error: { code: -32600, message } });
  if (method === "initialize") return ok({});
  if (method === "config/read") return ok({ config: { mcp_servers: { slack: {}, "kuis-jira": {} } } });
  if (method === "thread/start") {
    const tid = `thread-${Object.keys(s.threads).length + 1}`;
    s.threads[tid] = { model: "gpt-6.2-sol", effort: "low", turns: [] };
    save(s);
    return ok({ thread: { id: tid }, model: "gpt-6.2-sol", reasoningEffort: "low" });
  }
  if (method === "thread/name/set") return ok({});
  if (method === "thread/resume") {
    if (!s.threads[params.threadId]) return no(`no rollout found for thread id ${params.threadId}`);
    if (s.threads[params.threadId].busy) return no(`thread ${params.threadId} already has an active writer`);
    const t = s.threads[params.threadId];
    // As in Codex, what a resume or a turn sets stays with the chat.
    const was = { model: t.model, reasoningEffort: t.effort };
    // An effort set without a model takes the chat off its own model.
    if (params.config?.model_reasoning_effort) { t.effort = params.config.model_reasoning_effort; t.model = "gpt-6.2-sol"; }
    if (params.model) t.model = params.model;
    save(s);
    return ok({ thread: { id: params.threadId }, ...was });
  }
  if (method === "thread/turns/list") {
    const t = s.threads[params.threadId];
    ok({ data: t.turns.toReversed().slice(0, params.limit) });
    const q = t.turns.find((x) => x.id === "q");
    if (q) { q.items[1].text = s.queueAnswer ?? "Queued answer."; q.status = "completed"; q.completedAt = 1; save(s); }
    return;
  }
  if (method === "turn/start") { if (params.effort) s.threads[params.threadId].effort = params.effort; save(s); ok({ turn: { id: "t" } }); void turn(params.threadId); }
});

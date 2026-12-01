import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../app/api/codex/route";

const post = (headers: Record<string, string>, body: unknown = { message: "" }) =>
  POST(new Request("http://127.0.0.1:3100/api/codex", { method: "POST", headers, body: JSON.stringify(body) }));
const local = { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100", "content-type": "application/json" };

test("only Gloss's own page on this computer can reach Codex", async () => {
  assert.equal((await post({ ...local, origin: "https://evil.test" })).status, 403);
  assert.equal((await post({ ...local, host: "evil.test", origin: "http://evil.test" })).status, 403);
  assert.equal((await post({ host: local.host, "content-type": "application/json" })).status, 403);
  assert.equal((await post({ ...local, "content-type": "text/plain" })).status, 403);
  assert.equal((await post({ ...local, "x-forwarded-host": "gloss.example" })).status, 403);
});

test("a deployed Gloss never runs Codex", async () => {
  process.env.VERCEL = "1";
  try { assert.equal((await post(local)).status, 403); } finally { delete process.env.VERCEL; }
});

test("an empty or endless message is turned down before Codex is started", async () => {
  for (const body of [{}, null, { message: "  " }, { message: 5 }, { message: "x".repeat(20_001) }]) assert.equal((await post(local, body)).status, 400);
});

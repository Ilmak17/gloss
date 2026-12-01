"use client";

import type { Article } from "./article";
import { documentKind } from "./books";
import { cardMessage, followUpMessage } from "./codex-card";
import type { CodexEvent } from "./codex-server";
import type { DocIndex } from "./doc";
import { uid, useStore, type Anchor, type Gloss, type Turn } from "./store";

/**
 * Codex runs on the reader's own computer, so only the local app can ask it, and
 * only about books. Text around a passage goes along unseen, and with the chat open
 * in the Codex app its agent may have full access: a web page is not let near it.
 */
export const codexHere = (article: Article, at: Pick<Location, "hostname" | "port"> = location) =>
  documentKind(article) === "book" && ["127.0.0.1", "localhost"].includes(at.hostname) && at.port === "3100";

const running = new Map<string, AbortController>();

/** Stops an answer being written, when its card is deleted. */
export function stopCodex(id: string) {
  running.get(id)?.abort();
  running.delete(id);
}

const blank = (): Turn => ({ role: "assistant", content: "", streaming: true });

async function write(ix: DocIndex, id: string, message: string) {
  const articleId = ix.article.id;
  const st = useStore.getState();
  const last = (fn: (t: Turn) => Turn) => useStore.getState().updateGloss(articleId, id, (g) => ({ ...g, turns: g.turns.map((t, i) => (i === g.turns.length - 1 ? fn(t) : t)) }));
  const stop = new AbortController();
  running.set(id, stop);
  let pending = "", raf = 0;
  // Words arrive in bursts: they are laid on the page a frame at a time.
  const flush = () => {
    raf = 0;
    const add = pending;
    pending = "";
    if (add) last((t) => ({ ...t, content: t.content + add }));
  };
  try {
    const res = await fetch("/api/codex", {
      method: "POST", signal: stop.signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
    if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Codex could not answer.");
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const frames = buf.split("\n\n");
      buf = frames.pop() ?? "";
      for (const f of frames) {
        const e = JSON.parse(f.slice(5)) as CodexEvent | { type: "error"; text: string };
        if (e.type === "content") { pending += e.text; raf ||= requestAnimationFrame(flush); }
        else if (e.type === "reset") { pending = ""; last((t) => ({ ...t, content: "" })); }
        else if (e.type === "chat") st.updateGloss(articleId, id, (g) => ({ ...g, codex: { chat: e.id } }));
        else if (e.type === "waiting") last((t) => ({ ...t, queued: true }));
        else throw new Error(e.text);
      }
    }
    flush();
  } catch (e) {
    flush();
    if (!stop.signal.aborted) last((t) => ({ ...t, error: e instanceof TypeError ? "Gloss lost the connection to its local server." : (e as Error).message }));
  } finally {
    cancelAnimationFrame(raf);
    running.delete(id);
    last(({ queued: _, ...t }) => ({ ...t, streaming: false }));
  }
}

/** Codex writes a card on a passage: its context, or an answer to a question. Asked again, the card reopens. */
export function startCodexCard(ix: DocIndex, anchor: Anchor, question?: string): string {
  const st = useStore.getState();
  st.setUI({ focusMode: false, notebookOpen: false });
  const same = (st.glosses[ix.article.id] ?? []).findLast((g) => g.codex && g.question === question && JSON.stringify(g.anchor) === JSON.stringify(anchor));
  if (same) {
    st.setUI({ activeGloss: same.id });
    return same.id;
  }
  const g: Gloss = { id: uid(), articleId: ix.article.id, codex: {}, anchor, action: question ? "ask" : "explain", question, turns: [blank()], createdAt: Date.now() };
  st.addGloss(g);
  void write(ix, g.id, cardMessage(ix, anchor, question));
  return g.id;
}

export function askCodexMore(ix: DocIndex, g: Gloss, question: string) {
  useStore.getState().updateGloss(g.articleId, g.id, (x) => ({ ...x, turns: [...x.turns, { role: "user", content: question }, blank()] }));
  void write(ix, g.id, followUpMessage(ix, g.anchor!, question));
}

/** Asks for the last answer again, after it failed. */
export function retryCodex(ix: DocIndex, g: Gloss) {
  const asked = g.turns.at(-2);
  useStore.getState().updateGloss(g.articleId, g.id, (x) => ({ ...x, turns: [...x.turns.slice(0, -1), blank()] }));
  void write(ix, g.id, asked ? followUpMessage(ix, g.anchor!, asked.content) : cardMessage(ix, g.anchor!, g.question));
}

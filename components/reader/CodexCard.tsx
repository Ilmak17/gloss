"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { anchorToRange } from "@/lib/anchor";
import { parseCard, termAnchors } from "@/lib/codex-card";
import { askCodexMore, retryCodex } from "@/lib/codex-client";
import { resumeAfterStudy, useListen } from "@/lib/listening";
import { keepInRotation, retire } from "@/lib/review";
import { useStore, type Gloss, type Turn } from "@/lib/store";
import { useReader } from "./context";
import { useMarginThought } from "./useMarginThought";

const WIDTH = 300;

/** Words come in like ink as they are written; words already there just stand. */
function Ink({ text, live }: { text: string; live: boolean }) {
  if (!live) return <>{text}</>;
  return <>{text.split(" ").map((w, i) => <span key={i} className="codex-word">{w} </span>)}</>;
}

/**
 * A card Codex writes in the margin, level with its passage: no box, set in the
 * book's own type. A pencil line draws down the passage while Codex reads; words
 * worth knowing are marked in the text and light up from either side.
 */
export function CodexCard({ gloss }: { gloss: Gloss }) {
  const { ix } = useReader();
  const update = useStore(s => s.updateGloss);
  const studyPaused = useListen(s => s.studyPaused);
  const { card, place, leaving, close } = useMarginThought({ id: gloss.id, side: "right", maxWidth: WIDTH });
  const [hot, setHot] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // Answers already here when the card opened are simply there.
  const [settled] = useState(() => gloss.turns.filter(t => !t.streaming).length);
  const last = gloss.turns[gloss.turns.length - 1];
  const busy = !!last?.streaming;
  const reading = busy && !last.content;
  const answered = gloss.turns.some(t => t.role === "assistant" && t.content);
  const kept = !!gloss.review && !gloss.review.off;

  const placed = !!place;
  useEffect(() => { if (placed) card.current?.focus({ preventScroll: true }); }, [placed, card]);
  useEffect(() => { if (asking) input.current?.focus({ preventScroll: true }); }, [asking]);
  // A new answer comes into view when the card is taller than the window.
  const [opened] = useState(gloss.turns.length);
  useEffect(() => { if (gloss.turns.length > opened) card.current?.scrollTo({ top: card.current.scrollHeight, behavior: "smooth" }); }, [gloss.turns.length, opened, card]);

  // The words worth knowing, marked in the passage without touching its text.
  const content = gloss.turns[0]?.content ?? "";
  const words = useMemo(() => parseCard(content).terms.map(t => t.text).join("\n"), [content]);
  const spots = useMemo(() => (gloss.anchor && words ? termAnchors(ix, gloss.anchor, words.split("\n")) : []), [ix, gloss.anchor, words]);
  const inText = new Set(spots.map(s => s.term));
  useEffect(() => {
    if (!("highlights" in CSS) || !spots.length || !placed) return;
    const ranges = spots.flatMap(s => { const range = anchorToRange(s.anchor); return range ? [{ term: s.term, range }] : []; });
    CSS.highlights.set("codex-term", new Highlight(...ranges.map(r => r.range)));
    const on = ranges.filter(r => r.term === hot).map(r => r.range);
    if (on.length) CSS.highlights.set("codex-term-on", new Highlight(...on));
    else CSS.highlights.delete("codex-term-on");
    const over = (e: PointerEvent) => {
      if (card.current?.contains(e.target as Node)) return;
      const at = ranges.find(({ range }) => [...range.getClientRects()].some(r => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom));
      setHot(at ? at.term : null);
    };
    document.addEventListener("pointermove", over);
    return () => {
      document.removeEventListener("pointermove", over);
      CSS.highlights.delete("codex-term");
      CSS.highlights.delete("codex-term-on");
    };
  }, [spots, hot, placed, place, card]);

  const keep = () => update(gloss.articleId, gloss.id, g => ({ ...g, review: kept ? retire(g) : g.review ? { ...g.review, off: false } : keepInRotation(g) }));

  const answer = (t: Turn, i: number) => {
    const { paragraphs, terms } = parseCard(t.content);
    const live = i >= settled;
    return <div key={i} className="codex-answer">
      {paragraphs.map((p, n) => <p key={n} className={n === 0 ? "codex-gist" : "codex-why"}><Ink text={p} live={live} /></p>)}
      {terms.length > 0 && <dl className="codex-terms">{terms.map((term, n) => <div key={n} className={live ? "codex-word" : undefined}
        onPointerEnter={i === 0 ? () => setHot(n) : undefined} onPointerLeave={i === 0 ? () => setHot(null) : undefined}>
        <dt className={i === 0 && inText.has(n) ? `is-linked${hot === n ? " is-hot" : ""}` : undefined}>{term.text}</dt><dd>{term.note}</dd>
      </div>)}</dl>}
      {t.streaming && !t.content && <p className="codex-reading">{t.queued ? "Waiting for Codex, where this chat is open" : "Codex is reading"}</p>}
      {t.error && <p className="codex-error">{t.error} <button type="button" onClick={() => retryCodex(ix, gloss)}>Try again</button></p>}
    </div>;
  };

  const box = place?.card;
  return <>
    {place?.rule && <div className={`codex-rule${reading ? " is-reading" : ""}${leaving ? " is-leaving" : ""}`} aria-hidden
      style={{ left: place.rule.left, top: place.rule.top, height: place.rule.height }} />}
    <aside ref={card} tabIndex={-1} aria-label="Codex on this passage" aria-busy={busy}
      className={`codex-card ${box?.mode === "overlay" ? "is-over" : "is-beside"}${leaving ? " is-leaving" : ""}`}
      style={!box ? { visibility: "hidden" } : box.mode === "margin" ? { left: box.left, top: box.top, width: box.width, maxHeight: box.maxHeight } : undefined}
      onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
        else if (e.target instanceof HTMLInputElement) e.stopPropagation();
      }}>
      <button type="button" className="codex-close" aria-label="Close. The card stays saved." title="Close · Esc" onClick={close}><X size={14} strokeWidth={1.6} /></button>
      {gloss.question && <p className="codex-question">{gloss.question}</p>}
      {gloss.turns.map((t, i) => t.role === "user" ? <p key={i} className="codex-question">{t.content}</p> : answer(t, i))}
      {asking && <form className="codex-ask" onSubmit={e => {
        e.preventDefault();
        const question = draft.trim();
        if (!question || busy) return;
        askCodexMore(ix, gloss, question);
        setDraft("");
        setAsking(false);
        card.current?.focus({ preventScroll: true });
      }}><input ref={input} value={draft} maxLength={2000} placeholder="Ask about this passage" aria-label="Ask about this passage" onChange={e => setDraft(e.target.value)} /></form>}
      {answered && !busy && <footer className="codex-foot">
        <button type="button" aria-expanded={asking} onClick={() => setAsking(a => !a)}>Ask more</button>
        {gloss.codex?.chat && <a href={`codex://threads/${encodeURIComponent(gloss.codex.chat)}`} title="Continue in the book’s Codex chat">Open in Codex</a>}
        <button type="button" aria-pressed={kept} title={kept ? "Coming back in your daily review" : "Bring this back in your daily review"} onClick={keep}>{kept ? "Kept" : "Keep"}</button>
      </footer>}
      {studyPaused && answered && !busy && <button type="button" className="codex-resume" onClick={() => { close(); resumeAfterStudy(); }}>Resume listening</button>}
      <span className="sr-only" role="status">{busy ? "Codex is writing" : answered ? "The card is ready" : ""}</span>
    </aside>
  </>;
}

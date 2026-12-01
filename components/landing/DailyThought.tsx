"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { isCodexCard, parseCard } from "@/lib/codex-card";
import { isRecap } from "@/lib/recap";
import { isRecall } from "@/lib/sitting";
import { keepInRotation, retire, todaysThoughts } from "@/lib/review";
import { useStore } from "@/lib/store";
import { Desk } from "./Desk";

/** Reuses the highlight review intervals; the conclusion stays hidden until recall. */
export function DailyThought() {
  const glosses = useStore(s => s.glosses);
  const library = useStore(s => s.library);
  const update = useStore(s => s.updateGloss);
  const [revealed, setRevealed] = useState<string | null>(null);
  const { deck } = todaysThoughts(Object.values(glosses).flat().filter(g => library.some(b => b.id === g.articleId)));
  const pick = deck[0];
  if (!pick) return null;
  const title = library.find(b => b.id === pick.articleId)?.title ?? "Your book";
  const open = revealed === pick.id;
  // A chapter recap asks for the chapter's main idea, a recall of last time for what happened; any other thought, whether it still holds.
  const chapter = isRecap(pick), recap = chapter || isRecall(pick);
  // A card from Codex is recalled as a passage: say what it means, then read the card again.
  if (isCodexCard(pick)) return <Desk label="A passage to recall">
    <article className="thought-review">
      <p className="thought-book">{title}</p>
      <h2>{pick.question ?? "What is the author saying here?"}</h2>
      <p className="thought-review-claim">{pick.anchor?.quote}</p>
      {!open ? <><p className="thought-lead">Say it in your own words, then compare with the card.</p><button type="button" className="thought-primary" onClick={() => setRevealed(pick.id)}>Reveal the card</button></> : <>
        <div className="thought-review-answer"><span>Codex wrote</span>{parseCard(pick.turns[0].content).paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
        <div className="thought-actions"><button type="button" className="thought-back" onClick={() => update(pick.articleId, pick.id, g => ({ ...g, review: retire(g) }))}>I know this one</button><button type="button" className="thought-primary" onClick={() => update(pick.articleId, pick.id, g => ({ ...g, review: keepInRotation(g) }))}>Revisit later</button></div>
      </>}
      <Link className="thought-book-link" href={`/read/${pick.articleId}`}>Read the book <ArrowUpRight size={14} /></Link>
    </article>
  </Desk>;
  return <Desk label={chapter ? "A chapter to recall" : recap ? "A part to recall" : "A thought to revisit"}>
    <article className="thought-review">
      <p className="thought-book">{title}</p>
      <h2>{chapter ? "What was the main idea of this chapter?" : recap ? "What happened in this part of the book?" : "Does this idea still hold up?"}</h2>
      <p className="thought-review-claim">{pick.reflection?.claim || pick.anchor?.quote || "Recall the idea you discussed."}</p>
      {!open ? <><p className="thought-lead">{recap ? "Say it in your own words, then compare with your recap." : "Recall your conclusion. Can you find a new example?"}</p><button type="button" className="thought-primary" onClick={() => setRevealed(pick.id)}>{recap ? "Reveal my recap" : "Reveal my takeaway"}</button></> : <>
        <div className="thought-review-answer"><span>{recap ? "Your recap" : "Your earlier conclusion"}</span><p>{pick.reflection?.takeaway}</p>{pick.reflection?.openQuestion && <><span>Still unresolved</span><p>{pick.reflection.openQuestion}</p></>}</div>
        <div className="thought-actions"><button type="button" className="thought-back" onClick={() => update(pick.articleId, pick.id, g => ({ ...g, review: retire(g) }))}>{recap ? "I know this one" : "Done with this thought"}</button><button type="button" className="thought-primary" onClick={() => update(pick.articleId, pick.id, g => ({ ...g, review: keepInRotation(g) }))}>Revisit later</button></div>
      </>}
      <Link className="thought-book-link" href={`/read/${pick.articleId}`}>Read the book <ArrowUpRight size={14} /></Link>
    </article>
  </Desk>;
}

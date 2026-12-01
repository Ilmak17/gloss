import assert from "node:assert/strict";
import { test } from "node:test";
import { cardGist, cardMessage, followUpMessage, parseCard, termAnchors } from "../lib/codex-card";
import { indexArticle } from "../lib/doc";
import type { Article } from "../lib/article";

const article: Article = {
  id: "spark", title: "The Beginning of Infinity", author: "David Deutsch", origin: "file", format: "epub",
  chapters: [{ title: "The Reach of Explanations", block: "a" }, { title: "The Spark", block: "c" }],
  blocks: [
    { id: "a", type: "p", runs: [{ text: "An earlier chapter." }] },
    { id: "b", type: "p", runs: [{ text: "Its last words." }] },
    { id: "c", type: "h2", runs: [{ text: "The Spark" }] },
    { id: "d", type: "p", runs: [{ text: "Most places are dark." }] },
    { id: "e", type: "p", runs: [{ text: "What is a typical place in the universe like? Don’t be parochial: parochialism misleads." }] },
    { id: "f", type: "p", runs: [{ text: "Cold, and empty." }] },
  ],
};
const ix = indexArticle(article);
const all = ix.texts.get("e")!;
const passage = { start: { b: "e", o: 0 }, end: { b: "e", o: all.length }, quote: all };

test("a card reads as the gist, why it is here, and the words to know", () => {
  assert.deepEqual(parseCard("He asks you to picture an average spot.\n\nIt sets up how strange Earth is.\n\n- parochial: seeing only your own small corner\n- reach: how far an explanation applies"), {
    paragraphs: ["He asks you to picture an average spot.", "It sets up how strange Earth is."],
    terms: [{ text: "parochial", note: "seeing only your own small corner" }, { text: "reach", note: "how far an explanation applies" }],
  });
});

test("a card still being written keeps what is complete and shows no half-written term", () => {
  assert.deepEqual(parseCard("He asks you to pic"), { paragraphs: ["He asks you to pic"], terms: [] });
  assert.deepEqual(parseCard("He asks.\n\n- paro"), { paragraphs: ["He asks."], terms: [] });
  assert.deepEqual(parseCard("He asks.\n\n-"), { paragraphs: ["He asks."], terms: [] });
  assert.deepEqual(parseCard(""), { paragraphs: [], terms: [] });
});

test("stray formatting does not reach the page", () => {
  assert.deepEqual(parseCard("**He asks** you to `picture` it.\nSame paragraph.\n\n* **\"parochial\"** — narrow: local\n- “reach”: how far"), {
    paragraphs: ["He asks you to picture it. Same paragraph."],
    terms: [{ text: "parochial", note: "narrow: local" }, { text: "reach", note: "how far" }],
  });
});

test("the fences of a block in Codex's app are left out", () => {
  assert.deepEqual(parseCard(':::writing{variant="standard" id="48261"}\nHe asks you to look.\n:::').paragraphs, ["He asks you to look."]);
});

test("a hyphen or colon inside a term's note or a sentence is left alone", () => {
  assert.deepEqual(parseCard("It is this: a well-known idea.\n\n- self-similar: alike at every scale"), {
    paragraphs: ["It is this: a well-known idea."],
    terms: [{ text: "self-similar", note: "alike at every scale" }],
  });
});

test("the message to Codex quotes the passage, names the chapter and stays inside it", () => {
  const text = cardMessage(ix, passage);
  assert.match(text, /“What is a typical place in the universe like\?/);
  assert.match(text, /Book: The Beginning of Infinity, by David Deutsch\nChapter: The Spark/);
  assert.match(text, /Most places are dark\./);
  assert.match(text, /Cold, and empty\./);
  assert.doesNotMatch(text, /An earlier chapter/);
});

test("a question goes first, with the passage it is about", () => {
  const text = cardMessage(ix, passage, "Why parochial?");
  assert.match(text, /^Why parochial\?/);
  assert.match(text, /“What is a typical place/);
});

test("a follow-up names its passage, since the chat may have moved on", () => {
  const text = followUpMessage(ix, { ...passage, quote: "x".repeat(2000) }, "And Earth?");
  assert.match(text, /^And Earth\?/);
  assert.match(text, /Book: The Beginning of Infinity/);
  assert.ok(text.length < 1200);
});

test("a long selection is sent whole up to a limit, never unbounded", () => {
  const huge: Article = { ...article, blocks: [{ id: "a", type: "p", runs: [{ text: "word ".repeat(20000) }] }], chapters: [] };
  const hx = indexArticle(huge);
  const text = cardMessage(hx, { start: { b: "a", o: 0 }, end: { b: "a", o: 100000 }, quote: hx.texts.get("a")! });
  assert.ok(text.length < 14000);
});

test("a term is found in the passage whatever its case or quote marks, as a whole word", () => {
  assert.deepEqual(termAnchors(ix, passage, ["Parochial", "don't", "absent"]), [
    { term: 0, anchor: { start: { b: "e", o: all.indexOf("parochial") }, end: { b: "e", o: all.indexOf("parochial") + 9 }, quote: "parochial" } },
    { term: 1, anchor: { start: { b: "e", o: all.indexOf("Don’t") }, end: { b: "e", o: all.indexOf("Don’t") + 5 }, quote: "Don’t" } },
  ]);
});

test("a term outside the selected words is not marked", () => {
  const part = { start: { b: "e", o: 0 }, end: { b: "e", o: 10 }, quote: all.slice(0, 10) };
  assert.deepEqual(termAnchors(ix, part, ["parochial"]), []);
});

test("a closed card is one line: its question, else what the passage says", () => {
  const card = (g: object) => ({ id: "g", articleId: "spark", codex: {}, action: "explain" as const, createdAt: 0, turns: [{ role: "assistant" as const, content: "He asks you to look.\n\nWhy: later.\n\n- scum: film" }], ...g });
  assert.equal(cardGist(card({})), "He asks you to look.");
  assert.equal(cardGist(card({ question: "Why scum?" })), "Why scum?");
  assert.equal(cardGist(card({ turns: [{ role: "assistant", content: "", streaming: true }] })), "Codex is reading");
  assert.equal(cardGist(card({ turns: [{ role: "assistant", content: "", error: "No." }] })), "Codex could not answer");
});

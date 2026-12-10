import { createHash } from 'node:crypto';
import { digest } from './domain.ts';
import type { Candidate, Knowledge } from './domain.ts';
import { evidenceFor, parseGrounded, GROUNDED_SYSTEM } from './grounding.ts';
import type { Evidence } from './grounding.ts';

/**
 * Synthetic fine-tuning data for a knowledge-only bot. Every example teaches the answer
 * contract of `groundedAnswer`: answer only from the supplied references, quote exactly,
 * or abstain. Questions come from fixed templates, so the data teaches behaviour and format,
 * not natural phrasing. Every line is labelled synthetic.
 */
export const GENERATOR = 'template-v1';
export type Message = { role: 'system' | 'user' | 'assistant'; content: string };
export type Example = { messages: Message[]; meta: { synthetic: true; generator: string; kind: 'answer' | 'refusal'; record: string; split: Split } };
export type Split = 'train' | 'test';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle<T>(items: T[], rnd: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}
export function recordId(c: Candidate): string { const h = digest(c); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; }
export function splitOf(c: Candidate): Split { return parseInt(digest(c).slice(0, 8), 16) % 5 === 0 ? 'test' : 'train'; }
export function sentences(text: string): string[] { return text.split(/(?<=[.!?])\s+/u).map(s => s.trim()).filter(s => s.length >= 8 && s.length <= 600); }
const lowerArticle = (s: string) => s.replace(/^(A|An|The)\b/, m => m.toLowerCase());
function topicName(topic: string): string { const i = topic.indexOf(': '); return (i >= 0 ? topic.slice(i + 2) : topic).trim(); }
export function topicQuestion(c: Candidate): string { return `What does the knowledge say about ${topicName(c.topic)}?`; }
/** "X is Y." becomes "What is X?"; otherwise null. */
export function definitionQuestion(sentence: string): string | null {
  const m = /^(.{3,80}?) (is|are) (.{5,})$/u.exec(sentence.replace(/[.!?]+$/u, ''));
  return m ? `What ${m[2]} ${lowerArticle(m[1]!)}?` : null;
}

function toKnowledge(c: Candidate): Knowledge { return { ...c, id: recordId(c), scope: 'training', status: 'approved' }; }
function build(question: string, refs: Evidence[], assistant: object, kind: Example['meta']['kind'], record: string, split: Split): Example {
  return { messages: [{ role: 'system', content: GROUNDED_SYSTEM }, { role: 'user', content: JSON.stringify({ question, references: refs }) }, { role: 'assistant', content: JSON.stringify(assistant) }], meta: { synthetic: true, generator: GENERATOR, kind, record: record, split } };
}
/** Re-checks an example with the bot's own parser: exact quotes, claim and citation limits. */
export function validate(ex: Example): void {
  const [sys, user, asst] = ex.messages;
  if (sys?.content !== GROUNDED_SYSTEM || user?.role !== 'user' || asst?.role !== 'assistant') throw new Error('Invalid message layout');
  const refs = (JSON.parse(user.content) as { references: Evidence[] }).references;
  const parsed = parseGrounded(asst.content, refs);
  if (ex.meta.kind === 'refusal' && parsed.status !== 'insufficient_evidence') throw new Error('Refusal example must abstain');
  if (ex.meta.kind === 'answer' && parsed.status !== 'answered') throw new Error('Answer example must answer');
}

export function generate(input: Candidate[], seed = 1): { train: Example[]; test: Example[]; counts: Record<string, number> } {
  const rnd = mulberry32(seed);
  const unique = [...new Map(input.map(c => [digest(c), c])).values()];
  const out: Example[] = [];
  for (const split of ['train', 'test'] as Split[]) {
    const pool = unique.filter(c => splitOf(c) === split);
    for (const c of pool) {
      const others = pool.filter(o => o !== c);
      const k = toKnowledge(c);
      const questions: { q: string; claims: string[] }[] = [{ q: topicQuestion(c), claims: sentences(c.content).slice(0, 2) }];
      for (const s of sentences(c.content)) { const q = definitionQuestion(s); if (q) questions.push({ q, claims: [s] }); }
      for (const { q, claims } of questions) {
        if (!claims.length) continue;
        const distractors = shuffle(others, rnd).slice(0, Math.min(2, others.length)).map(toKnowledge);
        const refs = evidenceFor(q, shuffle([k, ...distractors], rnd));
        const claimsOut = claims.map(text => ({ text, citations: [{ id: k.id, quote: text }] }));
        const ex = build(q, refs, { status: 'answered', claims: claimsOut }, 'answer', k.id, split);
        try { validate(ex); out.push(ex); } catch { /* the quote is not inside the selected passage; skip */ }
      }
      // refusal: ask about this record's topic while only unrelated records are supplied
      const unrelated = others.filter(o => topicName(o.topic).toLowerCase() !== topicName(c.topic).toLowerCase());
      if (unrelated.length) {
        const refs = evidenceFor(topicQuestion(c), shuffle(unrelated, rnd).slice(0, 2).map(toKnowledge));
        const ex = build(topicQuestion(c), refs, { status: 'insufficient_evidence', claims: [] }, 'refusal', k.id, split);
        validate(ex); out.push(ex);
      }
    }
  }
  const seen = new Set<string>();
  const unique2 = out.filter(e => { const h = createHash('sha256').update(JSON.stringify(e.messages)).digest('hex'); if (seen.has(h)) return false; seen.add(h); return true; });
  const train = unique2.filter(e => e.meta.split === 'train'), test = unique2.filter(e => e.meta.split === 'test');
  const n = (xs: Example[], kind: string) => xs.filter(e => e.meta.kind === kind).length;
  return { train, test, counts: { records: unique.length, trainAnswer: n(train, 'answer'), trainRefusal: n(train, 'refusal'), testAnswer: n(test, 'answer'), testRefusal: n(test, 'refusal') } };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, validate, sentences, definitionQuestion, splitOf, recordId } from '../src/datagen.ts';
import { parseJsonl } from '../src/domain.ts';
import { readFileSync } from 'node:fs';
const rec = (topic: string, content: string) => ({ topic, content, source: 'fixture', license: 'internal' });
const many = Array.from({ length: 12 }, (_, i) => rec(`Topic ${i}`, `Item${i} is a thing used for purpose number ${i}. It has a second property ${i}.`));
test('definition and sentence helpers', () => {
  assert.equal(definitionQuestion('An idempotent operation is one that repeats safely.'), 'What is an idempotent operation?');
  assert.equal(definitionQuestion('Forecast demand using sales.'), null);
  assert.deepEqual(sentences('Short. This sentence is long enough. Another long enough sentence.'), ['This sentence is long enough.', 'Another long enough sentence.']);
});
test('every generated example validates and is labelled synthetic', () => {
  const { train, test: held, counts } = generate(many, 7);
  assert.ok(train.length > 0 && counts.trainRefusal > 0 && counts.trainAnswer > 0);
  for (const e of [...train, ...held]) { validate(e); assert.equal(e.meta.synthetic, true); }
});
test('generation is deterministic for one seed and differs for another', () => {
  const a = JSON.stringify(generate(many, 3)), b = JSON.stringify(generate(many, 3)), c = JSON.stringify(generate(many, 4));
  assert.equal(a, b); assert.notEqual(a, c);
});
test('no record leaks between train and test, and references stay inside the split', () => {
  const { train, test: held } = generate(many, 1);
  const trainIds = new Set(many.filter(r => splitOf(r) === 'train').map(recordId)), testIds = new Set(many.filter(r => splitOf(r) === 'test').map(recordId));
  assert.ok(testIds.size > 0);
  for (const e of train) for (const r of JSON.parse(e.messages[1]!.content).references) assert.ok(trainIds.has(r.id));
  for (const e of held) for (const r of JSON.parse(e.messages[1]!.content).references) assert.ok(testIds.has(r.id));
});
test('refusal examples never contain the asked-about record', () => {
  const { train, test: held } = generate(many, 1);
  for (const e of [...train, ...held].filter(x => x.meta.kind === 'refusal')) for (const r of JSON.parse(e.messages[1]!.content).references) assert.notEqual(r.id, e.meta.record);
});
test('a tampered quote is rejected by validation', () => {
  const ex = generate(many, 1).train.find(e => e.meta.kind === 'answer')!;
  const bad = { ...ex, messages: [ex.messages[0]!, ex.messages[1]!, { role: 'assistant' as const, content: ex.messages[2]!.content.replace(/"quote":"/, '"quote":"zzzzzzzz ') }] };
  assert.throws(() => validate(bad));
});
test('works on the shipped example file', () => {
  const { counts } = generate(parseJsonl(readFileSync(new URL('../example_knowledge.jsonl', import.meta.url), 'utf8')), 1);
  assert.equal(counts.records, 3);
});

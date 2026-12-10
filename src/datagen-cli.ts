import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseJsonl } from './domain.ts';
import { generate, GENERATOR } from './datagen.ts';
const [input, outDir, seedArg] = process.argv.slice(2);
if (!input || !outDir) { console.error('Usage: npm run datagen -- <knowledge.jsonl> <output-dir> [seed]'); process.exit(2); }
const seed = seedArg === undefined ? 1 : Number(seedArg);
if (!Number.isInteger(seed) || seed < 0) { console.error('Seed must be a non-negative integer'); process.exit(2); }
const raw = readFileSync(input, 'utf8');
const { train, test, counts } = generate(parseJsonl(raw), seed);
mkdirSync(outDir, { recursive: true });
const lines = (xs: unknown[]) => xs.map(x => JSON.stringify(x)).join('\n') + (xs.length ? '\n' : '');
writeFileSync(join(outDir, 'sft.train.jsonl'), lines(train));
writeFileSync(join(outDir, 'sft.test.jsonl'), lines(test));
const manifest = { generator: GENERATOR, synthetic: true, seed, inputSha256: createHash('sha256').update(raw).digest('hex'), counts };
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));

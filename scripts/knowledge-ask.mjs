#!/usr/bin/env node
// Development tool (FI-0089): ask The Knowledge one question from general knowledge.
//   pnpm run knowledge:ask "How do I compare two discounts?"
// Finds verified general-knowledge sections, sends them with the question to the hosted model
// through the gateway, and prints the answer with its sources. Local and test only; it reads with
// the runtime role and writes nothing. The model key comes from the environment's network proxy.
import { readFileSync } from 'node:fs';
import { isLoopbackHost } from '@saas/config';
import { ModelGateway, hostedProviders, parseRegistry } from '@saas/intel-gateway';
import {
  generalKnowledgeMessages,
  INSUFFICIENT_DATA,
  retrieveGeneralKnowledge,
  citationOf,
} from '@saas/intel-workforce';
import pg from 'pg';

function fail(message) {
  console.error(`knowledge:ask: ${message}`);
  process.exit(1);
}

const question = process.argv.slice(2).join(' ').trim();
if (!question || question.length > 1000) fail('usage: pnpm run knowledge:ask "<question, up to 1000 characters>"');
if (!['local', 'test'].includes(process.env.APP_ENV ?? '')) fail('APP_ENV must be local or test.');
const url = process.env.DATABASE_URL;
if (!url) fail('DATABASE_URL is not set.');
if (!isLoopbackHost(new URL(url).hostname)) fail('DATABASE_URL must point to a loopback host.');

const registry = parseRegistry(JSON.parse(readFileSync(new URL('../models/registry.json', import.meta.url), 'utf8')));
const model = registry.models.find((m) => m.hosted && m.status !== 'blocked');
if (!model) fail('no hosted model in models/registry.json');

const client = new pg.Client({ connectionString: url, application_name: 'knowledge-ask' });
await client.connect();
let entries;
try {
  entries = await retrieveGeneralKnowledge(client, question, 3);
} finally {
  await client.end();
}

const gateway = new ModelGateway({ providers: hostedProviders(registry) });
const result = await gateway.complete([model], {
  messages: generalKnowledgeMessages(question, entries),
  maxOutputTokens: 600,
  remainingTokens: 8000,
  timeoutMs: 60_000,
});
if (!result.ok) {
  fail(`model call failed: ${result.reason} (${result.attempts.map((a) => `${a.modelId}: ${a.outcome}`).join(', ')})`);
}
const answer = result.response.content.trim();
console.log(answer === INSUFFICIENT_DATA ? 'The Knowledge does not know this yet.' : answer);
console.log(
  `\nSources searched: ${entries.length ? entries.map((e) => `${citationOf(e)} (${e.topic})`).join('; ') : 'none found'}`,
);
console.log(`Model: ${result.model.id}`);

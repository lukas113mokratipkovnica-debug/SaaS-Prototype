// Deterministic unit tests of the gateway, registry and router. The StubProvider is a TEST DOUBLE:
// nothing here is inference evidence (real-model runs are in evals/, reported separately).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModelGateway } from './gateway.js';
import { hostedProviders } from './hosted.js';
import { OpenAICompatibleProvider, ProviderError, StubProvider } from './providers.js';
import type { ModelEntry, ModelRegistry } from './registry.js';
import { DEFAULT_LANGUAGE, LANGUAGES, parseRegistry, scopeAllows } from './registry.js';
import { route } from './router.js';

const repoRegistry = parseRegistry(
  JSON.parse(readFileSync(new URL('../../../models/registry.json', import.meta.url), 'utf8')),
);

function model(id: string, overrides: Partial<ModelEntry> = {}): ModelEntry {
  return {
    id,
    provider: 'llama_cpp',
    upstream: null,
    license: { spdx: 'Apache-2.0', verifiedFrom: 'https://example.test/m', verifiedOn: '2026-12-09' },
    parametersB: 4,
    tiers: [2],
    languages: ['en'],
    toolCalling: true,
    contextTokens: 8192,
    maxOutputTokens: 512,
    processingScope: 'local',
    routeClasses: ['chat-small'],
    costMicroEurPer1kTokens: 0,
    status: 'approved',
    statusReason: 'test',
    eval: { report: null, passed: null, evaluatedOn: null },
    ...overrides,
  };
}

const base = {
  routeClass: 'chat-small',
  tier: 2,
  language: 'en' as const,
  needsToolCalling: true,
  allowedScope: 'local' as const,
  estimatedTokens: 1000,
  allowCandidates: false,
};

describe('model registry', () => {
  it('parses the repository registry and pins every non-blocked model to a revision and digest', () => {
    expect(repoRegistry.models.length).toBeGreaterThan(0);
    for (const m of repoRegistry.models) {
      if (m.status !== 'blocked' && !m.hosted) {
        expect(m.upstream?.revision).toMatch(/^[0-9a-f]{40}$/);
        expect(m.upstream?.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('rejects duplicates, unknown fields and unpinned non-blocked models', () => {
    const entry = { ...model('model-a'), upstream: null, status: 'candidate' };
    expect(() => parseRegistry({ schemaVersion: 1, models: [entry] })).toThrow(/pinned artifact/);
    const blocked = { ...model('model-a'), status: 'blocked' };
    expect(() => parseRegistry({ schemaVersion: 1, models: [blocked, blocked] })).toThrow(/duplicate/);
    expect(() => parseRegistry({ schemaVersion: 1, models: [{ ...blocked, trust_remote_code: true }] })).toThrow();
  });

  it('accepts only plain artifact file names: no path separators, no "..", no leading dot (review F-13)', () => {
    const pinned = repoRegistry.models.find((m) => m.upstream !== null);
    if (!pinned?.upstream) throw new Error('the repository registry has no pinned model');
    const withArtifact = (artifact: string) => ({
      schemaVersion: 1,
      models: [{ ...pinned, upstream: { ...pinned.upstream, artifact } }],
    });
    expect(parseRegistry(withArtifact('Model-0.8B-Q4_K_M.gguf')).models[0]?.upstream?.artifact).toBe(
      'Model-0.8B-Q4_K_M.gguf',
    );
    for (const bad of [
      '../../.ssh/authorized_keys',
      'dir/model.gguf',
      'dir\\model.gguf',
      '/etc/passwd',
      '..',
      'a..b.gguf',
      '.hidden.gguf',
      'model.gguf\n',
      'model name.gguf',
      `${'a'.repeat(201)}.gguf`,
    ]) {
      expect(() => parseRegistry(withArtifact(bad)), bad).toThrow();
    }
  });

  it('orders processing scopes from strict to loose', () => {
    expect(scopeAllows('local', 'local')).toBe(true);
    expect(scopeAllows('local', 'eu_hosted')).toBe(false);
    expect(scopeAllows('eu_hosted', 'local')).toBe(true);
    expect(scopeAllows('eu_hosted', 'external')).toBe(false);
  });
});

describe('router', () => {
  const registry: ModelRegistry = {
    schemaVersion: 1,
    models: [
      model('big', { parametersB: 9 }),
      model('small', { parametersB: 4 }),
      model('cand', { parametersB: 1, status: 'candidate' }),
      model('hosted', { parametersB: 2, processingScope: 'external' }),
      model('blocked', { parametersB: 0.5, status: 'blocked' }),
      model('no-english', { parametersB: 3, languages: [] }),
    ],
  };

  it('is deterministic first', () => {
    expect(route(registry, { ...base, routeClass: 'deterministic' })).toEqual({ kind: 'deterministic' });
  });

  it('picks the smallest approved model that meets every constraint', () => {
    const d = route(registry, base);
    expect(d.kind).toBe('model');
    if (d.kind === 'model') {
      expect(d.primary.id).toBe('small');
      expect(d.fallbacks.map((m) => m.id)).toEqual(['big']);
    }
  });

  it('never routes to a model outside the allowed processing scope, blocked, or without the language', () => {
    const d = route(registry, { ...base, allowedScope: 'local' });
    const ids = d.kind === 'model' ? [d.primary, ...d.fallbacks].map((m) => m.id) : [];
    expect(ids).not.toContain('hosted');
    expect(ids).not.toContain('blocked');
    expect(ids).not.toContain('no-english');
  });

  it('uses candidates only when configuration allows them', () => {
    const d = route(registry, { ...base, allowCandidates: true });
    expect(d.kind === 'model' && d.primary.id).toBe('cand');
  });

  it('does not route above the profile tier and reports when nothing qualifies', () => {
    expect(route(registry, { ...base, tier: 5 })).toEqual({ kind: 'none', reason: 'no_eligible_model' });
    expect(route(registry, { ...base, estimatedTokens: 100_000 })).toEqual({
      kind: 'none',
      reason: 'no_eligible_model',
    });
  });

  it('routes Tier 5 research to nothing on this hardware (all candidates blocked)', () => {
    expect(route(repoRegistry, { ...base, routeClass: 'research', tier: 5, allowCandidates: true }).kind).toBe('none');
  });
});

describe('gateway', () => {
  const msgs = [{ role: 'user' as const, content: 'hello' }];
  const req = { messages: msgs, maxOutputTokens: 50, remainingTokens: 1000, timeoutMs: 200 };

  it('falls back to the next approved model when the first fails, and records every attempt', async () => {
    const failing = new StubProvider(() => 'x', { failWith: 'unavailable' });
    const ok = new StubProvider(() => '{"action":"reply","message":"ok"}');
    const gw = new ModelGateway({ providers: { a: failing, b: ok }, retriesPerModel: 1 });
    const result = await gw.complete([model('a'), model('b')], req);
    expect(result.ok).toBe(true);
    expect(result.attempts.map((a) => `${a.modelId}:${a.outcome}`)).toEqual(['a:error', 'a:error', 'b:ok']);
    expect(result.attempts.every((a) => a.stub)).toBe(true);
  });

  it('times out a slow model and does not retry it', async () => {
    const slow = new StubProvider(() => 'x', { latencyMs: 500 });
    const gw = new ModelGateway({ providers: { a: slow }, retriesPerModel: 2 });
    const result = await gw.complete([model('a')], { ...req, timeoutMs: 50 });
    expect(result).toMatchObject({ ok: false, reason: 'all_models_failed' });
    expect(result.attempts.map((a) => a.outcome)).toEqual(['timeout']);
  });

  it('refuses a call that does not fit the remaining token budget (fails safe, no call made)', async () => {
    const stub = new StubProvider(() => 'x');
    const gw = new ModelGateway({ providers: { a: stub } });
    const result = await gw.complete([model('a')], { ...req, remainingTokens: 10 });
    expect(result).toMatchObject({ ok: false, reason: 'budget_exhausted' });
    expect(stub.calls).toBe(0);
  });

  it('opens the circuit after repeated failures and skips the model until it half-opens', async () => {
    let t = 0;
    const failing = new StubProvider(() => 'x', { failWith: 'unavailable' });
    const gw = new ModelGateway({
      providers: { a: failing },
      retriesPerModel: 0,
      circuit: { failureThreshold: 2, openMs: 1000 },
      now: () => t,
    });
    await gw.complete([model('a')], req);
    await gw.complete([model('a')], req);
    expect(gw.circuitState('a')).toBe('open');
    const skipped = await gw.complete([model('a')], req);
    expect(skipped.attempts.map((a) => a.outcome)).toEqual(['circuit_open']);
    expect(failing.calls).toBe(2);
    t = 1000;
    expect(gw.circuitState('a')).toBe('closed');
  });

  it('charges an estimate for failed and timed-out attempts, labelled as not measured (review F-12)', async () => {
    const failing = new StubProvider(() => 'x', { failWith: 'unavailable' });
    const slow = new StubProvider(() => 'x', { latencyMs: 500 });
    const gw = new ModelGateway({ providers: { a: failing, b: slow }, retriesPerModel: 0 });
    const result = await gw.complete([model('a'), model('b')], { ...req, timeoutMs: 50 });
    expect(result.ok).toBe(false);
    const [error, timeout] = result.attempts;
    expect(error).toMatchObject({ outcome: 'error', measured: false });
    expect(error?.tokensIn).toBeGreaterThan(0);
    expect(timeout).toMatchObject({ outcome: 'timeout', measured: false, tokensOut: 50 });
    expect(timeout?.tokensIn).toBeGreaterThan(0);
  });

  it('counts charged attempts against the task budget before trying a fallback (review F-12)', async () => {
    const failing = new StubProvider(() => 'x', { failWith: 'unavailable' });
    const ok = new StubProvider(() => '{"action":"reply","message":"ok"}');
    const gw = new ModelGateway({ providers: { a: failing, b: ok }, retriesPerModel: 2 });
    // Each attempt is charged about 2 prompt tokens; 3 failed attempts leave too little for b.
    const result = await gw.complete([model('a'), model('b')], { ...req, maxOutputTokens: 10, remainingTokens: 15 });
    expect(result).toMatchObject({ ok: false, reason: 'budget_exhausted' });
    expect(ok.calls).toBe(0);
  });

  it('shares one deadline across fallback attempts (review F-12)', async () => {
    const slow = new StubProvider(() => 'x', { latencyMs: 500 });
    const fast = new StubProvider(() => '{"action":"reply","message":"ok"}', { latencyMs: 60 });
    const gw = new ModelGateway({ providers: { a: slow, b: fast }, retriesPerModel: 0 });
    const started = Date.now();
    const result = await gw.complete([model('a'), model('b')], { ...req, timeoutMs: 80 });
    // Model a used the whole 80 ms; b may not get a fresh 80 ms window.
    expect(result.ok).toBe(false);
    expect(fast.calls).toBe(0);
    expect(Date.now() - started).toBeLessThan(300);
  });

  it('reports cancellation without counting it as a model failure', async () => {
    const cancelled = new StubProvider(() => 'x', { failWith: 'cancelled' });
    const gw = new ModelGateway({ providers: { a: cancelled } });
    expect(await gw.complete([model('a')], req)).toMatchObject({ ok: false, reason: 'cancelled' });
  });
});

describe('OpenAI-compatible adapter', () => {
  it('only accepts allowlisted hosts and no credentials in the URL', () => {
    expect(
      () => new OpenAICompatibleProvider({ name: 'x', baseUrl: 'http://169.254.169.254/', servedModels: {} }),
    ).toThrow(/allowlist/);
    expect(
      () => new OpenAICompatibleProvider({ name: 'x', baseUrl: 'http://u:p@127.0.0.1:1/', servedModels: {} }),
    ).toThrow(/allowlist|credentials/);
    expect(
      () => new OpenAICompatibleProvider({ name: 'x', baseUrl: 'file:///etc/passwd', servedModels: {} }),
    ).toThrow();
  });

  it('maps engine usage to measured counts and labels missing counts as estimates', async () => {
    const calls: unknown[] = [];
    const fetchImpl = ((_url: URL, init: RequestInit) => {
      calls.push(JSON.parse(init.body as string));
      const usage = calls.length === 1 ? { prompt_tokens: 12, completion_tokens: 3 } : undefined;
      return Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { content: '{"a":1}' } }], usage }), { status: 200 }),
      );
    }) as unknown as typeof fetch;
    const p = new OpenAICompatibleProvider({
      name: 'llama',
      baseUrl: 'http://127.0.0.1:9/',
      servedModels: { m: 'served-m' },
      extraBody: { chat_template_kwargs: { enable_thinking: false } },
      fetchImpl,
    });
    const r1 = await p.chat({
      modelId: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      maxOutputTokens: 5,
      temperature: 0,
      timeoutMs: 1000,
      jsonSchema: { type: 'object' },
    });
    expect(r1.usage).toEqual({ tokensIn: 12, tokensOut: 3, measured: true });
    expect(calls[0]).toMatchObject({
      model: 'served-m',
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: 'json_schema' },
    });
    const r2 = await p.chat({
      modelId: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      maxOutputTokens: 5,
      temperature: 0,
      timeoutMs: 1000,
    });
    expect(r2.usage.measured).toBe(false);
    await expect(
      p.chat({ modelId: 'unknown', messages: [], maxOutputTokens: 1, temperature: 0, timeoutMs: 10 }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it('refuses a response body above the size cap, declared or streamed (review F-12)', async () => {
    const huge = JSON.stringify({ choices: [{ message: { content: 'x'.repeat(300_000) } }] });
    const request = {
      modelId: 'm',
      messages: [{ role: 'user' as const, content: 'hi' }],
      maxOutputTokens: 5,
      temperature: 0,
      timeoutMs: 1000,
    };
    // Streamed without a content-length header.
    const streamed = (() =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(huge));
              controller.close();
            },
          }),
          { status: 200 },
        ),
      )) as unknown as typeof fetch;
    const p1 = new OpenAICompatibleProvider({
      name: 'llama',
      baseUrl: 'http://127.0.0.1:9/',
      servedModels: { m: 'm' },
      fetchImpl: streamed,
    });
    await expect(p1.chat(request)).rejects.toMatchObject({ code: 'bad_response' });
    // Declared too large.
    const declared = (() =>
      Promise.resolve(
        new Response('{}', { status: 200, headers: { 'content-length': String(10_000_000) } }),
      )) as unknown as typeof fetch;
    const p2 = new OpenAICompatibleProvider({
      name: 'llama',
      baseUrl: 'http://127.0.0.1:9/',
      servedModels: { m: 'm' },
      fetchImpl: declared,
    });
    await expect(p2.chat(request)).rejects.toMatchObject({ code: 'bad_response' });
    // A small body under a configured cap still works.
    const small = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 }),
      )) as unknown as typeof fetch;
    const p3 = new OpenAICompatibleProvider({
      name: 'llama',
      baseUrl: 'http://127.0.0.1:9/',
      servedModels: { m: 'm' },
      fetchImpl: small,
      maxResponseBytes: 1024,
    });
    expect((await p3.chat(request)).content).toBe('ok');
  });
});

describe('hosted models (FI-0062)', () => {
  const hosted = repoRegistry.models.find((m) => m.hosted);

  it('the registry carries a hosted candidate that is external, unevaluated and has no artifact', () => {
    expect(hosted?.hosted?.service).toBe('deepinfra');
    expect(hosted?.processingScope).toBe('external');
    expect(hosted?.status).toBe('candidate');
    expect(hosted?.upstream).toBeNull();
  });

  it('rejects hosted entries that claim to be local, carry an artifact, or use a non-https endpoint', () => {
    if (!hosted) throw new Error('no hosted model');
    const local = repoRegistry.models.find((m) => m.upstream !== null);
    expect(() => parseRegistry({ schemaVersion: 1, models: [{ ...hosted, processingScope: 'local' }] })).toThrow(
      /hosted/,
    );
    expect(() => parseRegistry({ schemaVersion: 1, models: [{ ...hosted, upstream: local?.upstream }] })).toThrow(
      /hosted/,
    );
    expect(() =>
      parseRegistry({
        schemaVersion: 1,
        models: [{ ...hosted, hosted: { ...hosted.hosted, baseUrl: 'http://api.example.test/v1/' } }],
      }),
    ).toThrow();
  });

  it('calls the hosted chat path on its own host only, with the key from configuration', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const fetchImpl = ((url: URL, init: RequestInit) => {
      seen.push({ url: url.toString(), auth: new Headers(init.headers).get('authorization') });
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'ok' } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          {
            status: 200,
          },
        ),
      );
    }) as unknown as typeof fetch;
    const providers = hostedProviders(repoRegistry, { apiKeys: { deepinfra: 'test-key-0001' }, fetchImpl });
    const provider = hosted ? providers[hosted.id] : undefined;
    if (!hosted || !provider) throw new Error('no hosted provider');
    const r = await provider.chat({
      modelId: hosted.id,
      messages: [{ role: 'user', content: 'hi' }],
      maxOutputTokens: 5,
      temperature: 0,
      timeoutMs: 1000,
    });
    expect(r.content).toBe('ok');
    expect(r.stub).toBe(false);
    expect(seen).toEqual([
      { url: 'https://api.deepinfra.com/v1/openai/chat/completions', auth: 'Bearer test-key-0001' },
    ]);
    // Without a configured key no header is sent (an egress proxy may add the credential).
    const bare = hostedProviders(repoRegistry, { fetchImpl })[hosted.id];
    await bare?.chat({
      modelId: hosted.id,
      messages: [{ role: 'user', content: 'hi' }],
      maxOutputTokens: 5,
      temperature: 0,
      timeoutMs: 1000,
    });
    expect(seen[1]?.auth).toBeNull();
  });

  it('refuses keys over plain http, malformed keys and escaping paths', () => {
    const base = { name: 'x', servedModels: {}, allowedHosts: ['api.example.test', '127.0.0.1'] };
    expect(
      () => new OpenAICompatibleProvider({ ...base, baseUrl: 'http://127.0.0.1:9/', apiKey: 'abcdefgh1' }),
    ).toThrow(/https/);
    expect(
      () => new OpenAICompatibleProvider({ ...base, baseUrl: 'https://api.example.test/', apiKey: 'bad key\r\nx: y' }),
    ).toThrow(/format/);
    expect(
      () => new OpenAICompatibleProvider({ ...base, baseUrl: 'https://api.example.test/', chatPath: '../admin' }),
    ).toThrow(/path/);
    expect(
      () => new OpenAICompatibleProvider({ ...base, baseUrl: 'https://api.example.test/', chatPath: '//evil.test/x' }),
    ).toThrow(/path/);
  });
});

describe('languages', () => {
  it('are English only (Amendment V2.2, ADR-0019)', () => {
    expect(LANGUAGES).toEqual(['en']);
    expect(DEFAULT_LANGUAGE).toBe('en');
  });
});

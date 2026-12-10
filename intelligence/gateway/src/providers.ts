/**
 * Provider-neutral model adapters (spec §12). Every model call goes through `ModelProvider`.
 * Two implementations exist:
 *
 * - `OpenAICompatibleProvider`: HTTP adapter for the OpenAI-compatible chat API that llama.cpp's
 *   `llama-server`, vLLM, SGLang and Ollama expose. Base URLs come from server configuration and
 *   must match an allowlist (loopback by default); a model, a prompt or a tenant never supplies one.
 * - `StubProvider`: a deterministic TEST DOUBLE. It is labelled in code, in its provider name
 *   (`stub`) and in every response (`stub: true`). It is never inference evidence.
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  /** Registry model id; the provider maps it to its served model name. */
  modelId: string;
  messages: readonly ChatMessage[];
  /** JSON Schema the output must follow (constrained decoding where the engine supports it). */
  jsonSchema?: Record<string, unknown>;
  maxOutputTokens: number;
  temperature: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ChatUsage {
  tokensIn: number;
  tokensOut: number;
  /** true = counts reported by the engine; false = local estimate, labelled as such. */
  measured: boolean;
}

export interface ChatResponse {
  content: string;
  usage: ChatUsage;
  latencyMs: number;
  provider: string;
  stub: boolean;
}

export class ProviderError extends Error {
  readonly code: 'timeout' | 'unavailable' | 'bad_response' | 'cancelled';
  constructor(code: ProviderError['code'], message: string) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

export interface ModelProvider {
  readonly name: string;
  readonly stub: boolean;
  chat(request: ChatRequest): Promise<ChatResponse>;
  /** Cheap liveness probe; false when the engine cannot serve the model now. */
  health(modelId: string): Promise<boolean>;
}

/** Rough token estimate for budgeting before a call (about 4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface OpenAICompatibleOptions {
  name: string;
  baseUrl: string;
  /** Registry model id -> model name served by the engine. */
  servedModels: Readonly<Record<string, string>>;
  /** Hosts this adapter may contact. Defaults to loopback only. */
  allowedHosts?: readonly string[];
  /** Engine-specific request fields from server configuration (e.g. disabling a thinking mode). */
  extraBody?: Readonly<Record<string, unknown>>;
  /** Largest response body read from the engine, in bytes (default 256 KiB). */
  maxResponseBytes?: number;
  /** Chat path relative to `baseUrl` (default `v1/chat/completions`; hosted APIs often omit `v1/`). */
  chatPath?: string;
  /** Liveness path relative to `baseUrl` (default `health`; hosted APIs: `models`). */
  healthPath?: string;
  /**
   * Bearer key for a hosted API, from server configuration only. Omitted where an egress proxy adds
   * the credential, so the key never reaches this process.
   */
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

const RELATIVE_PATH = /^[a-z0-9][a-z0-9/_-]{0,80}$/;

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

/** Default response cap: far above any bounded completion, far below a memory problem. */
export const DEFAULT_MAX_RESPONSE_BYTES = 256 * 1024;

/**
 * Read a response body up to `maxBytes` (review F-12). A declared or streamed body above the cap
 * is refused without buffering the rest, so a misbehaving engine cannot exhaust server memory.
 */
async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderError('bad_response', `model response exceeds ${maxBytes} bytes`);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    // The DOM stream types are not in this package's lib, so the read result is typed here.
    const chunk = (await reader.read()) as { done: boolean; value?: Uint8Array };
    if (chunk.done || !chunk.value) break;
    const value = chunk.value;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ProviderError('bad_response', `model response exceeds ${maxBytes} bytes`);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly name: string;
  readonly stub = false;
  private readonly base: URL;
  private readonly served: Readonly<Record<string, string>>;
  private readonly fetchImpl: typeof fetch;
  private readonly extraBody: Readonly<Record<string, unknown>>;
  private readonly maxResponseBytes: number;
  private readonly chatPath: string;
  private readonly healthPath: string;
  private readonly authHeader: Readonly<Record<string, string>>;

  constructor(options: OpenAICompatibleOptions) {
    const base = new URL(options.baseUrl);
    const allowed = options.allowedHosts ?? LOOPBACK;
    if (!['http:', 'https:'].includes(base.protocol) || !allowed.includes(base.hostname)) {
      throw new Error(`model endpoint host ${base.hostname} is not on the allowlist`);
    }
    if (base.username || base.password) throw new Error('credentials in model endpoint URLs are not allowed');
    this.name = options.name;
    this.base = base;
    this.served = options.servedModels;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.extraBody = options.extraBody ?? {};
    const cap = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    if (!Number.isInteger(cap) || cap < 1024 || cap > 16 * 1024 * 1024) {
      throw new Error('maxResponseBytes must be an integer between 1 KiB and 16 MiB');
    }
    this.maxResponseBytes = cap;
    this.chatPath = options.chatPath ?? 'v1/chat/completions';
    this.healthPath = options.healthPath ?? 'health';
    for (const path of [this.chatPath, this.healthPath]) {
      if (!RELATIVE_PATH.test(path) || path.includes('..')) throw new Error(`invalid model endpoint path: ${path}`);
    }
    if (options.apiKey !== undefined) {
      if (base.protocol !== 'https:') throw new Error('an API key is sent only over https');
      if (!/^[\x21-\x7e]{8,512}$/.test(options.apiKey)) throw new Error('API key has an invalid format');
    }
    this.authHeader = options.apiKey === undefined ? {} : { authorization: `Bearer ${options.apiKey}` };
  }

  private servedName(modelId: string): string {
    const served = this.served[modelId];
    if (served === undefined) throw new ProviderError('unavailable', `provider ${this.name} does not serve ${modelId}`);
    return served;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const model = this.servedName(request.modelId);
    const timeout = AbortSignal.timeout(request.timeoutMs);
    const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;
    const body: Record<string, unknown> = {
      ...this.extraBody,
      model,
      messages: request.messages,
      max_tokens: request.maxOutputTokens,
      temperature: request.temperature,
      stream: false,
    };
    if (request.jsonSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: 'intent', strict: true, schema: request.jsonSchema },
      };
    }
    const started = performance.now();
    let response: Response;
    try {
      response = await this.fetchImpl(new URL(this.chatPath, this.base), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.authHeader },
        body: JSON.stringify(body),
        signal,
        redirect: 'error',
      });
    } catch (error) {
      if (request.signal?.aborted) throw new ProviderError('cancelled', 'model call cancelled');
      if (timeout.aborted) throw new ProviderError('timeout', `model call exceeded ${request.timeoutMs} ms`);
      throw new ProviderError('unavailable', `model endpoint unreachable: ${(error as Error).name}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError('unavailable', `model endpoint answered HTTP ${response.status}`);
    }
    let raw: string;
    try {
      raw = await readCapped(response, this.maxResponseBytes);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (request.signal?.aborted) throw new ProviderError('cancelled', 'model call cancelled');
      if (timeout.aborted) throw new ProviderError('timeout', `model call exceeded ${request.timeoutMs} ms`);
      throw new ProviderError('bad_response', 'model response could not be read');
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new ProviderError('bad_response', 'model endpoint returned invalid JSON');
    }
    const latencyMs = Math.round(performance.now() - started);
    const parsed = json as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    };
    const content = parsed.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new ProviderError('bad_response', 'model response has no message content');
    const pin = parsed.usage?.prompt_tokens;
    const pout = parsed.usage?.completion_tokens;
    const measured = Number.isInteger(pin) && Number.isInteger(pout);
    return {
      content,
      latencyMs,
      provider: this.name,
      stub: false,
      usage: measured
        ? { tokensIn: pin as number, tokensOut: pout as number, measured: true }
        : {
            tokensIn: estimateTokens(request.messages.map((m) => m.content).join('\n')),
            tokensOut: estimateTokens(content),
            measured: false,
          },
    };
  }

  async health(modelId: string): Promise<boolean> {
    try {
      this.servedName(modelId);
      const response = await this.fetchImpl(new URL(this.healthPath, this.base), {
        headers: { ...this.authHeader },
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}

/**
 * TEST DOUBLE — not a model. Answers from a script keyed by the last user message, or with a
 * scripted function. Used by deterministic tests only; its results are never reported as
 * inference results.
 */
export class StubProvider implements ModelProvider {
  readonly name = 'stub';
  readonly stub = true;
  calls = 0;
  constructor(
    private readonly script: (request: ChatRequest) => string | Promise<string>,
    private readonly behaviour: { latencyMs?: number; healthy?: boolean; failWith?: ProviderError['code'] } = {},
  ) {}

  async chat(request: ChatRequest): Promise<ChatResponse> {
    this.calls++;
    if (this.behaviour.failWith) throw new ProviderError(this.behaviour.failWith, 'stub configured to fail');
    const delay = this.behaviour.latencyMs ?? 0;
    if (delay > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(delay, request.timeoutMs)));
      if (delay >= request.timeoutMs) {
        throw new ProviderError('timeout', `model call exceeded ${request.timeoutMs} ms`);
      }
    }
    const content = await this.script(request);
    return {
      content,
      latencyMs: delay,
      provider: this.name,
      stub: true,
      usage: {
        tokensIn: estimateTokens(request.messages.map((m) => m.content).join('\n')),
        tokensOut: estimateTokens(content),
        measured: false,
      },
    };
  }

  health(): Promise<boolean> {
    return Promise.resolve(this.behaviour.healthy ?? true);
  }
}

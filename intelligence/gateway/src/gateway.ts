import type { ChatMessage, ChatResponse, ModelProvider } from './providers.js';
import { ProviderError, estimateTokens } from './providers.js';
import type { ModelEntry } from './registry.js';

/**
 * The only path to a model (spec §12). It bounds every call (timeout, output tokens, retries,
 * token budget), keeps a circuit breaker per model, and moves to a fallback only when the router
 * already approved that fallback under the same data constraints. It knows nothing about tenants,
 * tools or permissions: authority lives in the Policy Guard, never here.
 */
export interface CircuitOptions {
  failureThreshold: number;
  openMs: number;
}

class Circuit {
  private failures = 0;
  private openedAt: number | null = null;
  constructor(
    private readonly options: CircuitOptions,
    private readonly now: () => number,
  ) {}
  allow(): boolean {
    if (this.openedAt === null) return true;
    if (this.now() - this.openedAt >= this.options.openMs) return true; // half-open: one probe
    return false;
  }
  success(): void {
    this.failures = 0;
    this.openedAt = null;
  }
  failure(): void {
    this.failures++;
    if (this.failures >= this.options.failureThreshold) this.openedAt = this.now();
  }
  get state(): 'closed' | 'open' {
    return this.allow() ? 'closed' : 'open';
  }
}

export interface CompletionRequest {
  messages: readonly ChatMessage[];
  jsonSchema?: Record<string, unknown>;
  maxOutputTokens: number;
  /** Tokens still available to this task. The call is refused if the estimate exceeds it. */
  remainingTokens: number;
  /** Wall-clock bound for the whole call, shared by every attempt and fallback. */
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface Attempt {
  modelId: string;
  provider: string;
  outcome: 'ok' | 'timeout' | 'error' | 'circuit_open';
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  measured: boolean;
  stub: boolean;
}

export type CompletionResult =
  | { ok: true; model: ModelEntry; response: ChatResponse; attempts: Attempt[] }
  | {
      ok: false;
      reason: 'budget_exhausted' | 'all_models_failed' | 'deadline_exceeded' | 'cancelled';
      attempts: Attempt[];
    };

export interface GatewayOptions {
  /** Provider by registry `provider` value or by model id (model id wins). */
  providers: Readonly<Record<string, ModelProvider>>;
  retriesPerModel?: number;
  circuit?: CircuitOptions;
  now?: () => number;
}

export class ModelGateway {
  private readonly circuits = new Map<string, Circuit>();
  private readonly retries: number;
  private readonly circuitOptions: CircuitOptions;
  private readonly now: () => number;

  constructor(private readonly options: GatewayOptions) {
    this.retries = Math.min(Math.max(options.retriesPerModel ?? 1, 0), 3);
    this.circuitOptions = options.circuit ?? { failureThreshold: 3, openMs: 30_000 };
    this.now = options.now ?? Date.now;
  }

  providerFor(model: ModelEntry): ModelProvider | undefined {
    return this.options.providers[model.id] ?? this.options.providers[model.provider];
  }

  private circuit(modelId: string): Circuit {
    let circuit = this.circuits.get(modelId);
    if (!circuit) {
      circuit = new Circuit(this.circuitOptions, this.now);
      this.circuits.set(modelId, circuit);
    }
    return circuit;
  }

  circuitState(modelId: string): 'closed' | 'open' {
    return this.circuit(modelId).state;
  }

  async complete(models: readonly ModelEntry[], request: CompletionRequest): Promise<CompletionResult> {
    const attempts: Attempt[] = [];
    const promptTokens = estimateTokens(request.messages.map((m) => m.content).join('\n'));
    // One deadline for the whole call, fallbacks included (review F-12): a fallback never gets a
    // fresh timeout window, so the caller's wall-clock bound holds whatever the number of models.
    const deadline = Date.now() + request.timeoutMs;
    // Tokens charged to the attempts of this call so far; a failed attempt is charged an estimate.
    let charged = 0;
    for (const model of models) {
      const maxOut = Math.min(request.maxOutputTokens, model.maxOutputTokens);
      if (promptTokens + maxOut > request.remainingTokens - charged) {
        return { ok: false, reason: 'budget_exhausted', attempts };
      }
      const provider = this.providerFor(model);
      const circuit = this.circuit(model.id);
      if (!provider || !circuit.allow()) {
        attempts.push(blankAttempt(model, provider, 'circuit_open', 0, 0));
        continue;
      }
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        if (promptTokens + maxOut > request.remainingTokens - charged) {
          return { ok: false, reason: 'budget_exhausted', attempts };
        }
        const timeoutMs = deadline - Date.now();
        if (timeoutMs <= 0) return { ok: false, reason: 'deadline_exceeded', attempts };
        try {
          const response = await provider.chat({
            modelId: model.id,
            messages: request.messages,
            ...(request.jsonSchema ? { jsonSchema: request.jsonSchema } : {}),
            maxOutputTokens: maxOut,
            temperature: 0,
            timeoutMs,
            ...(request.signal ? { signal: request.signal } : {}),
          });
          circuit.success();
          attempts.push({
            modelId: model.id,
            provider: response.provider,
            outcome: 'ok',
            latencyMs: response.latencyMs,
            tokensIn: response.usage.tokensIn,
            tokensOut: response.usage.tokensOut,
            measured: response.usage.measured,
            stub: response.stub,
          });
          return { ok: true, model, response, attempts };
        } catch (error) {
          const code = error instanceof ProviderError ? error.code : 'unavailable';
          if (code === 'cancelled') return { ok: false, reason: 'cancelled', attempts };
          circuit.failure();
          // The engine may have read the prompt and generated up to the output limit before the
          // failure became visible. Charge a labelled estimate (measured: false) so budgets are
          // not undercounted (review F-12): the prompt for an unavailable engine; the prompt and
          // the full output limit for a timeout or an unusable response.
          const tokensOut = code === 'unavailable' ? 0 : maxOut;
          charged += promptTokens + tokensOut;
          attempts.push(
            blankAttempt(model, provider, code === 'timeout' ? 'timeout' : 'error', promptTokens, tokensOut),
          );
          // A timeout already spent the wall-clock budget for this model: go to the next one.
          if (code === 'timeout' || !circuit.allow()) break;
        }
      }
    }
    return { ok: false, reason: 'all_models_failed', attempts };
  }
}

function blankAttempt(
  model: ModelEntry,
  provider: ModelProvider | undefined,
  outcome: Attempt['outcome'],
  tokensIn: number,
  tokensOut: number,
): Attempt {
  return {
    modelId: model.id,
    provider: provider?.name ?? 'none',
    outcome,
    latencyMs: 0,
    tokensIn,
    tokensOut,
    measured: false,
    stub: provider?.stub ?? false,
  };
}

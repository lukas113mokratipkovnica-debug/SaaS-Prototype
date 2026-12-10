import type { ModelProvider } from './providers.js';
import { OpenAICompatibleProvider } from './providers.js';
import type { ModelRegistry } from './registry.js';

export interface HostedProviderOptions {
  /** API key per hosted service, from server configuration. Omit where an egress proxy adds it. */
  apiKeys?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
}

/**
 * One provider per hosted registry model, keyed by model id (the gateway prefers a model-id key).
 * Each adapter may contact only its own registry host; nothing else is reachable through it.
 */
export function hostedProviders(
  registry: ModelRegistry,
  options: HostedProviderOptions = {},
): Record<string, ModelProvider> {
  const providers: Record<string, ModelProvider> = {};
  for (const model of registry.models) {
    if (!model.hosted) continue;
    const apiKey = options.apiKeys?.[model.hosted.service];
    providers[model.id] = new OpenAICompatibleProvider({
      name: model.hosted.service,
      baseUrl: model.hosted.baseUrl,
      allowedHosts: [new URL(model.hosted.baseUrl).hostname],
      servedModels: { [model.id]: model.hosted.servedModel },
      chatPath: 'chat/completions',
      healthPath: 'models',
      ...(apiKey ? { apiKey } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  }
  return providers;
}

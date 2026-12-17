// The free model providers this process knows, in registration order. Each comes from a plugin (the
// built-in ones in ../builtin/models.ts); free-chain.ts orders and benches them, llm.ts calls them.
import type { Dispose, ModelProvider } from "@topka/plugin-sdk";

const providers = new Map<string, ModelProvider>();

export function registerModelProvider(provider: ModelProvider): Dispose {
  if (!provider?.id || typeof provider.id !== "string") throw new Error("a model provider needs an id");
  if (providers.has(provider.id)) throw new Error("model provider " + JSON.stringify(provider.id) + " is already registered");
  providers.set(provider.id, provider);
  return () => {
    if (providers.get(provider.id) === provider) providers.delete(provider.id);
  };
}

export function modelProvider(id: string): ModelProvider | undefined {
  return providers.get(id);
}

export function modelProviders(): ModelProvider[] {
  return [...providers.values()];
}

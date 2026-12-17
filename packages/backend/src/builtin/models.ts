// The built-in providers of the free background chain (LLM_PROVIDER_ORDER), one plugin each. Readers'
// own keys (BYOK) and the instance's LLM_* model are not providers here: they belong to the core,
// which always tries a reader's own key first (../providers/llm.ts).
import { definePlugin } from "@topka/plugin-sdk";
import { credential } from "../config.ts";
import { AGNES_DEFAULT_EXTRA, allowedOpencode, extraJson, OPENROUTER, opencodeFreeModels } from "../providers/free-chain.ts";
import { freeGuardOn } from "../providers/free-models.ts";

export const providerOpencode = definePlugin({
  name: "topka-provider-opencode",
  inject: ["models"],
  apply(ctx) {
    ctx.models.registerProvider({
      id: "opencode",
      configured: () => !!credential("models", "OPENCODE_API_KEY"),
      route() {
        const apiKey = credential("models", "OPENCODE_API_KEY");
        if (!apiKey) return null;
        // OPENCODE_TRANSPORT=cli: calls go through the official CLI (../providers/opencode-cli.ts).
        const transport = process.env.OPENCODE_TRANSPORT === "cli" ? { transport: "cli" as const } : {};
        return { provider: "opencode", service: "opencode", baseUrl: credential("models", "OPENCODE_BASE_URL") || "https://opencode.ai/inference/openai/v1", apiKey, extra: extraJson(process.env.OPENCODE_EXTRA_JSON), ...transport };
      },
      candidates: async () => allowedOpencode(await opencodeFreeModels(), process.env.OPENCODE_ALLOW),
    });
  },
});

export const providerAgnes = definePlugin({
  name: "topka-provider-agnes",
  inject: ["models"],
  apply(ctx) {
    ctx.models.registerProvider({
      id: "agnes",
      configured: () => !!credential("models", "AGNES_API_KEY"),
      route() {
        const apiKey = credential("models", "AGNES_API_KEY");
        if (!apiKey) return null;
        return { provider: "agnes", service: "agnes", baseUrl: credential("models", "AGNES_BASE_URL") || "https://apihub.agnes-ai.com/v1", apiKey, extra: extraJson(process.env.AGNES_EXTRA_JSON, AGNES_DEFAULT_EXTRA) };
      },
      candidates: async () => [process.env.AGNES_MODEL || "agnes-3.0-flash"],
      quotaPattern: /billing|insufficient|balance|quota|credit|payment/i,
    });
  },
});

// The last fallback. It has no route: llm.ts serves OpenRouter itself, only behind the LLM_FREE_MODELS
// guard that checks every model is free right now.
export const providerOpenrouter = definePlugin({
  name: "topka-provider-openrouter",
  inject: ["models"],
  apply(ctx) {
    ctx.models.registerProvider({
      id: OPENROUTER,
      configured: () => freeGuardOn("llm"),
      route: () => null,
      candidates: async () => [],
    });
  },
});

// Example plugin: answer interactive chat (the assistant) from any OpenAI-compatible endpoint before the
// configured provider chain, e.g. a local model server. Load it with
//   TOPKA_PLUGINS=examples/plugins/openai-compatible-chat-route.ts
// and set EXAMPLE_CHAT_URL (full /chat/completions URL), EXAMPLE_CHAT_MODEL and, if needed,
// EXAMPLE_CHAT_API_KEY. URL and model can also come from TOPKA_PLUGIN_CONFIG, e.g.
//   TOPKA_PLUGIN_CONFIG='{"example-openai-compatible":{"url":"http://127.0.0.1:8080/v1/chat/completions","model":"local"}}'
// The key only comes from the environment. With no URL the route steps aside. See docs/plugins.md.
import { definePlugin, ProviderRejectedError, z } from "@topka/plugin-sdk";

export default definePlugin({
  name: "example-openai-compatible",
  inject: ["models"],
  config: z
    .object({
      url: z.url().optional(),
      model: z.string().min(1).optional(),
    })
    .strict()
    .default({}),
  apply(ctx, config) {
    // Read at call time, so a changed environment applies without a restart.
    const url = () => config.url ?? process.env.EXAMPLE_CHAT_URL ?? "";
    const model = () => config.model ?? process.env.EXAMPLE_CHAT_MODEL ?? "";
    ctx.models.registerChatRoute({
      id: "example-openai-compatible",
      provider: "example",
      service: "openai-compatible",
      model,
      enabled: () => !!url() && !!model(),
      async complete({ messages, temperature, maxTokens, timeoutMs }) {
        let res: Response;
        try {
          res = await fetch(url(), {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(process.env.EXAMPLE_CHAT_API_KEY ? { authorization: "Bearer " + process.env.EXAMPLE_CHAT_API_KEY } : {}),
            },
            body: JSON.stringify({ model: model(), messages, temperature, max_tokens: maxTokens }),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (error) {
          // Connection refused, DNS failure or timeout: bench the route briefly and fall back.
          throw new ProviderRejectedError("connect: " + (error as Error).message, 504, true);
        }
        if (res.status === 402) throw new ProviderRejectedError("quota used up", 402, false);
        if (res.status === 429) throw new ProviderRejectedError("busy", 429, true);
        if (!res.ok) throw new ProviderRejectedError("HTTP " + res.status, 502, true);
        const body = (await res.json()) as { model?: string; choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
        const text = body.choices?.[0]?.message?.content;
        if (typeof text !== "string") throw new ProviderRejectedError("no message content", 502, true);
        return { text, model: body.model, provider: "example", usage: body.usage ?? null };
      },
    });
  },
});

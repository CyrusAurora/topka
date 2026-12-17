// The example plugin in examples/plugins registers an interactive chat route that talks to an
// OpenAI-compatible endpoint and maps refusals to ProviderRejectedError. It loads through the kernel
// like any plugin made with @topka/plugin-sdk.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { bootKernel } from "@topka/backend/kernel";
import { clearChatRoutes, interactiveChatRoutes } from "@topka/backend/providers/chat-routes";
import { ProviderRejectedError } from "@topka/backend/providers/receipts";
import plugin from "../examples/plugins/openai-compatible-chat-route.ts";

let status = 200;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const parsed = JSON.parse(body) as { model: string };
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ model: parsed.model, choices: [{ message: { content: "{\"ok\":true}" } }] }));
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;
after(() => {
  server.close();
  clearChatRoutes();
});

const kernel = await bootKernel();
const route = () => interactiveChatRoutes().find((r) => r.id === "example-openai-compatible");

test("the example route steps aside until configured, then answers and maps refusals", async () => {
  delete process.env.EXAMPLE_CHAT_URL;
  await kernel.load(plugin);
  assert.equal(route()?.enabled(), false);

  process.env.EXAMPLE_CHAT_URL = "http://127.0.0.1:" + port + "/v1/chat/completions";
  process.env.EXAMPLE_CHAT_MODEL = "local-model";
  assert.equal(route()?.enabled(), true);
  const input = { messages: [{ role: "user", content: "hi" }], temperature: 0, maxTokens: 16, timeoutMs: 5000 };
  const out = await route()!.complete(input);
  assert.equal(out.text, "{\"ok\":true}");
  assert.equal(out.model, "local-model");

  status = 429;
  await assert.rejects(route()!.complete(input), (e: unknown) => e instanceof ProviderRejectedError && e.status === 429);
  status = 200;
  delete process.env.EXAMPLE_CHAT_URL;
  delete process.env.EXAMPLE_CHAT_MODEL;

  assert.equal(await kernel.unload(plugin.name), true);
  assert.equal(route(), undefined, "unloading the plugin removes its route");
});

test("the example takes its URL and model from config, and refuses config it does not know", async () => {
  await kernel.load(plugin, { url: "http://127.0.0.1:" + port + "/v1/chat/completions", model: "configured-model" });
  assert.equal(route()?.enabled(), true, "configured without any environment variable");
  const out = await route()!.complete({ messages: [{ role: "user", content: "hi" }], temperature: 0, maxTokens: 16, timeoutMs: 5000 });
  assert.equal(out.model, "configured-model");
  await kernel.unload(plugin.name);

  await assert.rejects(kernel.load(plugin, { url: "not a url" }), /example-openai-compatible.*invalid config/);
  await assert.rejects(kernel.load(plugin, { endpoint: "http://127.0.0.1" }), /invalid config/);
  assert.equal(route(), undefined, "a plugin whose config fails registers nothing");
});

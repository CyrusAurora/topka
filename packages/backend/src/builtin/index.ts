// Every built-in plugin, in load order. Order matters where a registry keeps it: alert channels are
// tried in this order. Free model providers are ordered by LLM_PROVIDER_ORDER, not by this list.
import type { TopkaPlugin } from "@topka/plugin-sdk";
import { providerAgnes, providerOpencode, providerOpenrouter } from "./models.ts";
import { mcpCore } from "./mcp.ts";
import { notifyFeishu, notifyWebhook } from "./notify.ts";
import { sourceExternal, sourceJsonList, sourceMpAccount, sourceRss, sourceWebList, sourceX } from "./sources.ts";

export const BUILTIN_PLUGINS: readonly TopkaPlugin<undefined>[] = [
  sourceRss, sourceWebList, sourceJsonList, sourceX, sourceMpAccount, sourceExternal,
  providerOpencode, providerAgnes, providerOpenrouter,
  notifyWebhook, notifyFeishu,
  mcpCore,
];

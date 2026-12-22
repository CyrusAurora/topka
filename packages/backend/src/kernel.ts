// The plugin kernel of this process. The core's registries are its services; the built-in plugins
// (./builtin/) load first, then whatever TOPKA_PLUGINS names (./plugins.ts). Code that needs a
// registry filled awaits bootKernel() once; later calls cost nothing.
import { createKernel, type Kernel } from "@topka/plugin-sdk/kernel";
import { registerInteractiveChatRoute, unregisterInteractiveChatRoute } from "./providers/chat-routes.ts";
import { registerModelProvider } from "./providers/model-providers.ts";
import { registerNotifier } from "./notify/channels.ts";
import { guardedFetch } from "./lib/http-fetch.ts";
import { registerMcpResource, registerMcpTool } from "./mcp/registry.ts";
import { registerSourceKind } from "./sources/kinds.ts";

let booting: Promise<Kernel> | null = null;

async function boot(): Promise<Kernel> {
  const kernel = createKernel({
    fetch: async (url, options) => {
      const res = await guardedFetch(url, options);
      return {
        status: res.status,
        ok: res.status >= 200 && res.status < 300,
        url: res.url,
        headers: res.headers,
        text: () => res.text(),
        json: <T = unknown>() => JSON.parse(res.text()) as T,
      };
    },
    services: {
      sources: { register: registerSourceKind },
      models: {
        registerProvider: registerModelProvider,
        registerChatRoute(route) {
          registerInteractiveChatRoute(route);
          return () => unregisterInteractiveChatRoute(route);
        },
      },
      notify: { register: registerNotifier },
      mcp: { registerTool: registerMcpTool, registerResource: registerMcpResource },
    },
  });
  // Imported here, not at the top: the built-ins import modules that themselves await bootKernel().
  const { BUILTIN_PLUGINS } = await import("./builtin/index.ts");
  for (const plugin of BUILTIN_PLUGINS) await kernel.load(plugin);
  return kernel;
}

/** The process's kernel with every built-in plugin loaded. */
export function bootKernel(): Promise<Kernel> {
  booting ??= boot().catch((error) => {
    booting = null;
    throw error;
  });
  return booting;
}

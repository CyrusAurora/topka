// The tools and resources a person's AI assistant reaches over MCP (server.ts serves them at /mcp).
// Each comes from a plugin (Topka's own in ../builtin/mcp.ts) and is listed in registration order, so
// tools/list stays the same from call to call.
import type { Dispose, McpInputSchema, McpResource, McpTool } from "@topka/plugin-sdk";
import { MCP_SCOPES } from "@topka/plugin-sdk";

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const tools: McpTool[] = [];
const resources: McpResource[] = [];

function remover<T>(list: T[], item: T): Dispose {
  return () => {
    const at = list.indexOf(item);
    if (at >= 0) list.splice(at, 1);
  };
}

export function registerMcpTool<S extends McpInputSchema>(tool: McpTool<S>): Dispose {
  if (!tool || typeof tool.name !== "string" || !TOOL_NAME.test(tool.name)) throw new Error("an MCP tool needs a name of lower case letters, digits and _ (at most 64)");
  if (typeof tool.run !== "function") throw new Error("MCP tool " + JSON.stringify(tool.name) + " needs a run function");
  if (!MCP_SCOPES.includes(tool.scope)) throw new Error("MCP tool " + JSON.stringify(tool.name) + " has an unknown scope " + JSON.stringify(tool.scope));
  if (tools.some((t) => t.name === tool.name)) throw new Error("MCP tool " + JSON.stringify(tool.name) + " is already registered");
  const entry = tool as unknown as McpTool;
  tools.push(entry);
  return remover(tools, entry);
}

export function registerMcpResource(resource: McpResource): Dispose {
  if (!resource || typeof resource.name !== "string" || !resource.name.trim()) throw new Error("an MCP resource needs a name");
  if (typeof resource.uri !== "string" || !/^[a-z][a-z0-9+.-]*:\/\/\S+$/.test(resource.uri)) throw new Error("MCP resource " + JSON.stringify(resource.name) + " needs a URI such as topka://issue/today");
  if (typeof resource.read !== "function") throw new Error("MCP resource " + JSON.stringify(resource.name) + " needs a read function");
  if (!MCP_SCOPES.includes(resource.scope)) throw new Error("MCP resource " + JSON.stringify(resource.name) + " has an unknown scope " + JSON.stringify(resource.scope));
  if (resources.some((r) => r.name === resource.name || r.uri === resource.uri)) throw new Error("MCP resource " + JSON.stringify(resource.name) + " is already registered");
  resources.push(resource);
  return remover(resources, resource);
}

export function mcpTools(): readonly McpTool[] {
  return tools;
}

export function mcpResources(): readonly McpResource[] {
  return resources;
}

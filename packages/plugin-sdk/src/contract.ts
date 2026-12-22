// The plugin contract: what a plugin can register and the shapes the core hands it. Everything here is
// plain data or a method that returns a promise (an MCP tool's input is a zod schema, which serialises
// to JSON Schema), so the same contract can later run across a process or sandbox boundary.

import type { infer as zInfer, ZodObject } from "zod";

/** Undoes one registration. The kernel calls it when the plugin unloads; calling it earlier is fine. */
export type Dispose = () => void;

// --- Sources -----------------------------------------------------------------------------------

/** A configured source as the core hands it to its kind. */
export interface SourceSpec {
  id: string;
  kind: string;
  config: Record<string, any>;
  /** What earlier runs left for this one (see SourceRead.cursor); null before the first run. */
  cursor: Record<string, any> | null;
}

/** One item a source found. The core checks identity, dates and duplicates before storing it. */
export interface SourceItem {
  url: string;
  title: string;
  author?: string | null;
  language?: string | null;
  publishedAt?: Date | null;
  excerpt?: string | null;
  bodyText?: string | null;
}

export interface SourceReadOptions {
  /** Read everything again, ignoring validators such as ETag (admin "fetch now" and previews). */
  force?: boolean;
  /** The source has never been stored before: the core keeps the first import small. */
  firstImport: boolean;
}

export interface SourceRead<I extends SourceItem = SourceItem> {
  candidates: I[];
  /** Keys merged into the source's cursor once the run is stored. A key set to undefined is removed. */
  cursor?: Record<string, unknown>;
  /** Facts about the run shown with it in the admin, such as { notModified: true }. */
  detail?: Record<string, unknown> | null;
}

export interface SourceKind<S extends SourceSpec = SourceSpec, I extends SourceItem = SourceItem> {
  /** The value of a source's kind, such as "rss". One plugin owns each kind. */
  kind: string;
  /** Reads the listing. A kind without read is never collected on a schedule (items arrive another way). */
  read?(source: S, options: SourceReadOptions): Promise<SourceRead<I>>;
  /** Every item read is kept: the kind's own watermark covers them, so the core does not cut a run short. */
  keepsAllItems?: boolean;
  /** Cursor keys that let the next run answer "not modified". The core drops them when it held items back. */
  validatorKeys?: readonly string[];
  /**
   * The keys a source of this kind may set in its config. Any other key fails the run with
   * "unsupported config", so a typo never goes unnoticed.
   */
  configKeys?: readonly string[];
}

// --- Models -----------------------------------------------------------------------------------

/** Where calls to a provider go. It holds a key: never log it or keep it anywhere else. */
export interface ProviderRoute {
  provider: string;
  service: string;
  baseUrl: string;
  apiKey: string;
  /** Extra request fields sent with every call. */
  extra?: Record<string, unknown>;
  /** "cli": calls go through the provider's official command-line client. */
  transport?: "cli";
}

/** A provider of free models in the background chain (LLM_PROVIDER_ORDER). */
export interface ModelProvider {
  /** The id LLM_PROVIDER_ORDER names, such as "opencode". */
  id: string;
  /** Read at call time: true once the deployment configured it (a key, a guard). */
  configured(): boolean;
  /** The route calls go to, or null when the core serves this provider itself. */
  route(): ProviderRoute | null;
  /** The models it offers right now at zero cost; [] when none. */
  candidates(): Promise<string[]>;
  /** A refusal whose text matches means the provider's quota or billing is used up for the day. */
  quotaPattern?: RegExp;
}

export interface ChatRouteMessage {
  role: string;
  content: string;
}

export interface ChatRouteCompleteInput {
  messages: ChatRouteMessage[];
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface ChatRouteCompletion {
  text: string;
  model?: string;
  provider?: string;
  usage?: Record<string, unknown> | null;
}

/**
 * Thrown by a chat route when the provider clearly did not accept the request (and will not bill it):
 * the core moves on to the next route. retryable: true benches the route for a short while.
 */
export class ProviderRejectedError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;
  constructor(message: string, status: number | null, retryable: boolean) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

/** A route that answers the assistant's interactive chat before the configured providers. */
export interface InteractiveChatRoute {
  /** Stable id: registering again with the same id replaces the route. */
  id: string;
  provider: string;
  service: string;
  /** Read at call time, so an environment change applies without a restart. */
  model(): string;
  /** Read at call time; false keeps the route out of the way without unregistering it. */
  enabled(): boolean;
  complete(input: ChatRouteCompleteInput): Promise<ChatRouteCompletion>;
}

// --- Notifications ----------------------------------------------------------------------------

export interface AlertMessage {
  text: string;
  /** Milliseconds since the epoch; channels that dedupe or rate-limit count from it. */
  now: number;
}

/** sent: delivered. disabled: the channel is not configured. skipped, deduped, limited: held back on purpose. */
export type NotifyResult = "sent" | "skipped" | "deduped" | "limited" | "disabled" | "failed";

/** A channel operations alerts go to. Every registered channel gets every alert, in registration order. */
export interface Notifier {
  channel: string;
  send(message: AlertMessage): Promise<NotifyResult>;
}

// --- MCP: what a person's AI assistant can read and do --------------------------------------------

/**
 * What a personal access token allows. read: the person's issues, projects and sources. write:projects:
 * propose and confirm changes to their projects.
 */
export type McpScope = "read" | "write:projects";
export const MCP_SCOPES: readonly McpScope[] = ["read", "write:projects"];

/** Who is calling: the token's owner, the token and what it may do. Every tool answers for this user only. */
export interface McpCaller {
  userId: string;
  tokenId: string;
  scopes: readonly McpScope[];
}

/**
 * A tool's answer, as text the assistant reads. Text that came from outside (a source's title, summary
 * or link) must go through the core's untrusted fence (packages/backend/src/mcp/format.ts), never as is.
 */
export interface McpToolResult {
  text: string;
  /** The call could not be done (a bad date, an unknown project): the text says why. */
  isError?: boolean;
}

/**
 * The tool's arguments as a zod object (the SDK re-exports zod as z). The core turns it into the JSON
 * Schema clients see and checks every call against it before run.
 */
export type McpInputSchema = ZodObject;

export interface McpTool<S extends McpInputSchema = McpInputSchema> {
  /** Lower case, digits and "_", such as "get_today_issue". Unique among tools. */
  name: string;
  title: string;
  /** What the assistant reads to decide when to call it. Say what it returns and what it never does. */
  description: string;
  /** Callers without this scope do not see the tool. */
  scope: McpScope;
  input?: S;
  /** Hints clients use to decide whether to ask the person first. Default: not read-only. */
  readOnly?: boolean;
  destructive?: boolean;
  idempotent?: boolean;
  run(args: zInfer<S>, caller: McpCaller): Promise<McpToolResult>;
}

export interface McpResourceContent {
  text: string;
  /** Default "text/markdown". */
  mimeType?: string;
}

export interface McpResourceEntry {
  uri: string;
  name: string;
  title?: string;
}

export interface McpResource {
  /** Unique among resources. */
  name: string;
  title: string;
  description: string;
  /** A fixed URI such as "topka://issue/today", or a template such as "topka://issue/{date}". */
  uri: string;
  scope: McpScope;
  /** The caller's concrete URIs of a template (for resources/list). */
  list?(caller: McpCaller): Promise<McpResourceEntry[]>;
  /** null: nothing at this URI for this caller (clients get "resource not found"). */
  read(uri: string, vars: Record<string, string>, caller: McpCaller): Promise<McpResourceContent | null>;
}

// --- Services a plugin registers with ---------------------------------------------------------

export interface SourcesService {
  register<S extends SourceSpec, I extends SourceItem>(kind: SourceKind<S, I>): Dispose;
}

export interface ModelsService {
  registerProvider(provider: ModelProvider): Dispose;
  registerChatRoute(route: InteractiveChatRoute): Dispose;
}

export interface NotifyService {
  register(notifier: Notifier): Dispose;
}

/** Tools and resources a person's AI assistant reaches over MCP, in registration order. */
export interface McpService {
  registerTool<S extends McpInputSchema>(tool: McpTool<S>): Dispose;
  registerResource(resource: McpResource): Dispose;
}

export interface TopkaServices {
  sources: SourcesService;
  models: ModelsService;
  notify: NotifyService;
  mcp: McpService;
}

export type ServiceName = keyof TopkaServices;
export const SERVICE_NAMES: readonly ServiceName[] = ["sources", "models", "notify", "mcp"];

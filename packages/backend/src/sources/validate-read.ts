// Runtime validation for what a source plugin's read() returns, shared by collectSource and
// previewSource so both enforce the exact same contract and SSRF URL rules.
import type { SourceRead } from "@topka/plugin-sdk";
import { config } from "../config.ts";
import { assertPublicUrl } from "../lib/url.ts";
import { FetchError, type Candidate } from "./types.ts";

/** Validates the shape returned by a source kind's read(). Throws FetchError naming kind and field. */
export function validateSourceRead(kind: string, raw: unknown): SourceRead<Candidate> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new FetchError("source kind " + JSON.stringify(kind) + " read() must return an object { candidates }");
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.candidates)) {
    throw new FetchError("source kind " + JSON.stringify(kind) + " read() must return a candidates array");
  }
  for (let i = 0; i < obj.candidates.length; i++) {
    const item = obj.candidates[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new FetchError("source kind " + JSON.stringify(kind) + " candidates[" + i + "] must be an object");
    }
    if (typeof item.url !== "string" || !item.url.trim()) {
      throw new FetchError("source kind " + JSON.stringify(kind) + " candidates[" + i + "].url must be a non-empty string");
    }
    if (typeof item.title !== "string" || !item.title.trim()) {
      throw new FetchError("source kind " + JSON.stringify(kind) + " candidates[" + i + "].title must be a non-empty string");
    }
    if (item.publishedAt !== undefined && item.publishedAt !== null) {
      if (!(item.publishedAt instanceof Date) || Number.isNaN(item.publishedAt.getTime())) {
        throw new FetchError("source kind " + JSON.stringify(kind) + " candidates[" + i + "].publishedAt must be a valid Date or null");
      }
    }
  }
  return obj as unknown as SourceRead<Candidate>;
}

/**
 * Checks whether a candidate URL is allowed under the instance's SSRF policy (assertPublicUrl).
 * Returns null when allowed, or a concise reason string when refused (e.g. loopback, private IP,
 * cloud metadata, non-http protocol, or DNS resolving to a private address).
 */
export async function blockedCandidateUrl(url: string, allowPrivate = config.allowPrivateNetworkFetch): Promise<string | null> {
  try {
    await assertPublicUrl(url, allowPrivate);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Formats a fetch/plugin error including error.cause (e.g. ECONNREFUSED) so operators see why it failed. */
export function formatFetchError(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 1000);
  const cause = error.cause as { code?: unknown; message?: unknown } | undefined;
  const code = typeof cause?.code === "string" && cause.code ? cause.code : null;
  const causeMsg = typeof cause?.message === "string" && cause.message && cause.message !== error.message ? cause.message : null;
  const extra = code && causeMsg ? code + ": " + causeMsg : code ?? causeMsg;
  const full = extra && !error.message.includes(extra) ? error.message + " (" + extra + ")" : error.message;
  return full.slice(0, 1000);
}

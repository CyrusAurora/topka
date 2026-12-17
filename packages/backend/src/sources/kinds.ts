// The source kinds this process knows. Each kind comes from a plugin (the built-in ones in
// ../builtin/sources.ts) through the plugin kernel; collect.ts and the admin preview look a kind up
// here instead of naming it.
import type { Dispose, SourceKind } from "@topka/plugin-sdk";
import type { Candidate, SourceRow } from "./types.ts";

export type SourceKindDef = SourceKind<SourceRow, Candidate>;

const kinds = new Map<string, SourceKindDef>();

/** Adds a kind; another plugin already owning that kind is an error, not a silent replacement. */
export function registerSourceKind(def: SourceKind<any, any>): Dispose {
  if (!def?.kind || typeof def.kind !== "string") throw new Error("a source kind needs a kind name");
  if (kinds.has(def.kind)) throw new Error("source kind " + JSON.stringify(def.kind) + " is already registered");
  kinds.set(def.kind, def as SourceKindDef);
  return () => {
    if (kinds.get(def.kind) === def) kinds.delete(def.kind);
  };
}

export function sourceKind(kind: string): SourceKindDef | undefined {
  return kinds.get(kind);
}

export function sourceKinds(): string[] {
  return [...kinds.keys()];
}

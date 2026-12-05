// Every container image we run is pinned to a tag and a digest, so a rebuild months later uses the
// same bytes. Static: reads the two files only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const PIN = /^[^@\s]+:[^@\s]+@sha256:[0-9a-f]{64}$/;

test("compose services and Dockerfile stages pin both a tag and a digest", () => {
  const compose = readFileSync(join(root, "docker-compose.yml"), "utf8");
  const images = [...compose.matchAll(/^\s*image:\s*(\S+)\s*$/gm)].map((m) => m[1]!).filter((image) => image !== "topka-app");
  assert.ok(images.length > 0, "docker-compose.yml has image lines");
  for (const image of images) assert.match(image, PIN, `docker-compose.yml: ${image}`);

  const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
  const stages = [...dockerfile.matchAll(/^FROM\s+(?:--\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/gim)];
  const local = new Set(stages.map((m) => m[2]?.toLowerCase()).filter(Boolean));
  const stagesFromRegistry = stages.map((m) => m[1]!).filter((stage) => !local.has(stage.toLowerCase()));
  assert.ok(stagesFromRegistry.length > 0, "Dockerfile has registry FROM lines");
  for (const stage of stagesFromRegistry) assert.match(stage, PIN, `Dockerfile: ${stage}`);
});

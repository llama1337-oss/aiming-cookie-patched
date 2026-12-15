import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_PROMPT_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "prompts", "coach-system.md");

function promptFile(): string {
  const resourceRoot = process.env.AIMING_COOKIE_RESOURCE_ROOT?.trim();
  return resourceRoot ? resolve(resourceRoot, "coach-system.md") : SOURCE_PROMPT_FILE;
}

/**
 * TS-5 measurement (2026-10-11): this function used to readFileSync synchronously
 * on every call (26KB, measured ~0.3ms per call) on the per-turn hot path. The
 * prompt is a bundled resource that never changes within the process, so it is
 * cached per resolved path (the release-resource-paths contract switches
 * AIMING_COOKIE_RESOURCE_ROOT; caching per path keeps that env switch working,
 * and each path is read at most once).
 */
const promptCache = new Map<string, string>();

export function loadDefaultCoachSystemPrompt(): string {
  const path = promptFile();
  const cached = promptCache.get(path);
  if (cached !== undefined) return cached;
  const prompt = readFileSync(path, "utf8").trim();
  promptCache.set(path, prompt);
  return prompt;
}

export function resolveSystemPrompt(requestPrompt?: string): string {
  const trimmed = requestPrompt?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : loadDefaultCoachSystemPrompt();
}

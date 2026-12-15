/**
 * Read-only file system tools for the Coach agent.
 *
 * The heavy lifting (truncation, offset/limit paging, image handling, grep)
 * comes from pi coding-agent's canonical tool implementations — we stopped
 * hand-rolling those when we adopted the upstream tools (2026-09-06). This
 * layer only adds the analysis-read and skill-read notifications that drive
 * the @time video links and skill tool events. Shell and file-mutation tools
 * are deliberately absent (FORBIDDEN_TOOL_NAMES in contracts.ts); product
 * state changes go through run_product_command.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { constants } from "node:fs";
import { access as fsAccess, readFile } from "node:fs/promises";
import { isAbsolute, resolve as resolvePath } from "node:path";

import { loadPiCodingTools } from "./pi-source.ts";

function resolveToCwd(path: string, cwd: string): string {
  return isAbsolute(path) ? path : resolvePath(cwd, path);
}

// ── Analysis-read notifications (@time video links) ─────────────────────

const analysisReadListeners = new Set<AnalysisReadListener>();

// Per-turn read scope: while a turn body runs inside runScopedAnalysisReads,
// analysis reads are dispatched only to that turn's listener. This prevents
// concurrent turns from cross-reporting analysis ids into each other's refs.
const analysisReadScope = new AsyncLocalStorage<Set<AnalysisReadListener>>();

type AnalysisReadListener = (analysisId: number, subject: boolean) => void;

export function subscribeAnalysisReads(listener: AnalysisReadListener): () => void {
  analysisReadListeners.add(listener);
  return () => {
    analysisReadListeners.delete(listener);
  };
}

/** Run a turn body so analysis reads are reported only to `listener`. */
export function runScopedAnalysisReads<T>(
  listener: AnalysisReadListener,
  body: () => Promise<T>,
): Promise<T> {
  return analysisReadScope.run(new Set([listener]), body);
}

function dispatchAnalysisRead(analysisId: number, subject: boolean): void {
  if (!Number.isSafeInteger(analysisId) || analysisId <= 0) return;
  const scoped = analysisReadScope.getStore();
  if (scoped) {
    for (const listener of scoped) listener(analysisId, subject);
    return;
  }
  for (const listener of analysisReadListeners) listener(analysisId, subject);
}

/**
 * Report an analysis id directly (used by native product commands).
 *
 * `subject: true` marks discussion-subject engagement (the analysis the user
 * asked about, one the turn created, or one whose video evidence was opened);
 * only subject engagement joins the discussion bar. Reference reads such as
 * history comparison stay `subject: false` so they do not pollute “This discussion”.
 */
export function reportAnalysisRead(analysisId: number, subject = false): void {
  dispatchAnalysisRead(analysisId, subject);
}

/**
 * Analysis ids the user referenced explicitly ("analysis:7"). These pin the
 * discussion subject: the auto-teach opener and direct questions carry the
 * ref in the message text.
 */
export function explicitAnalysisRefsFromText(text: string): number[] {
  const ids: number[] = [];
  for (const match of text.matchAll(/analysis:([1-9][0-9]*)/g)) {
    const id = Number(match[1]);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

// Deep reads of an analysis directory also count as engagement: the model
// lectures by reading analyses/N/ with the read/ls tools, and without this
// report the discussion bar and @time links lose their analysis ref.
const ANALYSIS_DIR_PATTERN = /(?:^|[\\/])analyses[\\/](\d+)(?:[\\/]|$)/i;

function notifyAnalysisRead(path: string): void {
  const match = ANALYSIS_DIR_PATTERN.exec(path);
  if (!match) return;
  dispatchAnalysisRead(Number(match[1]));
}

// ── Skill invocation notification (same pipeline as analysis-read) ──────────────────────────
//
// The system prompt's available_skills block gives each skill's absolute SKILL.md path; the model's
// actual "invoke skill" action is to read that file (Pi has no explicit skill tool). Here, in
// the read wrapper layer, we detect skills/<name>/SKILL.md paths and dispatch; the turn layer converts them into
// {type:"skill"} work events in tool_events.
const SKILL_FILE_PATTERN = /(?:^|[\\/])skills[\\/]([^\\/]+)[\\/]SKILL\.md$/i;

const skillReadScope = new AsyncLocalStorage<Set<(skillName: string) => void>>();

/** Run a turn body so skill reads are reported only to `listener`. */
export function runScopedSkillReads<T>(
  listener: (skillName: string) => void,
  body: () => Promise<T>,
): Promise<T> {
  return skillReadScope.run(new Set([listener]), body);
}

function notifySkillRead(path: string): void {
  const match = SKILL_FILE_PATTERN.exec(path);
  if (!match) return;
  const scoped = skillReadScope.getStore();
  if (scoped) {
    for (const listener of scoped) listener(match[1]!);
  }
}

type CoachTool = {
  name: string;
  label: string;
  description: string;
  parameters: unknown;
  execute: (id: string, args: any, signal?: AbortSignal) => Promise<unknown>;
};

async function loadTools() {
  return (await loadPiCodingTools()) as unknown as {
    createReadTool: (cwd: string, options?: Record<string, unknown>) => CoachTool;
    createLsTool: (cwd: string, options?: Record<string, unknown>) => CoachTool;
    createGrepTool: (cwd: string, options?: Record<string, unknown>) => CoachTool;
    createFindTool: (cwd: string, options?: Record<string, unknown>) => CoachTool;
  };
}

/**
 * read: stock pi (2000-line/50KB truncation, offset/limit paging, image support) + the Coach layer
 * injects a readFile operation to trigger analysis-read notifications. Stock pi resolves the path before reading,
 * so the path received here is always absolute.
 */
export async function createReadTool(cwd: string) {
  const { createReadTool: create } = await loadTools();
  // operations replaces wholesale rather than merging, so the default access/detectImageMimeType must be carried along too.
  return create(cwd, {
    operations: {
      access: (absolutePath: string) => fsAccess(absolutePath, constants.R_OK),
      readFile: async (absolutePath: string) => {
        const buffer = await readFile(absolutePath);
        notifyAnalysisRead(absolutePath);
        notifySkillRead(absolutePath);
        return buffer;
      },
    },
  });
}

// ls / grep / find: stock pi tools. Truncation and limit semantics all come from
// pi coding-agent (for example the ls default 500-entry cap); the Coach layer only
// adds the ls analysis-read report below.

export async function createLsTool(cwd: string) {
  const { createLsTool: create } = await loadTools();
  const inner = create(cwd);
  return {
    ...inner,
    async execute(id: string, args: { path?: string } | undefined, signal?: AbortSignal) {
      const result = await inner.execute(id, args, signal);
      // The old Coach ls reported analysis-read after successfully listing a directory: the Coach "listing
      // the analyses/N directory" also counts as an analysis read, and the discussion list and @time links depend on it;
      // stock pi passthrough lacks this step, so it is restored here (2026-09-06 refactor regression fix).
      try {
        notifyAnalysisRead(resolveToCwd(args?.path || ".", cwd));
      } catch {
        // best-effort
      }
      return result;
    },
  };
}

export async function createGrepTool(cwd: string) {
  const { createGrepTool: create } = await loadTools();
  return create(cwd);
}

export async function createFindTool(cwd: string) {
  const { createFindTool: create } = await loadTools();
  return create(cwd);
}

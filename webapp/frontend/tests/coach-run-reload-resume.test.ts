import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

// 0919 P2 bug (confirmed reproduced): refreshing the page after sending a message (within the window right after the stop button appears)
// makes the run vanish from the UI entirely — no stop button, no streaming, no "generating" hint; the server-side turn
// runs to completion as usual and the reply is written to JSONL, but the user must switch away and back to see it.
// Root cause: run state lived only in memory, so after refresh nobody knew this session still had an in-flight turn; SSE
// was not resubscribed and the terminal state was never converged. Fix = on accepted send, pin run_ref into localStorage; on page load/
// session binding, read it back and reattach via GET /v1/agent-runs/:ref (queued/running).
const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

test("Coach pins in-flight runs so a reload can reattach them", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // The pin persist/read/clear trio comes from a standalone pure-logic module (lib/coach-run-resume.ts).
  assert.match(panel, /pinActiveRunRef/);
  assert.match(panel, /activeRunRefForSession/);
  assert.match(panel, /clearActiveRunRef/);
  assert.match(panel, /from "@\/lib\/coach-run-resume"/);
  // The pin is keyed by the run's session and ref (both taken from the run itself).
  assert.match(panel, /const activeRunRefKey = run\?\.run_ref \?\? null;/);
  assert.match(panel, /const activeRunSessionId = run\?\.session_id \?\? null;/);
  // Clear pin on terminal state: pin only on queued/running, clear on terminal (otherwise refresh would forever reattach a dead run);
  // successful archiving sets run back to null, in which case we also clear by “current session”, leaving no dead pin.
  const pinEffect = panel.match(
    /const pinnedRunRef = useRef<\{ sessionId: number; runRef: string \} \| null>\(null\);[\s\S]*?\}, \[activeRunRefKey, activeRunSessionId, activeRunStatus, sessionId\]\);/,
  );
  assert.ok(pinEffect, "An effect that maintains the pin when run state changes must exist");
  assert.match(pinEffect[0], /if \(activeRunStatus === "queued" \|\| activeRunStatus === "running"\) \{/);
  assert.match(pinEffect[0], /pinActiveRunRef\(window\.localStorage, activeRunSessionId, activeRunRefKey\);/);
  assert.match(pinEffect[0], /clearActiveRunRef\(window\.localStorage, pinnedRunRef\.current\.sessionId\);/);
  assert.match(pinEffect[0], /pinned && \(sessionId == null \|\| pinned\.sessionId === sessionId\)/);
});

test("Coach reattaches a pinned in-flight run when a session binds", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // Reattach point: when the session is bound, not a draft, and capabilities are ready, read the pin back and GET the run status.
  assert.match(
    panel,
    /const pinned = activeRunRefForSession\(window\.localStorage, sessionId\);/,
  );
  assert.match(panel, /const restored = await getCoachAgentRun\(pinned, \{ sessionId \}\);/);
  // queued/running → setRun to reattach (the existing liveRunRef effect then resubscribes SSE; terminal convergence
  // and persisted-message takeover are all reused); terminal → clear pin + refresh messages to take over.
  assert.match(
    panel,
    /if \(\["queued", "running"\]\.includes\(restored\.status\)\) \{\s*stickToBottomRef\.current = true;\s*setRun\(restored\);/,
  );
  assert.match(panel, /clearActiveRunRef\(window\.localStorage, sessionId\);/);
  // After reattach it still goes through the same SSE/polling path; no second convergence logic is needed.
  assert.match(panel, /const liveRunRef = run && \["queued", "running"\]\.includes\(run\.status\) \? run\.run_ref : null;/);
  // While the reattach GET is in flight, the user may have sent a new turn (pin overwritten by the send path with the new run):
  // after it lands we must recheck the current pin value and abandon reattach if overwritten — otherwise the old run's setRun would
  // push the new turn out of run, leaving an orphan with no SSE and no stop button (a lost-message variant).
  const guardIdx = panel.indexOf("if (activeRunRefForSession(window.localStorage, sessionId) !== pinned) return;");
  assert.notEqual(guardIdx, -1, "After reattach lands there must be a guard that “abandons if the current pin was overwritten by a new turn”");
  assert.ok(guardIdx > panel.indexOf("const restored = await getCoachAgentRun"), "The guard must come after the GET lands");
  assert.ok(guardIdx < panel.indexOf("resumedRunKeyRef.current = resumeKey"), "The guard must come before the set/branch");
  // 404 (run no longer exists, e.g. sidecar restart): clear pin and hand over to persisted takeover; other errors keep
  // the pin for retry on the next session binding — neither branch may be missing.
  assert.match(panel, /if \(isMissingRunError\(error\)\) \{\s*clearActiveRunRef\(window\.localStorage, sessionId\);\s*void refresh\(\);/);
});

test("Coach pins the run before the handover window can lose it", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // Both sources — first send (draft key → session:N migration) and auto-start lesson — go through setRun,
  // so hanging the pin on run state naturally covers both; draft sessions do not participate in reattach (no session to bind yet).
  const resumeEffect = panel.match(/const resumedRunKeyRef = useRef<string \| null>\(null\);[\s\S]*?\}, \[[^\]]+\]\);/);
  assert.ok(resumeEffect, "The reattach effect must exist");
  // Draft sessions do not participate in reattach (no session to bind yet); if capabilities are not ready, skip pointless requests.
  assert.match(resumeEffect[0], /if \(capability !== "ready" \|\| draftSession \|\| sessionId == null\) return undefined;/);
  assert.match(resumeEffect[0], /resumedRunKeyRef\.current === resumeKey/);
});

test("AppShell binds the route session without waiting for the slow session list", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  // 0919 P2 reattach timing gate: if session binding waits for listCoachSessions to catch up (measured with many sessions at
  // 12–32s), the whole post-refresh window sits on the empty home page — the in-flight run has no indicator and messages do not show.
  // The route is the authoritative expression of user intent, so bind directly; the list only fills in metadata like title/summary.
  assert.match(shell, /const coachSessionsLoadedRef = useRef\(false\);/);
  assert.match(shell, /coachSessionsLoadedRef\.current = true;/);
  assert.match(
    shell,
    /if \(routeSessionId !== null\) \{\s*const userSelect = userSelectedSessionRef\.current;[\s\S]*?if \(coachSessions\.some\(\(session\) => Number\(session\.id\) === routeSessionId\)\s*\|\| !coachSessionsLoadedRef\.current\) \{\s*setSelectedCoachSessionId\(routeSessionId\);\s*return;\s*\}/,
  );
  // List loaded and confirmed this session does not exist (dead id): fall back to empty selection, never fall back to lastViewed/primary
  // (§12.5: falling back flashes the top bar/message area to an old session).
  assert.match(shell, /setSelectedCoachSessionId\(\(current\) => \(current === routeSessionId \? null : current\)\);/);
  assert.doesNotMatch(shell, /if \(routeSessionId !== null\) return;/);
  // The handoff-window pin and the lastViewed/primary fallback must be kept as-is: the former keeps the first send from flashing an old session,
  // the latter only applies when the route has no sessionId (the root cause of the old-session flash is not on the route-binding path).
  assert.match(shell, /const pendingBind = pendingBindSessionIdRef\.current;/);
  assert.match(shell, /readLastCoachSessionId\(window\.localStorage\)/);
  assert.match(shell, /const primary = coachSessions\.find\(\(session\) => session\.kind === "primary"\)/);
});

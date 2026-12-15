"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { VideoView } from "@/components/task5/VideoView";
import { getSession } from "@/lib/api";
import { presentAnalysisWorkspace, type AnalysisWorkspacePresentation } from "@/lib/contracts";
import { useT } from "@/lib/i18n";
import { IconClose } from "@/ui/icons";
import { Button, ErrorState, Loading } from "@/ui/primitives";

export function analysisIdFromRef(value: string): number | null {
  const match = /^analysis:([1-9][0-9]*)$/.exec(value);
  return match ? Number(match[1]) : null;
}

/** Shared analysis-presentation cache (video pane and message cards reuse it). */
export const presentationCache = new Map<number, AnalysisWorkspacePresentation>();

/** Run number cache: fetched together with presentation; used in the title to distinguish multiple training runs of the same scenario. */
const runIdCache = new Map<number, number | null>();

/**
 * Presentation cache invalidation: after the same analysis is re-analyzed, the cached result is stale; without invalidation the video pane
 * keeps showing the old result until restart. Passing an id clears its two cache entries; passing nothing clears all.
 * Both teaching trigger paths (CoachPanel polling + live observation on the history analysis page) go through
 * AppShell's handleAutoTeach, so a single call here covers everything.
 */
export function invalidateAnalysisPresentationCache(analysisId?: number): void {
  if (analysisId === undefined) {
    presentationCache.clear();
    runIdCache.clear();
    return;
  }
  presentationCache.delete(analysisId);
  runIdCache.delete(analysisId);
}

export function CoachVideoPane({
  analysisRef,
  coachMessages = [],
  initialTimeMs,
  jumpSeq = 0,
  onClose,
}: {
  analysisRef: string;
  /** Assistant explanation text for the current session: the bottom review chips follow the @time references in the body. */
  coachMessages?: ReadonlyArray<string>;
  initialTimeMs?: number;
  /** Incremented on every @time click (maintained by AppShell): repeated clicks on the same timecode also count as a new jump intent. */
  jumpSeq?: number;
  onClose: () => void;
}) {
  const [presentation, setPresentation] = useState<AnalysisWorkspacePresentation | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(initialTimeMs ?? 0);
  // @time jump intent signal: undefined means a normal open; 0 is a valid zero-second time reference.
  const [jumpTarget, setJumpTarget] = useState<{ seq: number; ms: number } | null>(null);
  const jumpSeqRef = useRef(0);
  const [revision, setRevision] = useState(0);
  const t = useT();

  const load = useCallback(async (signal: AbortSignal) => {
    const analysisId = analysisIdFromRef(analysisRef);
    if (analysisId === null) {
      setPresentation(null);
      setRunId(null);
      setFailed(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    const cached = presentationCache.get(analysisId);
    if (cached) {
      setPresentation(cached);
      setRunId(runIdCache.get(analysisId) ?? null);
      setLoading(false);
      return;
    }
    try {
      const session = await getSession(analysisId, { signal });
      const next = presentAnalysisWorkspace(session);
      if (!next) throw new Error("analysis_presentation_unavailable");
      if (!signal.aborted) {
        presentationCache.set(analysisId, next);
        runIdCache.set(analysisId, session.kovaak_run_id);
        setPresentation(next);
        setRunId(session.kovaak_run_id);
      }
    } catch {
      if (!signal.aborted) {
        setPresentation(null);
        setRunId(null);
        setFailed(true);
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [analysisRef]);

  useEffect(() => {
    const controller = new AbortController();
    setPlayheadMs(initialTimeMs ?? 0);
    jumpSeqRef.current = Math.max(jumpSeqRef.current + 1, jumpSeq);
    setJumpTarget(initialTimeMs === undefined ? null : { seq: jumpSeqRef.current, ms: initialTimeMs });
    void load(controller.signal);
    return () => controller.abort();
  }, [initialTimeMs, jumpSeq, load, revision]);

  return (
    <section aria-label={t("coach.video.paneLabel")} className="task7-coach-video-pane">
      <header className="task7-coach-video-pane__header">
        <div>
          <span>{t("coach.video.eyebrow")}</span>
          <h2>
            {presentation?.scenario ?? t("coach.video.fallbackTitle")}
            {runId != null ? t("coach.discussion.runSuffix", { runId }) : ""}
          </h2>
        </div>
        <button aria-label={t("coach.video.close")} className="task7-coach-video-pane__close" onClick={onClose} title={t("coach.video.close")} type="button"><IconClose /></button>
      </header>
      <div className="task7-coach-video-pane__body">
        {loading ? <Loading>{t("coach.video.loading")}</Loading> : null}
        {!loading && failed ? (
          <ErrorState title={t("coach.video.unavailableTitle")}>
            <Button onClick={() => setRevision((value) => value + 1)} variant="secondary">{t("common.retry")}</Button>
          </ErrorState>
        ) : null}
        {!loading && presentation ? (
          <VideoView
            analysisId={presentation.analysisId}
            coachMessages={coachMessages}
            currentTimeMs={playheadMs}
            jumpTarget={jumpTarget}
            onCurrentTimeChange={setPlayheadMs}
            presentation={presentation}
          />
        ) : null}
      </div>
    </section>
  );
}

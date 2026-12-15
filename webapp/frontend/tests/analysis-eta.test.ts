import assert from "node:assert/strict";
import { test } from "node:test";

import { computeAnalysisEtaSeconds } from "@/lib/contracts";
import type { SessionListItem } from "@/lib/types";

type EtaSample = Pick<SessionListItem, "status" | "created_at" | "started_at" | "finished_at" | "analysis_type">;

function session(overrides: Partial<EtaSample> = {}): EtaSample {
  // Relative date within the freshness threshold (14 days): yesterday.
  const created = new Date(Date.now() - 24 * 3600_000);
  return {
    status: "done",
    created_at: created.toISOString(),
    finished_at: new Date(created.getTime() + 40_000).toISOString(),
    analysis_type: "static_clicking",
    ...overrides,
  };
}

test("computeAnalysisEtaSeconds uses started_at when available", () => {
  // Analysis that ran 30 seconds after queuing for 8 hours: ETA should be based on 30 seconds, not 8 hours.
  const started = new Date(Date.now() - 8 * 3600_000);
  const created = new Date(started.getTime() - 8 * 3600_000);
  const eta = computeAnalysisEtaSeconds([
    session({
      created_at: created.toISOString(),
      started_at: started.toISOString(),
      finished_at: new Date(started.getTime() + 30_000).toISOString(),
    }),
  ]);
  assert.equal(eta, 30);
});

test("computeAnalysisEtaSeconds falls back to created_at without started_at", () => {
  const eta = computeAnalysisEtaSeconds([session()]);
  // A 40-second sample rounds up to the 5-second bucket.
  assert.equal(eta, 40);
});

test("computeAnalysisEtaSeconds drops queue-distorted and non-done samples", () => {
  // Old session with no started_at that queued for 8 hours: sample is distorted and must be filtered; running sessions are not counted.
  const created = new Date(Date.now() - 16 * 3600_000);
  const eta = computeAnalysisEtaSeconds([
    session({
      created_at: created.toISOString(),
      finished_at: new Date(created.getTime() + 8 * 3600_000).toISOString(),
    }),
    session({ status: "running", finished_at: new Date().toISOString() }),
    session(),
  ]);
  assert.equal(eta, 40);
});

test("computeAnalysisEtaSeconds returns null without usable samples", () => {
  assert.equal(computeAnalysisEtaSeconds([]), null);
  assert.equal(
    computeAnalysisEtaSeconds([session({ finished_at: undefined })]),
    null,
  );
});

test("computeAnalysisEtaSeconds takes the median and rounds up to 5 seconds", () => {
  const mk = (seconds: number) => session({
    created_at: new Date(Date.now() - 3600_000).toISOString(),
    finished_at: new Date(Date.now() - 3600_000 + seconds * 1000).toISOString(),
  });
  const eta = computeAnalysisEtaSeconds([mk(20), mk(42), mk(300)]);
  // Median 42 → 45-second bucket.
  assert.equal(eta, 45);
});

test("computeAnalysisEtaSeconds buckets by analysis_type when enough same-type samples exist (Diandian 09-08)", () => {
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const mk = (seconds: number, analysis_type: string) => session({
    created_at: hourAgo,
    finished_at: new Date(Date.parse(hourAgo) + seconds * 1000).toISOString(),
    analysis_type,
  });
  // 3 clicking-type samples (median 15s), 3 flick-type samples (median 130s):
  // Current analysis is flick → use the flick bucket, not the global median dragged down by clicking samples.
  const sessions = [
    mk(12, "dynamic_clicking"), mk(14, "static_clicking"), mk(15, "static_clicking"), mk(18, "static_clicking"),
    mk(120, "flicking"), mk(130, "flicking"), mk(140, "flicking"),
  ];
  const flickingEta = computeAnalysisEtaSeconds(sessions, { currentAnalysisType: "flicking" });
  assert.equal(flickingEta, 130);
  const clickingEta = computeAnalysisEtaSeconds(sessions, { currentAnalysisType: "static_clicking" });
  assert.equal(clickingEta, 15);
  // Fall back to the global median when same-type samples are insufficient (<3).
  const fallback = computeAnalysisEtaSeconds([
    mk(12, "dynamic_clicking"), mk(15, "static_clicking"), mk(18, "static_clicking"), mk(130, "flicking"),
  ], { currentAnalysisType: "flicking" });
  // Global median 17 → 20-second bucket.
  assert.equal(fallback, 20);
});

test("computeAnalysisEtaSeconds ignores samples older than the freshness window", () => {
  // Samples from 15 days ago no longer support the estimate: better to show nothing than a misleading number.
  const stale = new Date(Date.now() - 15 * 24 * 3600_000);
  const eta = computeAnalysisEtaSeconds([
    session({
      created_at: stale.toISOString(),
      finished_at: new Date(stale.getTime() + 40_000).toISOString(),
    }),
  ]);
  assert.equal(eta, null);
  // Fresh samples participate as usual.
  const mixed = computeAnalysisEtaSeconds([
    session({
      created_at: stale.toISOString(),
      finished_at: new Date(stale.getTime() + 40_000).toISOString(),
    }),
    session(),
  ]);
  assert.equal(mixed, 40);
});

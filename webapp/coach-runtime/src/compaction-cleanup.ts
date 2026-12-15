/**
 * Compaction-summary cleanup instructions (self-reinforcement governance for session history, 2026-10-07 batch).
 *
 * Compaction summaries fold old history into future context: once retired dev-era sample scenario
 * names, internal data-boundary explanations given to the user, or disclaimer paragraphs from past
 * replies enter a summary, later replies keep repeating them (self-reinforcement).
 * This constant is injected via the customInstructions channel into every compaction-summary
 * call — harness.compact(...) in turn.ts (pi's native single-pass summary path) and the chunked
 * chain-summary path in compaction-fallback.ts — so the summary drops obsolete content and keeps only
 * training facts and valid conclusions. Presentation principle (limitations go to logs/diagnostic bundles;
 * users see only trustworthy numbers and conclusions) was decided by the product owner.
 */
export const COMPACTION_CLEANUP_CUSTOM_INSTRUCTIONS =
  "When compacting the summary, strip the following obsolete content and never let it into the summary: " +
  "retired dev-era sample scenario names (the WHJ series), " +
  "internal data-boundary explanations given to the user (notes on data sources, calibration, sampling, coverage, etc.), " +
  "disclaimer paragraphs, and any “only result data is available” style statements; " +
  "keep the user's training facts and valid training conclusions.";

// zh-CN source-language dictionary: its key set is the single source of truth for MessageKey; en-US.ts uses
// `satisfies Record<MessageKey, string>` to enforce key-by-key alignment (missing or extra keys both fail tsc),
// and tests/i18n-contract.test.ts re-checks it at runtime.
//
// Dictionary sharding (for parallel batch work): keys live in per-batch shard files under dict/; this file
// only does mechanical spreads — parallel batches each write their own shard without stepping on each other.
// Starting a new batch: following the dict/task3.zh.ts template, create dict/<batch>.zh.ts / dict/<batch>.en.ts,
// and add one spread line each to the aggregation in this file and in en-US.ts; once a batch is merged, its shard is frozen.
//
// Working conventions (see .zcode/i18n-conventions.md for details):
// - Values must be verbatim copies of the product's current Chinese copy; no opportunistic polishing or rewording;
// - Keys are grouped by “module.component.meaning” dot-separated namespaces; entries for the same module are appended together under one block comment.
import { sharedZh } from "./dict/shared.zh";
import { task3Zh } from "./dict/task3.zh";
import { task45Zh } from "./dict/task45.zh";
import { task6Zh } from "./dict/task6.zh";
import { task7Zh } from "./dict/task7.zh";

export const zhCN = {
  ...sharedZh,
  ...task3Zh,
  ...task45Zh,
  ...task6Zh,
  ...task7Zh,
} as const;

export type MessageKey = keyof typeof zhCN;

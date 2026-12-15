// en-US dictionary: `satisfies` makes tsc enforce that this table has exactly the same key set as zh-CN (missing or extra keys are both
// compile errors). For the sharding mechanism see the header comment in zh-CN.ts: keys live in the dict/ shards; this file only does mechanical
// spreading and key-set validation.
// Translation conventions: see .zcode/i18n-conventions.md: natural, concise product English; buttons use verb phrases;
// amounts/units/time formats follow the style of the source strings.
import type { MessageKey } from "./zh-CN";
import { sharedEn } from "./dict/shared.en";
import { task3En } from "./dict/task3.en";
import { task45En } from "./dict/task45.en";
import { task6En } from "./dict/task6.en";
import { task7En } from "./dict/task7.en";

export const enUS = {
  ...sharedEn,
  ...task3En,
  ...task45En,
  ...task6En,
  ...task7En,
} satisfies Record<MessageKey, string>;

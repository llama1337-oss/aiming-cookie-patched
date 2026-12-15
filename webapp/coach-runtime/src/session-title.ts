// Coach session auto-titling (route B, signed off by Diandian 0910): after a successful run, fire-and-forget
// one cheap LLM call that generates a short title of <=24 chars and writes it to meta.title. Call shape copied from pi
// compaction's "standalone request" precedent (does not write prompt cache); industry consensus (LibreChat /
// open-webui): auto-title a session only once, short timeout, on failure silently fall back to first-sentence truncation,
// a user's manual title (title_source="user") is never overwritten.
import { readConversationMeta, writeConversationMeta } from "./session-repo.ts";
import type { ResolvedProviderModel } from "./provider-models.ts";

/** Cheap, fast tier dedicated to titles; falls back to the main session model if the provider has no such id. */
const TITLE_MODEL_ID = "deepseek-v4.1-flash";
const TITLE_TIMEOUT_MS = 8000;
const TITLE_MAX_TOKENS = 32;
/** Chinese truncates by character; English gets a looser budget of the same magnitude (24 Chinese chars for ~6 words ≈ 48 English characters). */
const TITLE_MAX_CHARS_ZH = 24;
const TITLE_MAX_CHARS_EN = 48;

/**
 * Title language follows the trainee's message: contains Chinese characters → Chinese title, otherwise English title. Same decision
 * philosophy as the Coach language (follow the message), but here it is decided deterministically rather than left to the model. Titles are a short-output task,
 * and the model gets pulled by the system prompt's language (under the old all-Chinese prompt, English-speaking trainees also got
 * Chinese titles), so the output language must be specified explicitly, paired with a prompt in the same language.
 */
function titleLanguageOf(userText: string): "zh" | "en" {
  return /[\u4e00-\u9fff]/.test(userText) ? "zh" : "en";
}

const TITLE_SYSTEM_PROMPTS: Record<"zh" | "en", string> = {
  zh:
    "You are a session title generator. Given the opening of a conversation between a training coach and a student, output a short title. " +
    "Requirements: at most 12 characters, a noun phrase; use the main language of the conversation; no quotes, periods, emoji, " +
    "or prefixes such as “About” or “Conversation”; summarize the core topic, accuracy first; output only the title itself.",
  en:
    "You are a session title generator. Given the opening of a conversation between a training coach and a student, output a short title. " +
    "Requirements: at most 6 words, a noun phrase; write the title in English; no quotes, periods, emoji, or prefixes like \"About\"/\"Conversation\"; " +
    "summarize the core topic, prefer accuracy; output only the title itself.",
};

export type SessionTitleProviders = {
  models: ResolvedProviderModel["models"];
  fallbackModel: ResolvedProviderModel["model"];
};

/** Clean the model output: take the first line, strip quotes/brackets and prefixes, strip trailing punctuation, truncate; give up on empty results. */
export function sanitizeSessionTitle(raw: string, maxChars: number = TITLE_MAX_CHARS_ZH): string | null {
  const firstLine = raw.trim().split(/\r?\n/, 1)[0] ?? "";
  const cleaned = firstLine
    // Stream-corruption fingerprints (runs of █/U+FFFD) must not enter the title: strip them first; if nothing remains, use the existing empty-result give-up path.
    .replace(/[\u2588\uFFFD]/g, "")
    .replace(/^[「『"'《<（(【[]+/, "")
    .replace(/[」』"'》>）)】\]]+$/, "")
    .replace(/^(?:关于|对话|标题|About|Conversation|Title)\s*[:：]?\s*/i, "")
    .replace(/[。．.!！?？～~、;；]+$/, "")
    .trim();
  // Over-budget truncation: English backs off to a word boundary (no half words); Chinese has no spaces and is unaffected.
  const truncated =
    cleaned.length > maxChars ? cleaned.slice(0, maxChars).replace(/\s+\S*$/, "").trim() : cleaned;
  return truncated || null;
}

function outcomeText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) =>
        block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
          ? (block as { text: string }).text
          : "",
      )
      .join("");
  }
  return "";
}

/**
 * Auto-titling entry point after a successful run. Any failure is silently swallowed (the sidebar keeps showing the first-sentence truncation
 * fallback title); failures do not write title_source, so the next successful run naturally retries. The caller
 * fires and forgets; this never blocks the run's terminal state.
 */
export async function maybeAutoTitleSession(
  threadId: number,
  userText: string,
  replyText: string,
  providers: SessionTitleProviders,
): Promise<void> {
  try {
    const meta = readConversationMeta(threadId);
    // Guard: manual titles are never overwritten; auto-titling happens only once.
    if (meta.title_source === "user" || meta.title_source === "auto") return;
    if (!userText.trim()) return;

    const titleModel =
      providers.models.getModels().find((candidate) => candidate.id === TITLE_MODEL_ID) ??
      providers.fallbackModel;
    if (!(await providers.models.getAuth(titleModel))) return;

    // Title language follows the trainee's message (same philosophy as the Coach language); prompt and labels share the language,
    // so the model is not pulled off by the prompt language.
    const lang = titleLanguageOf(userText);
    const labels = lang === "zh"
      ? { user: "Student", coach: "Coach", title: "Title" }
      : { user: "Student", coach: "Coach", title: "Title" };
    const userPrompt =
      `${labels.user}: ${userText.slice(0, 600)}\n${labels.coach}: ${replyText.slice(0, 400)}\n\n${labels.title}:`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TITLE_TIMEOUT_MS);
    timer.unref?.();
    let raw = "";
    try {
      const stream = providers.models.streamSimple(
        titleModel,
        {
          systemPrompt: TITLE_SYSTEM_PROMPTS[lang],
          messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }],
        },
        { signal: controller.signal, maxTokens: TITLE_MAX_TOKENS },
      );
      const outcome = (await stream.result()) as {
        content?: unknown;
        stopReason?: string;
        errorMessage?: string;
      };
      if (outcome.stopReason === "aborted" || outcome.stopReason === "error") return;
      raw = outcomeText(outcome.content);
    } finally {
      clearTimeout(timer);
    }

    const title = sanitizeSessionTitle(raw, lang === "en" ? TITLE_MAX_CHARS_EN : TITLE_MAX_CHARS_ZH);
    if (!title) return;

    const latest = readConversationMeta(threadId);
    // Double check: the user may have renamed manually during generation (or a title already exists); must not overwrite.
    if (latest.title_source) return;
    latest.title = title;
    latest.title_source = "auto";
    latest.updated_at = new Date().toISOString();
    writeConversationMeta(threadId, latest);
  } catch {
    // Silent: titling is a nice-to-have; no exception may affect the main chat path.
  }
}

import type { ReactNode } from "react";

import { useT, type MessageKey } from "@/lib/i18n";
import { Badge } from "@/ui/primitives";

export function PageHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <header className="task3-page-heading">
      <div>
        {eyebrow ? <div className="task3-eyebrow">{eyebrow}</div> : null}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions ? <div className="task3-page-actions">{actions}</div> : null}
    </header>
  );
}

// i18n batch 2: entries with the same code and value as history.status.* share keys (the dictionary is the single source of truth),
// only the two values “partially usable / aligned” have no existing key; they live under analysis.evidence.*.
const EVIDENCE_KEYS: Record<string, MessageKey> = {
  available: "history.status.available",
  attached: "history.status.attached",
  partial: "analysis.evidence.partial",
  missing: "history.status.missing",
  unavailable: "history.status.sourceUnavailable",
  not_present: "history.status.notPresent",
  unsupported: "history.status.unsupported",
  aligned: "analysis.evidence.aligned",
  failed: "history.status.failed",
};

export function EvidenceChip({
  label,
  state,
  text,
}: {
  label: string;
  state: string | undefined;
  text?: string;
}) {
  const t = useT();
  const normalized = state ?? "missing";
  const ok = normalized === "available" || normalized === "attached" || normalized === "aligned";
  const part = normalized === "partial";
  const tone = ok ? "ok" : part ? "part" : "bad";
  const icon = ok ? "✓" : part ? "!" : "✕";
  const fallbackKey = EVIDENCE_KEYS[normalized];
  const displayText = text ? text : ok ? label : fallbackKey ? t(fallbackKey) : normalized;
  return (
    <span className={`task3-evidence-chip task3-evidence-chip--${tone}`}>
      <i aria-hidden="true">{icon}</i>
      <span>{displayText}</span>
    </span>
  );
}

export function PreviewBadge() {
  const t = useT();
  return <Badge className="task3-preview-badge">{t("analysis.badge.preview")}</Badge>;
}

// The three analysis modes use the same words as analysis.input.* in contracts and share keys; unknown modes get their own key.
const MODE_LABEL_KEYS: Record<string, MessageKey> = {
  multimodal: "analysis.input.multimodal",
  input_native: "analysis.input.native",
  video_fallback: "analysis.input.videoFallback",
};

export function ModeBadge({ mode }: { mode: string | null | undefined }) {
  const t = useT();
  const key = MODE_LABEL_KEYS[mode ?? ""];
  return <Badge className="task3-mode-badge">{key ? t(key) : (mode ?? t("analysis.mode.unknown"))}</Badge>;
}

"use client";

import { openExternalUrl } from "@/lib/desktop";
import { useT, type MessageKey } from "@/lib/i18n";
import { Button } from "@/ui/primitives";
import {
  CHANGELOG_URL,
  splitReleaseItemText,
  visibleReleaseItems,
  type ReleaseNoticeEntry,
  type ReleaseNoticeItemType,
} from "@/lib/release-notice";

// Release notice card in the bottom-right corner (wireframe v2 approved 0924; layout follows
// .zcode/wireframes/release-announce-2026-09-24.html view A): kicker + title +
// tagged entry list + “Got it” primary button + “View full changelog” text button.
// Entry content comes from the shared changelog (consumes only the zh field), max 3 entries; the rest are viewed via external link.
const TYPE_LABEL_KEYS: Record<ReleaseNoticeItemType, MessageKey> = {
  new: "release.notice.tagNew",
  imp: "release.notice.tagImp",
  fix: "release.notice.tagFix",
};

export function ReleaseNoticeCard({
  entry,
  onDismiss,
}: {
  entry: ReleaseNoticeEntry;
  onDismiss: () => void;
}) {
  const t = useT();
  const items = visibleReleaseItems(entry.items);
  return (
    <div aria-label={t("release.notice.ariaLabel")} className="task3-release-notice" role="dialog">
      <div className="task3-release-notice-head">
        <p className="task3-release-notice-kicker">{t("release.notice.kicker", { version: entry.version })}</p>
        <p className="task3-release-notice-title">{t("release.notice.title")}</p>
      </div>
      <ul className="task3-release-notice-list">
        {items.map((item, index) => {
          const text = splitReleaseItemText(item.zh);
          return (
            <li className="task3-release-notice-item" key={`${item.type}-${index}`}>
              <span className="task3-release-notice-tag" data-type={item.type}>
                {t(TYPE_LABEL_KEYS[item.type])}
              </span>
              <p>
                {text.main}
                {text.sub ? <small>{text.sub}</small> : null}
              </p>
            </li>
          );
        })}
      </ul>
      <div className="task3-release-notice-foot">
        <Button onClick={onDismiss} variant="primary">
          {t("release.notice.dismiss")}
        </Button>
        <button
          className="task3-release-notice-link"
          onClick={() => void openExternalUrl(CHANGELOG_URL)}
          type="button"
        >
          {t("release.notice.fullLog")}
        </button>
      </div>
    </div>
  );
}

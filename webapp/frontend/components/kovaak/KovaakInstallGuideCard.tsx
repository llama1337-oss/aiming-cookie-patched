import { useT } from "@/lib/i18n";
import { KOVAAK_STEAM_URL } from "@/lib/kovaak-install-guide";
import { Notice } from "@/ui/primitives";

/**
 * “KovaaK's not detected” guide card (1002 option A): fixes a main-screen
 * leak for new users without KovaaK — explains that analysis depends on KovaaK training data, with a Steam store link and small print
 * about manually specifying the directory. Show/hide is handled by the check and hook in
 * lib/kovaak-install-guide; this component only renders.
 *
 * Two variants matching the host page's empty-state style:
 * - `hero` (default): Coach home empty state, task6-kovaak-guide wireframe card (task6.css);
 * - `notice`: History empty state, reuses the global Notice primitive (consistent with other notices on that page).
 */
export function KovaakInstallGuideCard({ variant = "hero" }: { variant?: "hero" | "notice" }) {
  const t = useT();
  const body = (
    <>
      <p>
        {t("kovaak.guide.body")}{" "}
        <a href={KOVAAK_STEAM_URL} rel="noreferrer" target="_blank">
          {t("kovaak.guide.storeLink")}
        </a>
      </p>
      <p className="kovaak-install-guide-hint">{t("kovaak.guide.hint")}</p>
    </>
  );
  if (variant === "notice") {
    return (
      <Notice title={t("kovaak.guide.title")} tone="info">
        {body}
      </Notice>
    );
  }
  return (
    <aside className="task6-kovaak-guide">
      <strong>{t("kovaak.guide.title")}</strong>
      {body}
    </aside>
  );
}

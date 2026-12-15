"use client";

/**
 * Aiming Cookie membership tier — shared UI fragments (②/②b/④/⑧/⑨ are reused in both AppleShell and CoachPanel,
 * so they are extracted into one place; all copy is taken verbatim from `design/member-pay/wireframes.html` v3.3).
 *
 * Monetization red lines (iron rules ②③④): this file contains no login form, plan selection, payment entry or price;
 * ④/⑨ only state facts + point the way (bottom-left account / Settings), zero upgrade buttons, zero amounts.
 */

import { MEMBER_COPY, formatMemberDate } from "@/lib/member";
import { useT } from "@/lib/i18n";
import type { MemberMe } from "@/lib/types";

/**
 * ⑨ two subscription-expired states / ⑧ payment failure: inline banner shared by the Coach page and the main area.
 * One-time and dismissible (✕); once dismissed it does not reappear this round (the state persists in the bottom-left chip).
 */
export function MemberNotice({
  tone,
  onDismiss,
  children,
}: {
  tone: "warn" | "error";
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="task3-member-notice" data-tone={tone} role="status">
      <span className="task3-member-notice-text">{children}</span>
      <button
        aria-label={t("member.notice.closeAria")}
        className="task3-member-notice-close"
        onClick={onDismiss}
        type="button"
      >
        ✕
      </button>
    </div>
  );
}

/**
 * ⑨/⑧ banner derivation: returns the single banner to show now, by priority (null if none).
 *
 * Per the wireframes: subscription expired but top-up pack remains → ⑨ left (yellow, extension); both pools empty → ⑨ right (red);
 * payment failed → ⑧ (yellow). Banners are one-time and dismissible.
 */
export type MemberNoticeKey = "dunning" | "booster" | "lost";

export function memberNotice(me: MemberMe | null): MemberNoticeKey | null {
  if (!me) return null;
  if (me.status === "expired" || me.status === "refunded" || (!me.member && me.status !== "none")) {
    return (me.pools.boost?.remaining ?? 0) > 0 ? "booster" : "lost";
  }
  if (me.dunning) return "dunning";
  return null;
}

/** Banner copy (verbatim from wireframes; date uses month-day of period_end). */
export function memberNoticeText(key: MemberNoticeKey, me: MemberMe, endDate: string): string {
  if (key === "dunning") return MEMBER_COPY.dunning(endDate);
  if (key === "booster") return MEMBER_COPY.boosterActive(endDate, me.pools.boost?.pct ?? 0);
  return MEMBER_COPY.connectionLost(endDate);
}

/** `period_end` → month-day per the wireframe convention (shared by the banner and the chip). */
export function memberEndDate(me: MemberMe | null): string {
  return formatMemberDate(me?.period_end ?? null);
}

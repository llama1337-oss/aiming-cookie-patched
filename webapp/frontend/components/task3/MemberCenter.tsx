"use client";

/**
 * User center (wireframe ②c, two states) — clicking the account card at the bottom left switches the whole right-hand main area.
 *
 * Navigation matches the training history page: a top “← Back” returns to the chat. Content follows the wireframe strictly:
 * big black remaining-quota bar (single subscription-pool percentage + small top-up pack row = full view of both pools) → Manage subscription/Request refund
 * → top-up pack purchase card (grayed out while balance remains) → usage records card → account card (sign-out explains both destinations).
 *
 * Monetization red line: this page shows no price tier selection and no upgrade button; “Manage subscription / Request refund /
 * Buy top-up pack” always open the system browser (iron rule ①: no payment UI inside the client).
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { getCoachUsageRecords, logoutMemberAccount, type CoachUsageRecordsResponse } from "@/lib/api";
import { openExternalUrl } from "@/lib/desktop";
import { useLocale, useT } from "@/lib/i18n";
import { ACCOUNTS_BASE_URL } from "@/lib/infra-urls";
import { notifyMemberStateChanged } from "@/lib/member-state";
import { MEMBER_COPY, formatMemberDate, isRecurring, planLabel } from "@/lib/member";
import { cacheHitRate, formatTokenCount, formatUsageTime, usageNumbers } from "@/lib/member-usage";
import { parseTrialState } from "@/lib/trial";
import type { MemberMe } from "@/lib/types";
import { IconChevronDown, IconChevronLeft } from "@/ui/icons";
import { Button, IconButton, Notice } from "@/ui/primitives";
import { startWindowDraggingOnBackground } from "@/components/task3/TauriWindowControls";

/** Account center URL (contract §7.1-12; ②c's “Manage subscription / Request refund” both go here). Domain injected at build time. */
const ACCOUNT_CENTER_URL = `${ACCOUNTS_BASE_URL}/account`;
const ACCOUNT_BILLING_URL = `${ACCOUNTS_BASE_URL}/account/billing`;
const PAY_BOOSTER_URL = `${ACCOUNTS_BASE_URL}/pay#booster`;
const PAY_URL = `${ACCOUNTS_BASE_URL}/pay`;

/** Usage records show the first 5 entries by default (more via “Show more”; the server returns at most 200). */
const USAGE_VISIBLE_ROWS = 5;

/**
 * Usage records card (user center wireframe): per-call details of local Coach AI calls + monthly summary.
 *
 * Data source = sidecar GET /v1/usage/records (model/provider/usage carried by assistant messages in Pi session JSONL,
 * read purely locally, no server dependency). Fetch on mount, abort on unmount;
 * on fetch failure the whole card is not rendered (fail-soft — the browser mock environment has no sidecar, so no error is shown).
 */
function MemberUsageCard() {
  const t = useT();
  const { locale } = useLocale();
  const [data, setData] = useState<CoachUsageRecordsResponse | null>(null);
  // Not resetting expanded on data refresh is intentional: this card fetches once on mount (no refresh/retry path);
  // revisit if refresh logic is added (with expanded=true and fewer than 5 new entries, the button disappears).
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getCoachUsageRecords({ limit: 50, signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch(() => {
        // fail-soft: do not render the card.
      });
    return () => controller.abort();
  }, []);

  if (!data) return null;
  const month = data.month;
  // Hit rate uses the same convention as the sidecar (cache_read/(input+cache_read), zero denominator → null);
  // recompute with the local helper so the chip matches the server summary exactly.
  const hitRate = cacheHitRate(month.input_tokens, month.cache_read_tokens);
  // The current month comes from the server key ("2026-09"); it is only used for the "month N" wording in the zh copy.
  const monthNumber = Number(month.key.slice(5)) || 0;
  const now = new Date();
  const visible = expanded ? data.records : data.records.slice(0, USAGE_VISIBLE_ROWS);

  return (
    <section className="task3-member-usage-card">
      <div className="task3-member-usage-head">
        <strong>{t("member.center.usage.title")}</strong>
        <span>{t("member.center.usage.monthCount", { count: month.count, month: monthNumber })}</span>
      </div>
      <div className="task3-member-usage-chips">
        <span className="task3-member-usage-chip">
          {t("member.center.usage.statInput", { tokens: formatTokenCount(month.input_tokens) })}
        </span>
        <span className="task3-member-usage-chip">
          {t("member.center.usage.statOutput", { tokens: formatTokenCount(month.output_tokens) })}
        </span>
        <span className="task3-member-usage-chip">
          {t("member.center.usage.statCacheHit", { rate: hitRate ?? 0 })}
        </span>
      </div>
      {data.records.length === 0 ? (
        <p className="task3-member-usage-empty">{t("member.center.usage.empty")}</p>
      ) : (
        <>
          <ul className="task3-member-usage-list">
            {visible.map((record, index) => {
              const numbers = usageNumbers(record);
              return (
                <li className="task3-member-usage-row" key={`${record.session_id}-${record.timestamp}-${index}`}>
                  <span className="task3-member-usage-time">{formatUsageTime(record.timestamp, now, locale)}</span>
                  <span className="task3-member-usage-session">
                    {record.session_title ?? t("member.center.usage.untitled")}
                  </span>
                  <span className="task3-member-usage-model">{record.model ?? "—"}</span>
                  <span className="task3-member-usage-tokens">
                    {t("member.center.usage.rowTokens", {
                      input: formatTokenCount(numbers.input),
                      output: formatTokenCount(numbers.output),
                      cache: formatTokenCount(numbers.cacheRead),
                    })}
                  </span>
                </li>
              );
            })}
          </ul>
          {data.records.length > USAGE_VISIBLE_ROWS ? (
            <button
              className="task3-member-usage-toggle"
              onClick={() => setExpanded((current) => !current)}
              type="button"
            >
              {expanded ? t("member.center.usage.less") : t("member.center.usage.more")}
              <IconChevronDown className={expanded ? "task3-member-usage-toggle-icon is-open" : "task3-member-usage-toggle-icon"} />
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

export function MemberCenter({
  me,
  resolved = true,
  onLogout,
}: {
  me: MemberMe | null;
  /** Server has given a definitive answer; false + me=null = loading, show fetching state instead of the “not signed in” prompt (Diandian 0928). */
  resolved?: boolean;
  /** Callback after sign-out completes (AppShell refreshes Provider capability state). */
  onLogout?: () => Promise<void> | void;
}) {
  const router = useRouter();
  const t = useT();
  const [loggingOut, setLoggingOut] = useState(false);
  const [message, setMessage] = useState("");

  const goBilling = useCallback(() => {
    void openExternalUrl(ACCOUNT_BILLING_URL);
  }, []);

  const handleLogout = useCallback(async () => {
    setLoggingOut(true);
    setMessage("");
    try {
      const result = await logoutMemberAccount();
      // Broadcast to all useMemberState (including the bottom-left chip) to refetch immediately.
      notifyMemberStateChanged();
      await onLogout?.();
      // ④b: do not send back to Onboarding — if BYOK exists, switch to it automatically and continue; otherwise enter the main UI as usual,
      // with Coach grayed out showing guidance. This only returns to the chat page after sign-out.
      if (result.fallback_profile_id === null) {
        setMessage(MEMBER_COPY.noProvider);
      }
      router.push("/");
    } catch {
      setMessage(t("member.center.logoutFailed"));
    } finally {
      setLoggingOut(false);
    }
  }, [onLogout, router, t]);

  const plan = planLabel(me?.plan ?? null);
  // Subscription form: Stripe recurring monthly, or one-time monthly purchase (the actual sales form since 0929).
  // Old Worker responses missing the field fall back to recurring monthly (isRecurring).
  const recurring = isRecurring(me);
  // Three subscription states (wireframe ②c's two states + ⑨'s expired state): active / canceled but not expired / ended.
  const ended = me !== null && (me.status === "expired" || me.status === "refunded");
  const canceled = me?.cancel_at_period_end === true || me?.status === "canceled";
  // Signed in but never subscribed (status=none): not a member state; use the unsubscribed card (same action as ①b state 1).
  const unsubscribed = me !== null && !me.member && me.status === "none";
  const subPct = me?.pools.sub?.pct ?? 0;
  const boostPct = me?.pools.boost?.pct ?? 0;
  const boostRemaining = me?.pools.boost?.remaining ?? 0;
  const endDate = formatMemberDate(me?.period_end ?? null);
  // AC verification gate trial card (lenient parsing, missing = not rendered; verified = “Verified ✓ can subscribe”).
  const trial = parseTrialState(me);

  return (
    <div className="task3-member-center">
      <div className="task3-member-center-head" onMouseDown={startWindowDraggingOnBackground}>
        <div className="task3-member-center-head-inner">
          <IconButton label={t("member.center.backToChat")} onClick={() => router.push("/")} size="compact" title={t("member.center.backToChat")}>
            <IconChevronLeft />
          </IconButton>
          <strong>{MEMBER_COPY.centerTitle}</strong>
        </div>
      </div>

      <div className="task3-member-center-body">
        {me && unsubscribed ? (
          <>
            {trial ? (
              <div className="task3-member-card-row" data-trial-verified={trial.verified || undefined}>
                <div>
                  <strong>{t("trial.center.title")}</strong>
                  <p>
                    {trial.verified
                      ? t("trial.center.verified")
                      : t("trial.center.remaining", { analyses: trial.analysesRemaining, questions: trial.questionsRemaining })}
                  </p>
                  <p>{trial.verified ? t("trial.center.verifiedHint") : t("trial.center.hint")}</p>
                </div>
              </div>
            ) : null}
            <div className="task3-member-card-row">
              <div>
                <strong>{MEMBER_COPY.notSubscribedTitle}</strong>
                <p>{MEMBER_COPY.notSubscribedCenterBody}</p>
              </div>
              <Button onClick={() => void openExternalUrl(PAY_URL)} size="compact" variant="primary">
                {MEMBER_COPY.openSubscribePage}
              </Button>
            </div>
            {/* The unsubscribed branch also renders the usage records card: the data is purely local call details, unrelated to subscription state
               (0928 real-device test: Diandian's current account is unsubscribed; putting it only in the member branch would hide the whole card). */}
            <MemberUsageCard />
          </>
        ) : me ? (
          <>
            <div className="task3-member-hero">
              <div className="task3-member-hero-head">
                <strong>
                  {ended
                    ? MEMBER_COPY.memberEnded(plan)
                    : canceled ? MEMBER_COPY.memberCanceled(plan) : MEMBER_COPY.memberActive(plan)}
                </strong>
                <span>
                  {ended
                    ? MEMBER_COPY.endedAt(endDate)
                    : canceled
                      ? MEMBER_COPY.usableUntil(endDate)
                      : recurring
                        ? null
                        : MEMBER_COPY.expiresOn(endDate)}
                </span>
              </div>
              <div className="task3-member-hero-bar">
                <i style={{ width: `${Math.max(0, Math.min(100, subPct))}%` }} />
              </div>
              <div className="task3-member-hero-values">
                <b>{MEMBER_COPY.remainPrefix} {subPct}%</b>
                <span>
                  {ended
                    ? MEMBER_COPY.cycleEnded
                    : canceled
                      ? MEMBER_COPY.cycleStillUsable(endDate)
                      : recurring
                        ? null
                        : MEMBER_COPY.quotaPerCycleOnce}
                </span>
              </div>
              {boostRemaining > 0 ? (
                <div className="task3-member-hero-booster">
                  <span>{MEMBER_COPY.boosterRow}</span>
                  <span>
                    <span aria-hidden="true" className="task3-member-hero-mini">
                      <i style={{ width: `${Math.max(0, Math.min(100, boostPct))}%` }} />
                    </span>
                    {MEMBER_COPY.boosterRemain(boostPct)}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="task3-member-actions">
              <Button onClick={() => (ended ? void openExternalUrl(PAY_URL) : goBilling())} variant="primary">
                {ended
                  ? MEMBER_COPY.resubscribe
                  : canceled
                    ? MEMBER_COPY.resumeSubscription
                    : recurring
                      ? MEMBER_COPY.manageSubscription
                      : MEMBER_COPY.renewOrRepurchase}
              </Button>
              <Button onClick={goBilling} variant="secondary">{MEMBER_COPY.requestRefund}</Button>
            </div>
            {ended ? (
              <p className="task3-member-hint">{MEMBER_COPY.resubscribeHint}</p>
            ) : null}

            <div className="task3-member-card-row">
              <div>
                <strong>{MEMBER_COPY.boosterBuy}</strong>
                <p>{MEMBER_COPY.boosterBuyBody}</p>
              </div>
              {me.boost_buyable ? (
                <Button onClick={() => void openExternalUrl(PAY_BOOSTER_URL)} size="compact" variant="secondary">
                  {t("member.center.boosterBuyAction")}
                </Button>
              ) : (
                <span className="task3-member-disabled" aria-disabled="true">{MEMBER_COPY.boosterBuyDisabled}</span>
              )}
            </div>

            <MemberUsageCard />

            <div className="task3-member-account-card">
              <div className="task3-member-account-main">
                <strong>{MEMBER_COPY.accountCard}</strong>
                <div className="task3-member-account-row">
                  <span>{MEMBER_COPY.accountEmail}</span>
                  <span>{me.user.email}</span>
                </div>
                <div className="task3-member-account-row">
                  <span>{MEMBER_COPY.accountPlan}</span>
                  <span>
                    {ended
                      ? MEMBER_COPY.planEnded(plan)
                      : canceled
                        ? MEMBER_COPY.planEndingHere(plan)
                        : recurring
                          ? MEMBER_COPY.planOngoing(plan)
                          : MEMBER_COPY.planOneTime(plan)}
                  </span>
                </div>
              </div>
              {/* Sign out: secondary button on the right (outlined, error text); the explanatory note spans one full row below the card,
                  so it does not crowd or misalign the left column in narrow panels.
                  Do not send back to Onboarding — auto-switch if BYOK exists, otherwise Coach is grayed out with guidance (④b). */}
              <div className="task3-member-logout-block">
                <Button
                  disabled={loggingOut}
                  onClick={() => void handleLogout()}
                  size="compact"
                  variant="secondary"
                  className="task3-member-logout-button"
                >
                  {MEMBER_COPY.logoutButton}
                </Button>
              </div>
              <p className="task3-member-logout-note">{MEMBER_COPY.logoutNote}</p>
            </div>
          </>
        ) : resolved ? (
          <div className="task3-member-empty">
            <p>{t("member.center.emptyBody")}</p>
            <Button onClick={() => router.push("/settings")} variant="secondary">{t("member.center.openSettings")}</Button>
          </div>
        ) : (
          <div className="task3-member-empty">
            <p>{t("member.center.loading")}</p>
          </div>
        )}
        {message ? <Notice tone="warning">{message}</Notice> : null}
      </div>
    </div>
  );
}

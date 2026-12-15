"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

import { t, useT } from "@/lib/i18n";
import { IconArchive, IconCheck, IconClose, IconHistory, IconPlus, IconSearch, IconSettings, IconTrash } from "@/ui/icons";
import { Button } from "@/ui/primitives";
import { startWindowDraggingOnBackground } from "@/components/task3/TauriWindowControls";

export type SessionRailId = string | number;

export interface SessionRailSession {
  id: SessionRailId;
  kind?: string | null;
  title?: string | null;
  label?: string | null;
  name?: string | null;
  summary?: string | null;
  lastMessage?: string | null;
  lastMessagePreview?: string | null;
  last_message_preview?: string | null;
  scenario?: string | null;
  scenarioName?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  status?: string | null;
  deletedAt?: string | null;
  deleted_at?: string | null;
  archived?: boolean;
  isArchived?: boolean;
}

export interface SessionRailProps {
  sessions: readonly SessionRailSession[];
  currentSessionId?: SessionRailId | null;
  onNewSession?: () => void;
  onSelectSession?: (session: SessionRailSession) => void;
  onHistory?: () => void;
  onSettings?: () => void;
  onSearchChange?: (query: string) => void;
  onArchiveSession?: (session: SessionRailSession) => void;
  onSoftDeleteSession?: (session: SessionRailSession) => void;
  providerStatus?: "ready" | "waiting" | "unavailable" | "loading";
  historyCount?: number | null;
  className?: string;
  /** Bottom-left account card (②/②b): the member/BYOK states are pre-computed by the caller; this component only renders. */
  account?: SessionRailAccount | null;
  onAccountClick?: () => void;
  accountSelected?: boolean;
}

/**
 * The two states of the bottom-left account card (wireframe ②b: just two states — member / BYOK; no local engine).
 * Top line = identity (email / sign-in entry), bottom line = engine line; BYOK does not show the model name.
 */
export interface SessionRailAccount {
  /** "member" | "byok"; null means signed out and not configured (④b right state). */
  kind: "member" | "byok" | "none";
  email: string | null;
  /** Member's single-entry percentage of the current pool; null for non-members. */
  pct: number | null;
  /** Engine line copy (BYOK shows the selected provider name + status). */
  engine: string | null;
  /** Status line copy (e.g. the member's “Standard · 62% remaining”). */
  status: string | null;
  /** Warning color for non-renewing states (subscription expired, etc.). */
  tone: "default" | "warn" | "error";
  /** Value supplied when the “Resubscribe ›” entry should be shown. */
  relink: boolean;
}

/**
 * “New chat” sentinel title (decoupled in i18n batch 1): AppShell creating draft sessions and this component
 * detecting the draft state share this one constant for cross-layer matching — it is a stable identifier, not display
 * copy (when batch 5 wires up the dictionary, this constant's value must NOT be translated, or cross-layer matching breaks).
 */
export const NEW_SESSION_TITLE = "New chat";

function sessionTitle(session: SessionRailSession): string {
  const title = session.title?.trim();
  if (title && title !== NEW_SESSION_TITLE) return title;
  const preview = session.lastMessagePreview?.trim() || session.last_message_preview?.trim();
  if (title === NEW_SESSION_TITLE && !preview) return NEW_SESSION_TITLE; // Draft state: no messages yet, keep "New chat"
  return session.label?.trim() || session.name?.trim() || session.summary?.trim()
    || preview || t("coach.rail.untitledSession");
}

function isArchived(session: SessionRailSession): boolean {
  return session.archived ?? session.isArchived ?? (session.status === "archived" || session.status === "deleted" || Boolean(session.deletedAt || session.deleted_at));
}

function sessionTimestamp(session: SessionRailSession): number {
  const value = session.updatedAt || session.updated_at || session.createdAt || session.created_at;
  if (!value) return 0;
  return new Date(value).getTime() || 0;
}

// Sessions without a timestamp (e.g. drafts) count as newest and go first in their group, instead of sinking to "Earlier".
function sessionOrderStamp(session: SessionRailSession): number {
  return sessionTimestamp(session) || Number.MAX_SAFE_INTEGER;
}

// i18n batch 5: time-bucket labels are dictionary keys (MessageKey), resolved via t() at render time (§2c — t() results are not
// frozen at module load, so switching language takes effect immediately).
const SESSION_GROUP_DEFS = [
  { key: "today", labelKey: "coach.rail.group.today" },
  { key: "yesterday", labelKey: "coach.rail.group.yesterday" },
  { key: "week", labelKey: "coach.rail.group.week" },
  { key: "older", labelKey: "coach.rail.group.older" },
] as const;

// By default only the first N entries per group are rendered (decided 0827): the rest go behind a “Show all” toggle at the group's end;
// clicking again after expanding returns to the preview count.
const SESSION_GROUP_PREVIEW_COUNT = 5;

type SessionGroupKey = (typeof SESSION_GROUP_DEFS)[number]["key"];

// Bucket by local calendar-day boundaries; missing timestamps go to "Today". Use calendar days, not fixed 86400 s, to avoid DST drift.
function localDayStart(offsetDays: number): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - offsetDays).getTime();
}

function sessionGroupKey(timestamp: number, dayBounds: readonly [number, number, number]): SessionGroupKey {
  if (!timestamp || timestamp >= dayBounds[0]) return "today";
  if (timestamp >= dayBounds[1]) return "yesterday";
  if (timestamp >= dayBounds[2]) return "week";
  return "older";
}

function sessionDate(session: SessionRailSession): string | null {
  const value = session.updatedAt || session.updated_at || session.createdAt || session.created_at;
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(date);
}

export function SessionRail({
  sessions,
  currentSessionId = null,
  onNewSession,
  onSelectSession,
  onHistory,
  onSettings,
  onSearchChange,
  onArchiveSession,
  onSoftDeleteSession,
  historyCount = null,
  className,
  account = null,
  onAccountClick,
  accountSelected = false,
}: SessionRailProps) {
  const [query, setQuery] = useState("");
  const t = useT();
  const [pendingDeleteId, setPendingDeleteId] = useState<SessionRailId | null>(null);
  // One independent toggle per group, managed in a single record: default (false) = show only the first
  // SESSION_GROUP_PREVIEW_COUNT entries; pure UI state, not involved in data fetching.
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  // Fade at both ends of the list (decided 0910 to match the reference image): fade only when that end still has unscrolled content,
  // and restore solid color at the edge — a static mask would always clip the first/last entries, hence scroll-aware.
  const [edgeFade, setEdgeFade] = useState({ top: false, bottom: false });
  const searchRef = useRef<HTMLInputElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLElement>(null);

  const syncEdgeFade = useRef(() => {
    const el = listRef.current;
    if (!el) return;
    const next = {
      top: el.scrollTop > 1,
      bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1,
    };
    setEdgeFade((prev) => (prev.top === next.top && prev.bottom === next.bottom ? prev : next));
  }).current;

  const visible = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return sessions
      .filter((session) => {
        if (isArchived(session)) return false;
        if (!normalizedQuery) return true;
        return [sessionTitle(session), session.summary, session.lastMessage, session.lastMessagePreview, session.last_message_preview]
          .filter(Boolean)
          .some((value) => value!.toLocaleLowerCase().includes(normalizedQuery));
      })
      .sort((a, b) => sessionOrderStamp(b) - sessionOrderStamp(a));
  }, [query, sessions]);

  // Recompute faded ends after content (session set / search filter / group expansion) or window size changes.
  useEffect(() => {
    syncEdgeFade();
    window.addEventListener("resize", syncEdgeFade);
    return () => window.removeEventListener("resize", syncEdgeFade);
  }, [visible, expandedGroups, syncEdgeFade]);

  // Time groups (Today/Yesterday/Last 7 days/Earlier), keeping only non-empty groups; within a group keep visible's descending order.
  const groups = useMemo(() => {
    const dayBounds: readonly [number, number, number] = [localDayStart(0), localDayStart(1), localDayStart(7)];
    const bucketed = new Map<SessionGroupKey, SessionRailSession[]>(SESSION_GROUP_DEFS.map(({ key }) => [key, []]));
    for (const session of visible) {
      bucketed.get(sessionGroupKey(sessionTimestamp(session), dayBounds))!.push(session);
    }
    return SESSION_GROUP_DEFS
      .map(({ key, labelKey }) => ({ key, labelKey, items: bucketed.get(key)! }))
      .filter((group) => group.items.length > 0);
  }, [visible]);

  const handleSearch = (event: ChangeEvent<HTMLInputElement>) => {
    const nextQuery = event.target.value;
    setQuery(nextQuery);
    onSearchChange?.(nextQuery);
  };

  const railClassName = ["task7-session-rail", className].filter(Boolean).join(" ");
  return (
    <aside aria-label={t("coach.rail.regionLabel")} className={railClassName} ref={railRef}>
      {/* v6 (decided 0910): after removing the full-width top bar, the logo moves to the left rail; one piece with what is below, no divider.
          The brand row doubles as the window drag region (left-click on empty space), replacing the removed top bar's drag. */}
      <div className="task7-session-rail__brand" onMouseDown={startWindowDraggingOnBackground}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="task7-session-rail__brand-mark" src="/logo-mark.png" alt="" />
        <span className="task7-session-rail__brand-name">Aiming&nbsp;Cookie</span>
      </div>
      <div className="task7-session-rail__header">
        <div className="task7-session-rail__header-actions">
          {/* Primary visuals use the shared Button primitive (digests §9: no more hand-copied primary fill and hover formulas);
              this class only keeps the in-rail layout flex. */}
          <Button className="task7-session-rail__new" onClick={onNewSession} variant="primary">
            <IconPlus />
            <span>{t("coach.rail.newSessionButton")}</span>
          </Button>
        </div>
      </div>

      <label className="task7-session-rail__search">
        <span aria-hidden="true" className="task7-session-rail__search-icon"><IconSearch /></span>
        <span className="task7-session-rail__sr-only">{t("coach.rail.search")}</span>
        <input onChange={handleSearch} placeholder={t("coach.rail.search")} ref={searchRef} type="search" value={query} />
        {query ? <button aria-label={t("coach.rail.searchClear")} className="task7-session-rail__search-clear" onClick={() => { setQuery(""); onSearchChange?.(""); }} type="button"><IconClose /></button> : null}
      </label>

      <nav
        aria-label={t("coach.rail.listLabel")}
        className="task7-session-rail__list"
        data-fade-bottom={edgeFade.bottom || undefined}
        data-fade-top={edgeFade.top || undefined}
        onScroll={syncEdgeFade}
        ref={listRef}
      >
    {groups.length ? groups.map((group) => {
      // By default only the first 5 entries render; the rest go behind the “Show all” toggle at the group's end (decided 0827);
      // the count badge always shows the group's total, unaffected by preview truncation.
      const expanded = expandedGroups[group.key] ?? false;
      const shownItems = expanded ? group.items : group.items.slice(0, SESSION_GROUP_PREVIEW_COUNT);
      return (
      <section className="task7-session-rail__group" key={group.key}>
        <div className="task7-session-rail__group-summary">
          <span className="task7-session-rail__group-label">{t(group.labelKey)}</span>
          <span className="task7-session-rail__count">{group.items.length}</span>
        </div>
        <div className="task7-session-rail__group-items">
    {shownItems.map((session) => {
      const title = sessionTitle(session);
      // The “New chat” sentinel is an identifier, not copy: display names (title span and entry action aria) use the
      // dictionary display key; logic comparisons (summary !== title, etc.) still use the raw sentinel value.
      const displayTitle = title === NEW_SESSION_TITLE ? t("coach.rail.newSessionDisplay") : title;
      const date = sessionDate(session);
      const summaryLine = session.summary && session.summary !== title
        ? session.summary
        : (!session.summary && (session.lastMessagePreview || session.last_message_preview))
          ? (session.lastMessagePreview || session.last_message_preview)
          : "";
      const current = currentSessionId !== null && String(currentSessionId) === String(session.id);
      return (
        <div className="task7-session-rail__item" data-current={current || undefined} key={String(session.id)} role="listitem">
          <button
            aria-current={current ? "page" : undefined}
            className="task7-session-rail__session"
            onClick={() => onSelectSession?.(session)}
            type="button"
          >
            <span className="task7-session-rail__session-title">{displayTitle}</span>
            <span aria-hidden={!summaryLine ? true : undefined} className="task7-session-rail__session-summary">{summaryLine}</span>
            <time className="task7-session-rail__session-date" dateTime={session.updatedAt || session.updated_at || session.createdAt || session.created_at || undefined}>{date ?? ""}</time>
          </button>
          {session.id !== "draft" && (onArchiveSession || onSoftDeleteSession) ? (
            <span className="task7-session-rail__item-actions">
              {onArchiveSession ? <button aria-label={t("coach.rail.archiveAria", { title: displayTitle })} className="task7-session-rail__item-action" onClick={(event) => { event.stopPropagation(); onArchiveSession(session); }} title={t("coach.rail.archiveTitle")} type="button"><IconArchive /></button> : null}
              {onSoftDeleteSession ? (
                pendingDeleteId === session.id ? (
                  <button aria-label={t("coach.rail.deleteConfirmAria", { title: displayTitle })} className="task7-session-rail__item-action task7-session-rail__item-action--danger task7-session-rail__item-action--confirm" onClick={(event) => { event.stopPropagation(); setPendingDeleteId(null); onSoftDeleteSession(session); }} title={t("coach.rail.deleteConfirmTitle")} type="button"><IconCheck /></button>
                ) : (
                  <button aria-label={t("coach.rail.deleteAria", { title: displayTitle })} className="task7-session-rail__item-action task7-session-rail__item-action--danger" onClick={(event) => { event.stopPropagation(); setPendingDeleteId(session.id); }} title={t("coach.rail.deleteTitle")} type="button"><IconTrash /></button>
                )
              ) : null}
            </span>
          ) : null}
        </div>
      );
    })}
    {group.items.length > SESSION_GROUP_PREVIEW_COUNT ? (
      <button
        aria-expanded={expanded}
        className="task7-session-rail__group-toggle"
        onClick={() => setExpandedGroups((current) => ({ ...current, [group.key]: !expanded }))}
        type="button"
      >
        {expanded
          ? t("coach.rail.groupShowPreview", { count: SESSION_GROUP_PREVIEW_COUNT })
          : t("coach.rail.groupShowAll", { count: group.items.length })}
      </button>
    ) : null}
        </div>
      </section>
      );
    }) : <p className="task7-session-rail__empty">{query ? t("coach.rail.emptyFiltered") : t("coach.rail.empty")}</p>}
      </nav>
      <footer className="task7-session-rail__footer">
        <button aria-label={t("coach.rail.history")} className="task7-session-rail__footer-row" onClick={onHistory} type="button"><span className="task7-session-rail__footer-label"><IconHistory /><span>{t("coach.rail.history")}</span></span>{historyCount === null ? null : <span className="task7-session-rail__footer-count">{historyCount}</span>}</button>
        <button aria-label={t("coach.rail.settings")} className="task7-session-rail__footer-row" onClick={onSettings} type="button"><span className="task7-session-rail__footer-label"><IconSettings /><span>{t("coach.rail.settings")}</span></span></button>
      </footer>
      {/* Account card (②/②b): last element of the sidebar, below “Training history / System settings”.
          Owner revision 0919: same visual language as the two footer rows (no border, no fill, same font size,
          secondary text color), not attention-grabbing; selected state uses only a very light neutral background, no orange. */}
      {account || onAccountClick ? (
        <button
          aria-current={accountSelected ? "true" : undefined}
          className="task7-session-rail__account"
          data-kind={account?.kind ?? "none"}
          data-tone={account?.tone ?? "default"}
          onClick={onAccountClick}
          type="button"
        >
          <span className="task7-session-rail__account-identity">
            {account?.email ? <span>👤 {account.email}</span> : <span className="task7-session-rail__account-login">{t("coach.rail.loginEntry")}</span>}
          </span>
          <span className="task7-session-rail__account-engine">
            {account?.relink ? <span className="task7-session-rail__account-relink">{t("coach.rail.resubscribe")}</span> : null}
            <span className="task7-session-rail__account-status">
              {account?.status ?? account?.engine ?? t("member.noProvider.short")}
            </span>
          </span>
        </button>
      ) : null}
    </aside>
  );
}

export default SessionRail;

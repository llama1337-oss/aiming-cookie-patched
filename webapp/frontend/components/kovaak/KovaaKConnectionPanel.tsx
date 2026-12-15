"use client";

import { useCallback, useEffect, useState } from "react";

import {
  deleteKovaaKConnection,
  getKovaaKConnection,
  getKovaaKScores,
  refreshKovaaKConnection,
  saveKovaaKConnection,
} from "@/lib/api";
import { getLocale, useT } from "@/lib/i18n";
import type { KovaaKScoresV1 } from "@/lib/types";
import { Button, Dialog, Field, FieldControl, Notice, Status } from "@/ui/primitives";

type PanelContext = "onboarding" | "settings";
type Operation = "idle" | "loading" | "saving" | "refreshing" | "removing";
type FeedbackTone = "info" | "warning" | "error" | "success";

interface KovaaKConnectionPanelProps {
  context: PanelContext;
  onContinue?: () => void;
  onSkip?: () => void;
}

interface Feedback {
  tone: FeedbackTone;
  message: string;
}

const STEAM_ID = /^\d{17}$/;
const STEAM_PROFILE = /^https:\/\/steamcommunity\.com\/profiles\/\d{17}\/$/;
const STEAM_VANITY = /^https:\/\/steamcommunity\.com\/id\/[A-Za-z0-9_-]{1,64}\/?$/;

function isSteamProfile(value: string): boolean {
  return STEAM_ID.test(value) || STEAM_PROFILE.test(value) || STEAM_VANITY.test(value);
}

export function KovaaKConnectionPanel({ context, onContinue, onSkip }: KovaaKConnectionPanelProps) {
  const t = useT();
  const [connected, setConnected] = useState(false);
  const [scores, setScores] = useState<KovaaKScoresV1 | null>(null);
  const [steamProfile, setSteamProfile] = useState("");
  const [identityConsent, setIdentityConsent] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [operation, setOperation] = useState<Operation>("loading");
  const [confirmRemove, setConfirmRemove] = useState(false);

  const hasScores = scores?.availability === "available";

  const observedAt = useCallback((value: string | null): string => {
    if (!value) return t("kovaak.connection.observedNone");
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t("kovaak.connection.observedFallback");
    // Time format follows the current locale (same change as formatHistoryDate in batch 1).
    return new Intl.DateTimeFormat(getLocale() === "en-US" ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
  }, [t]);

  const load = useCallback(async () => {
    setOperation("loading");
    const [connectionResult, scoresResult] = await Promise.allSettled([
      getKovaaKConnection(),
      getKovaaKScores(),
    ]);
    if (connectionResult.status === "fulfilled") {
      setConnected(connectionResult.value.connected);
    }
    if (scoresResult.status === "fulfilled") {
      setScores(scoresResult.value);
    }
    if (connectionResult.status === "rejected") {
      setFeedback({ tone: "error", message: t("kovaak.connection.readFailed") });
    } else if (scoresResult.status === "rejected") {
      setFeedback({ tone: "error", message: t("kovaak.connection.scoresReadFailed") });
    } else {
      setFeedback(null);
    }
    setOperation("idle");
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    const value = steamProfile.trim();
    if (!isSteamProfile(value)) {
      setInputError(t("kovaak.connection.steamIdInvalid"));
      return;
    }
    // Diandian 0912 decision: settings drops the consent checkbox gate (entering a URL and clicking read already expresses intent);
    // the onboarding wizard still keeps the checkbox. Backend contract identity_consent is always true.
    if (context === "onboarding" && !identityConsent) {
      setInputError(t("kovaak.connection.consentRequired"));
      return;
    }
    setOperation("saving");
    setInputError(null);
    setFeedback(null);
    try {
      await saveKovaaKConnection({ steam_profile: value, identity_consent: true });
      setConnected(true);
      setSteamProfile("");
      await refresh();
    } catch {
      setFeedback({ tone: "error", message: t("kovaak.connection.saveFailed") });
      setOperation("idle");
    }
  };

  const refresh = async () => {
    setOperation("refreshing");
    setFeedback(null);
    try {
      await refreshKovaaKConnection();
      const nextScores = await getKovaaKScores();
      setScores(nextScores);
      setFeedback({ tone: "success", message: t("kovaak.connection.scoresUpdated") });
    } catch {
      setFeedback({
        tone: hasScores ? "warning" : "error",
        message: hasScores ? t("kovaak.connection.refreshNoUpdate") : t("kovaak.connection.refreshNoScores"),
      });
    } finally {
      setOperation("idle");
    }
  };

  const remove = async () => {
    setOperation("removing");
    setFeedback(null);
    try {
      await deleteKovaaKConnection();
      setConnected(false);
      setScores(null);
      setIdentityConsent(false);
      setFeedback({ tone: "success", message: t("kovaak.connection.removed") });
    } catch {
      setFeedback({ tone: "error", message: t("kovaak.connection.removeFailed") });
    } finally {
      setConfirmRemove(false);
      setOperation("idle");
    }
  };

  const busy = operation !== "idle";
  // Success feedback uses plain green text (Diandian 0912: no boxed Status shell).
  const feedbackMessage = feedback
    ? feedback.tone === "success"
      ? <span className="task6-ok">{feedback.message}</span>
      : <Notice tone={feedback.tone}>{feedback.message}</Notice>
    : null;

  /* ── State 4: reading (local skeleton, does not block other actions) ───────────── */
  if (operation === "loading") {
    return (
      <div className="kovaak-panel" data-context={context}>
        <div className="kovaak-module">
          <div className="kovaak-module-read-state">
            <Status tone="neutral"><span className="kovaak-skeleton-dot" />{t("kovaak.connection.loading")}</Status>
            <span className="kovaak-module-note">{t("kovaak.connection.loadingHint")}</span>
          </div>
          <div style={{ marginTop: "var(--space-3)", width: "62%" }}><div className="kovaak-skeleton" /></div>
          <div style={{ marginTop: "var(--space-2)", width: "44%" }}><div className="kovaak-skeleton" /></div>
        </div>
      </div>
    );
  }

  /* ── States 1–3: not connected / invalid URL / consent not given ─────────────────── */
  // Wireframe layout: input and “Read scores” on the same row, button at the end of the row.
  const connectRow = (
    <div className="kovaak-connect-row">
      <FieldControl
        data-invalid={inputError ? "true" : undefined}
        onChange={(event) => { setSteamProfile(event.target.value); setInputError(null); }}
        placeholder={t("kovaak.connection.inputPlaceholder")}
        value={steamProfile}
      />
      <Button disabled={busy || (context === "onboarding" && !identityConsent)} onClick={() => void save()}>
        {operation === "saving" ? t("kovaak.connection.reading") : t("kovaak.connection.readScores")}
      </Button>
    </div>
  );
  const connectModule = (
    <div className="kovaak-module">
      {context === "settings" ? (
        <>
          {/* 0912 wireframe decision: self-contained title inside the card; consent checkbox and explanatory text fully retired. */}
          <h3 className="task6-profile-group-title">{t("kovaak.connection.settingsTitle")}</h3>
          <p className="task6-card-desc">{t("kovaak.connection.settingsDesc")}</p>
        </>
      ) : null}
      <div className="kovaak-connect-form">
        {context === "onboarding" ? <Field label={t("kovaak.connection.steamFieldLabel")}>{connectRow}</Field> : connectRow}
        {context === "onboarding" ? (
          <>
            <p className="kovaak-module-note">{t("kovaak.connection.pasteHint")}</p>
            <label className="kovaak-consent">
              <input
                checked={identityConsent}
                onChange={(event) => setIdentityConsent(event.target.checked)}
                type="checkbox"
              />
              <span>{t("kovaak.connection.consentLabel")}</span>
            </label>
            <p className="kovaak-module-note">
              {t("kovaak.connection.consentNote")}
            </p>
          </>
        ) : null}
        {inputError ? (
          <p className="kovaak-consent-error" role="alert">
            <span aria-hidden="true">⚠</span>
            <span>{t("kovaak.connection.steamIdInvalidDetail")}</span>
          </p>
        ) : null}
      </div>
    </div>
  );

  /* ── Connected (Diandian 0912 decision): scores and tier details are not shown on screen (copyright concerns), only connection status;
       score data is still stored locally, and the Coach reads it in the background during analysis. ─────────────── */
  const connectedView = (
    <div className="kovaak-module">
      <div className="kovaak-connected">
        <span className="kovaak-connection-status"><strong>{t("kovaak.connection.connectedTitle")}</strong></span>
        <Status tone="success"><span aria-hidden="true">●</span>{t("kovaak.connection.connected")}</Status>
      </div>
      <p className="kovaak-module-note">
        {t("kovaak.connection.lastSync", { time: observedAt(scores?.observed_at ?? null) })}
      </p>
      <div className="kovaak-actions">
        <Button disabled={busy} onClick={() => void refresh()} size="compact" variant="secondary">
          {operation === "refreshing" ? t("kovaak.connection.refreshing") : t("kovaak.connection.refreshScores")}
        </Button>
        <Button disabled={busy} onClick={() => setConfirmRemove(true)} size="compact" variant="ghost">{t("kovaak.connection.stopUsingSource")}</Button>
      </div>
      {!connected ? feedbackMessage : null}
    </div>
  );

  return (
    <div className="kovaak-panel" data-context={context}>
      {connected ? connectedView : connectModule}
      {!connected ? feedbackMessage : null}
      {context === "onboarding" ? (
        <div className="kovaak-onboarding-actions">
          {onSkip ? <Button onClick={onSkip} size="compact" variant="ghost">{t("kovaak.connection.skipStep")}</Button> : null}
          {connected && onContinue ? <Button onClick={onContinue}>{t("kovaak.onboarding.continue")}</Button> : null}
        </div>
      ) : null}

      <Dialog
        footer={<><Button onClick={() => setConfirmRemove(false)} size="compact" variant="secondary">{t("kovaak.connection.cancel")}</Button><Button onClick={() => void remove()} size="compact" variant="danger">{t("kovaak.connection.stopUsing")}</Button></>}
        onClose={() => setConfirmRemove(false)}
        open={confirmRemove}
        title={t("kovaak.connection.stopUsingTitle")}
      >
        <p>{t("kovaak.connection.stopUsingBody")}</p>
      </Dialog>
    </div>
  );
}

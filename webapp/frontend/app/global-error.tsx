"use client";

import "../ui/theme.css";

import { useEffect } from "react";

import { useT } from "@/lib/i18n";
import { Button, ErrorState } from "@/ui/primitives";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  useEffect(() => {
    // Next convention: log the error and stack so users can screenshot them when reporting issues.
    console.error(error);
  }, [error]);

  return (
    // Last line of defense: this file takes over when the root layout itself (including ThemeProvider/ThemeScript) crashes,
    // so it must render its own <html>/<body>. Color tokens are not injected via JS; use light fallback values (from the light palette in ui/tokens.ts).
    <html lang="zh-CN">
      <body style={{ margin: 0 }}>
        <div
          style={{
            alignItems: "center",
            background: "var(--background, #f7f5f0)",
            color: "var(--on-surface-variant, #625c54)",
            display: "grid",
            minHeight: "100vh",
            padding: "var(--space-6)",
            placeItems: "center",
          }}
        >
          <ErrorState title={t("app.globalError.title")}>
            <p style={{ margin: "0 0 var(--space-2)" }}>{t("app.globalError.bodyPrimary")}</p>
            <p style={{ margin: "0 0 var(--space-4)" }}>{t("app.globalError.bodySecondary")}</p>
            <Button onClick={reset} variant="secondary">
              {t("common.retry")}
            </Button>
          </ErrorState>
        </div>
      </body>
    </html>
  );
}

"use client";

import { Component, type ReactNode } from "react";

import { logFrontendError } from "@/lib/frontend-log";
import { t } from "@/lib/i18n";
import { Button, ErrorState } from "@/ui/primitives";

type ErrorBoundaryProps = {
  children: ReactNode;
  /** Callback passed through to the fallback on retry (reserved, optional) */
  label?: string;
};

type ErrorBoundaryState = {
  hasError: boolean;
};

/**
 * Component-tree error boundary: catches render-time exceptions in the subtree so the whole window does not go blank.
 * Cannot catch errors in event handlers or async tasks (React boundaries do not cover those by design).
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    // Keep the error and stack so users can screenshot them for bug reports; also write to the frontend error channel for the diagnostics bundle to collect.
    console.error(error);
    logFrontendError("error-boundary", error.stack || `${error.name}: ${error.message}`);
  }

  private readonly retry = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="task3-error-boundary"
          data-error-boundary="true"
          style={{
            alignItems: "center",
            background: "var(--background)",
            color: "var(--on-surface-variant)",
            display: "grid",
            minHeight: "100%",
            padding: "var(--space-6)",
            placeItems: "center",
          }}
        >
          <ErrorState title={t("common.errorBoundary.title")}>
            <p style={{ margin: "0 0 var(--space-4)" }}>{t("common.errorBoundary.body")}</p>
            <Button onClick={this.retry} variant="secondary">
              {t("common.errorBoundary.retry")}
            </Button>
          </ErrorState>
        </div>
      );
    }
    return this.props.children;
  }
}

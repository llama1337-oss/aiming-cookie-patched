"use client";

import type { MouseEvent } from "react";

import { useT } from "@/lib/i18n";

type WindowControlAction = "minimize" | "toggleMaximize" | "close";

async function getTauriWindow() {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

async function runWindowControl(action: WindowControlAction) {
  const appWindow = await getTauriWindow();
  if (!appWindow) return;
  if (action === "minimize") {
    await appWindow.minimize();
    return;
  }
  if (action === "toggleMaximize") {
    await appWindow.toggleMaximize();
    return;
  }
  await appWindow.close();
}

export async function startWindowDragging() {
  const appWindow = await getTauriWindow();
  if (!appWindow) return;
  await appWindow.startDragging();
}

// Drag compensation after removing the full-width top bar (decided 0910): local title areas such as the brand row/page header take over window dragging.
// Only drag the window on a left-button press in empty space; let clicks through on interactive elements such as buttons/links/inputs.
export function startWindowDraggingOnBackground(event: MouseEvent<HTMLElement>) {
  if (event.button !== 0) return;
  if (event.target instanceof Element && event.target.closest("button, a, input, select, textarea")) return;
  void startWindowDragging();
}

function stopTitleBarDrag(event: MouseEvent<HTMLDivElement>) {
  event.stopPropagation();
}

export function TauriWindowControls() {
  const t = useT();
  return (
    <div aria-label={t("common.window.controlsAria")} className="task3-window-controls" onMouseDown={stopTitleBarDrag}>
      <button
        aria-label={t("common.window.minimize")}
        className="task3-window-control"
        onClick={() => void runWindowControl("minimize")}
        title={t("common.window.minimize")}
        type="button"
      >
        <span aria-hidden="true">-</span>
      </button>
      <button
        aria-label={t("common.window.toggleMaximize")}
        className="task3-window-control"
        onClick={() => void runWindowControl("toggleMaximize")}
        title={t("common.window.toggleMaximize")}
        type="button"
      >
        <span aria-hidden="true">□</span>
      </button>
      <button
        aria-label={t("common.window.close")}
        className="task3-window-control task3-window-control--close"
        onClick={() => void runWindowControl("close")}
        title={t("common.window.close")}
        type="button"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

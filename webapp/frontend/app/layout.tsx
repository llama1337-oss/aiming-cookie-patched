import "../ui/theme.css";
import "@openuidev/react-ui/layered/styles/index.css";
import "../lib/openui/openui-theme.css";
import "../components/task3/task3.css";
import "../components/task4/task4.css";
import "../components/task6/task6-settings.css";
import "../components/task6/task6.css";
import "../components/task7/session-rail.css";
import "../components/task7/coach-presentation.css";

import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";

import { AppShell } from "@/components/task3/AppShell";
import { RuntimeGate } from "@/components/task3/RuntimeGate";
// layout is a Server Component: meta description only uses the pure translation function, importing core directly —
// going through the "@/lib/i18n" barrel would drag react.ts (which has hooks) into the server compile graph (build fails).
import { t } from "@/lib/i18n/core";
import { ThemeProvider, ThemeScript } from "@/ui/theme";

export const metadata: Metadata = {
  title: "Aiming Cookie",
  description: t("app.meta.description"),
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <ThemeProvider>
          <Suspense fallback={children}>
            <RuntimeGate>
              <AppShell>{children}</AppShell>
            </RuntimeGate>
          </Suspense>
        </ThemeProvider>
      </body>
    </html>
  );
}

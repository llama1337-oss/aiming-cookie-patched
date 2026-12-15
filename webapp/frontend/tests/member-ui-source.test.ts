import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

const frontendRoot = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(frontendRoot, relativePath), "utf8");
}

test("member chrome has zero commercial surface (no login form, no pricing, no top-up dialog)", async () => {
  const files = [
    "components/task3/MemberCenter.tsx",
    "components/task3/MemberChrome.tsx",
    "lib/member.ts",
    "lib/member-state.ts",
    "lib/member-deeplink.ts",
  ];
  for (const file of files) {
    const value = await source(file);
    // Iron rule 2: no top-up popup; iron rule 1: no login form or plan picker; zero commercialization: no prices.
    // “Cloud Coach” is banned wording: allowed in explanatory comments, forbidden in user-visible copy (MEMBER_COPY).
    if (file === "lib/member.ts") {
      const copyBlock = value.slice(value.indexOf("export const MEMBER_COPY"), value.indexOf("} as const;", value.indexOf("export const MEMBER_COPY")));
      assert.doesNotMatch(copyBlock, /Cloud Coach/, file);
    } else {
      assert.doesNotMatch(value, /Cloud Coach/, file);
    }
    assert.doesNotMatch(value, /<form|type="password"|type="email"/, file);
    assert.doesNotMatch(value, /Dialog|Modal/, file);
    // Amounts may appear only in the fixed booster price (wireframe original text “Booster ¥10”).
    const withoutBoosterPrice = value.replace(/Booster ¥10/g, "");
    assert.doesNotMatch(withoutBoosterPrice, /¥/, file);
  }
});

test("the four member screens exist with the wireframe navigation and states", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const center = await source("components/task3/MemberCenter.tsx");
  const coach = await source("components/task6/CoachPanel.tsx");
  const rail = await source("components/task7/SessionRail.tsx");

  // 1. Membership tier pinned to top + selecting it enters the login/subscribe flow (1a/1b, four states).
  assert.match(onboarding, /isMemberWizardType/);
  assert.match(onboarding, /MEMBER_COPY\.providerDropdownLabel/);
  for (const state of ["waiting", "not_subscribed", "member", "test_failed"]) {
    assert.match(onboarding, new RegExp(`"${state}"`), state);
  }
  assert.match(onboarding, /startMemberLogin/);
  assert.match(onboarding, /exchangeMemberTicket/);

  // 2c user center: ← back navigation + full view of both pools + booster grayed out + logout with two destinations.
  assert.match(center, /IconChevronLeft/);
  assert.match(center, /MEMBER_COPY\.centerTitle/);
  assert.match(center, /MEMBER_COPY\.boosterBuyDisabled/);
  assert.match(center, /MEMBER_COPY\.logoutButton/);
  assert.match(center, /MEMBER_COPY\.logoutNote/);
  // Refund terms are not in the client (zero commercialization): only a button entry; details live on the web billing subpage.
  assert.doesNotMatch(center, /MEMBER_COPY\.refundHint/);
  assert.doesNotMatch(center, /Refundable within 30 days if unused/);
  assert.match(center, /logoutMemberAccount/);
  // Booster and subscription management both open the system browser (no payment UI inside the client).
  assert.match(center, /openExternalUrl/);

  // 2b chip's two states are determined by the data projection; the component itself does not fetch data.
  assert.match(rail, /task7-session-rail__account/);
  assert.doesNotMatch(rail, /from "@\/lib\/api"/);

  // 4/8/9 Coach page notices and send gate.
  assert.match(coach, /MemberNotice/);
  assert.match(coach, /sendBlockedByMember/);
  assert.match(coach, /classifyMemberGatewayError/);
});

test("member state never infers entitlement from the URL and always reads /api/me", async () => {
  const deeplink = await source("lib/member-deeplink.ts");
  const state = await source("lib/member-state.ts");
  const member = await source("lib/member.ts");
  // Contract §3.3-6: entitlements are never inferred from the URL — deep-link carries only ticket/dc.
  assert.doesNotMatch(member, /searchParams\.get\("member"\)|searchParams\.get\("pct"\)|searchParams\.get\("plan"\)/);
  assert.match(deeplink, /exchangeMemberTicket/);
  assert.match(deeplink, /fetchMemberStatus/);
  // No ticket / rejection paths all degrade to a refresh with no error popup (§3.2 trigger 2 / §3.3-7).
  assert.match(deeplink, /kind: "refreshed"/);
  assert.doesNotMatch(deeplink, /alert\(|throw new Error\("deep-link/);
  // 1018 field case: deep-link events may be lost entirely on the last OS→webview hop (bug report
  // 31f899ed: 19 Settings-page logins all hung). The polling fallback must live in the shell-level hook (covering
  // Settings page / main UI / cold start, all entry points), and events reaching the JS side must leave a redacted observability trace.
  assert.match(deeplink, /pollMemberLogin/);
  assert.match(deeplink, /settleMemberPollResult/);
  assert.match(deeplink, /MEMBER_LOGIN_POLL_INTERVAL_MS/);
  assert.match(deeplink, /deep-link received/);
  // 60s polling + refresh on focus (task spec 6); 401 silently degrades to logged-out.
  assert.match(state, /MEMBER_POLL_INTERVAL_MS = 60_000/);
  assert.match(state, /addEventListener\("focus"/);
});

test("member deep-link rules cover the nine contract checks", async () => {
  const value = `${await source("lib/member.ts")}
${await source("lib/member-deeplink.ts")}`;
  // §3.3-1/2: scheme+host allowlist and scene enum (unknown treated as open).
  assert.match(value, /MEMBER_DEEP_LINK_SCHEME = "aimingcookie"/);
  assert.match(value, /MEMBER_DEEP_LINK_HOST = "auth"/);
  assert.match(value, /MEMBER_SCENES = \["login", "subscribe", "booster", "open"\]/);
  // §3.3-3/4: ticket and dc paired + dc binding (the local pending dc is validated in the sidecar).
  assert.match(value, /canExchange/);
  // §3.3-5: one-time ticket dedup (URL-level seen set in the frontend; ticket-level in the sidecar).
  assert.match(value, /firstMemberDeepLink/);
  const deeplink = await source("lib/member-deeplink.ts");
  assert.match(deeplink, /seenRef|consumed|handledUrlsRef/);
  // §5.3: accept both old and new error values.
  assert.match(value, /auth_expired: "jwt_expired"/);
  assert.match(value, /ac_member_required: "member_required"/);
  // Three-tier colors: green / orange / red.
  assert.match(value, /"quota-ok"|POOL_TIER_COLORS/);
});

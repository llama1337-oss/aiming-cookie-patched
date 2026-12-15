import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MEMBER_COPY,
  MEMBER_DEEP_LINK_MAX_LENGTH,
  POOL_TIER_COLORS,
  bothPoolsEmpty,
  canExchange,
  classifyMemberGatewayError,
  currentPool,
  firstMemberDeepLink,
  formatMemberDate,
  gatewayErrorNotice,
  maskEmail,
  memberChipView,
  parseMemberDeepLink,
  planLabel,
  poolTier,
  subscriptionEnded,
} from "./member";
import { translate } from "./i18n/core";
import { zhCN } from "./i18n/zh-CN";
import type { MemberMe } from "./types";

function me(overrides: Partial<MemberMe> = {}): MemberMe {
  return {
    user: { id: "u1", email: "u***@gmail.com", name: null },
    member: true,
    plan: "standard",
    status: "active",
    cancel_at_period_end: false,
    period_start: "2026-09-20T00:00:00.000Z",
    period_end: "2026-10-20T00:00:00.000Z",
    dunning: false,
    pools: {
      sub: { remaining: 3_875_000, grant: 6_250_000, pct: 62 },
      boost: null,
    },
    current_pool: "sub",
    boost_buyable: false,
    server_time: "2026-09-19T09:59:30.000Z",
    ...overrides,
  };
}

// ── Contract §3.3 nine checks (deep-link) ────────────────────────────────────────

test("parses the frozen deep-link format and keeps only the four scenes", () => {
  const link = parseMemberDeepLink("aimingcookie://auth?scene=login&ticket=" + "a".repeat(64) + "&dc=dc-1");
  assert.ok(link);
  assert.equal(link.scene, "login");
  assert.equal(link.ticket, "a".repeat(64));
  assert.equal(link.dc, "dc-1");

  // §3.3-2: scene must be one of the four enum values; otherwise treat it as open (not ignored).
  assert.equal(parseMemberDeepLink("aimingcookie://auth?scene=nonsense")?.scene, "open");
  assert.equal(parseMemberDeepLink("aimingcookie://auth")?.scene, "open");

  // item is only used for copy (§3.1).
  assert.equal(parseMemberDeepLink("aimingcookie://auth?scene=subscribe&item=plus")?.item, "plus");
  assert.equal(parseMemberDeepLink("aimingcookie://auth?scene=subscribe&item=bogus")?.item, null);
});

test("rule 1: only scheme=aimingcookie + host=auth is accepted, everything else is silently ignored", () => {
  assert.equal(parseMemberDeepLink("https://accounts.example.invalid/login?dc=x"), null);
  assert.equal(parseMemberDeepLink("aimingcookie://other?scene=login"), null);
  assert.equal(parseMemberDeepLink("aimingcookie://auth.evil.com?scene=login"), null);
  assert.equal(parseMemberDeepLink("not a url"), null);
  assert.equal(parseMemberDeepLink(""), null);
  assert.equal(parseMemberDeepLink(null), null);
  // Length limit 2048 (§3.1).
  assert.equal(parseMemberDeepLink(`aimingcookie://auth?scene=login&x=${"z".repeat(MEMBER_DEEP_LINK_MAX_LENGTH)}`), null);
});

test("rule 3: ticket and dc must arrive as a pair; a lone ticket degrades to no-ticket", () => {
  const withTicketOnly = parseMemberDeepLink("aimingcookie://auth?scene=login&ticket=" + "a".repeat(64));
  assert.ok(withTicketOnly);
  assert.equal(withTicketOnly.dc, null);
  assert.equal(canExchange(withTicketOnly), false);

  const withDcOnly = parseMemberDeepLink("aimingcookie://auth?scene=login&dc=dc-1");
  assert.equal(withDcOnly?.ticket, null);
  assert.equal(canExchange(withDcOnly), false);

  // The trigger on successful payment has no ticket (§3.2 trigger 2); it must parse and must not be exchangeable.
  const subscribe = parseMemberDeepLink("aimingcookie://auth?scene=subscribe&item=standard");
  assert.ok(subscribe);
  assert.equal(canExchange(subscribe), false);
});

test("firstMemberDeepLink skips unparsable entries and takes the first valid one", () => {
  assert.equal(firstMemberDeepLink(null), null);
  assert.equal(firstMemberDeepLink([]), null);
  const link = firstMemberDeepLink(["https://x", "aimingcookie://auth?scene=open"]);
  assert.equal(link?.scene, "open");
});

// ── Remaining-quota tiers and dual-pool convention ────────────────────────────────────────────────────

test("pool tiers follow the wireframe cutoffs (green >30%, orange 10-30%, red <10%)", () => {
  assert.equal(poolTier(100), "good");
  assert.equal(poolTier(31), "good");
  assert.equal(poolTier(30), "warn");
  assert.equal(poolTier(10), "warn");
  assert.equal(poolTier(9.9), "low");
  assert.equal(poolTier(0), "low");
  // Tier colors are frozen wireframe values (light mode).
  assert.equal(POOL_TIER_COLORS.good, "#16875b");
  assert.equal(POOL_TIER_COLORS.warn, "#e8930c");
  assert.equal(POOL_TIER_COLORS.low, "#c53442");
});

test("currentPool follows the server's current_pool field, never a local guess", () => {
  assert.equal(currentPool(me())?.pct, 62);
  assert.equal(currentPool(me({ current_pool: "boost", pools: { sub: null, boost: { remaining: 5, grant: 10, pct: 50 } } }))?.pct, 50);
  assert.equal(currentPool(me({ current_pool: null })), null);
  assert.equal(currentPool(null), null);
});

test("bothPoolsEmpty only fires when both pools are truly drained (④ trigger)", () => {
  assert.equal(bothPoolsEmpty(me()), false);
  const drained = me({
    member: false,
    status: "expired",
    current_pool: null,
    pools: { sub: { remaining: 0, grant: 6_250_000, pct: 0 }, boost: { remaining: 0, grant: 6_250_000, pct: 0 } },
  });
  assert.equal(bothPoolsEmpty(drained), true);
  // Subscription pool empty but booster still has balance → do not trigger ④ (auto-switch pools and continue).
  const boosterAlive = me({
    member: false,
    status: "expired",
    pools: { sub: { remaining: 0, grant: 6_250_000, pct: 0 }, boost: { remaining: 2_812_500, grant: 6_250_000, pct: 45 } },
  });
  assert.equal(bothPoolsEmpty(boosterAlive), false);
  assert.equal(subscriptionEnded(boosterAlive), true);
});

// ── ②b chip two-state projection ──────────────────────────────────────────────────────

test("member chip shows plan + current pool percentage and colors by tier", () => {
  assert.deepEqual(memberChipView(me(), null), {
    email: "u***@gmail.com",
    status: translate("zh-CN", "member.chip.planRemain", { plan: "Standard", pct: 62 }),
    tone: "default",
    relink: false,
    kind: "member",
  });
  const lowTier = memberChipView(me({ pools: { sub: { remaining: 1, grant: 100, pct: 1 }, boost: null } }), null);
  assert.equal(lowTier.tone, "error");
});

test("member chip switches to the booster line when the subscription ended but the booster lives", () => {
  const view = memberChipView(me({
    member: false,
    status: "expired",
    current_pool: "boost",
    pools: { sub: { remaining: 0, grant: 6_250_000, pct: 0 }, boost: { remaining: 2_812_500, grant: 6_250_000, pct: 45 } },
  }), null);
  assert.equal(view.status, translate("zh-CN", "member.chip.endedBooster", { pct: 45 }));
  assert.equal(view.tone, "warn");
  assert.equal(view.relink, false);
});

test("member chip shows the disconnected line and a re-subscribe entry when everything is drained", () => {
  const view = memberChipView(me({
    member: false,
    status: "expired",
    current_pool: null,
    pools: { sub: { remaining: 0, grant: 6_250_000, pct: 0 }, boost: null },
  }), null);
  assert.equal(view.status, MEMBER_COPY.endedChip);
  assert.equal(view.tone, "error");
  assert.equal(view.relink, true);
});

test("BYOK chip shows the selected provider name and never a model name", () => {
  const view = memberChipView(null, { providerName: "DeepSeek Official", connected: true });
  assert.equal(view.status, translate("zh-CN", "member.chip.byokConnected", { provider: "DeepSeek Official" }));
  assert.equal(view.kind, "byok");
  assert.equal(view.email, null);
  assert.doesNotMatch(view.status ?? "", /deepseek-v4|model/i);

  // Logged-out BYOK: engine row present, identity row is a login prompt (wireframe ②b state B1).
  const guest = memberChipView(null, { providerName: "DeepSeek Official", connected: true });
  assert.equal(guest.email, null);
  // Nothing configured: ④b right state.
  assert.equal(memberChipView(null, null).status, null);
});

// ── ⑧/⑨ notices and gateway error codes ─────────────────────────────────────────────────

test("gateway error codes accept both the v2 and v1 spellings (dual-recognition table)", () => {
  assert.equal(classifyMemberGatewayError('{"error":{"type":"quota_exhausted"}}'), "quota_exhausted");
  assert.equal(classifyMemberGatewayError('{"error":{"type":"member_required"}}'), "member_required");
  assert.equal(classifyMemberGatewayError('{"error":{"type":"ac_member_required"}}'), "member_required");
  assert.equal(classifyMemberGatewayError('{"error":{"type":"jwt_expired"}}'), "jwt_expired");
  assert.equal(classifyMemberGatewayError('{"error":{"type":"auth_expired"}}'), "jwt_expired");
  // A3 (gateway added 403 on 2026-10-01): per-turn budget pre-hold exceeded; own code, own copy.
  assert.equal(
    classifyMemberGatewayError('403: {"error":{"message":"..","type":"quota_prehold_insufficient"}}'),
    "quota_prehold_insufficient",
  );
  assert.equal(classifyMemberGatewayError("something else"), null);
  assert.equal(classifyMemberGatewayError(null), null);
});

test("classifyMemberGatewayError: recognizes new provisioning_in_flight code without breaking old codes", () => {
  // 2026-10-11 gateway 403 in-flight (race fix): both the new type string and the neutral message text match.
  assert.equal(
    classifyMemberGatewayError('403 {"error":{"message":"Your free trial credits are being prepared","type":"provisioning_in_flight"}}'),
    "trial_provisioning",
  );
  // Old code semantics are not swallowed by the new code.
  assert.equal(classifyMemberGatewayError("AC membership not active or expired member_required"), "member_required");
  // Table order is priority: new aliases go at the end; text mixing in an old code substring still routes by the old code (locks current behavior).
  assert.equal(
    classifyMemberGatewayError("provisioning_in_flight text mixed with quota_exhausted"),
    "quota_exhausted",
  );
});

test("gateway notice copy stays inside the zero-commercialization rule", () => {
  for (const code of ["quota_exhausted", "quota_prehold_insufficient", "member_required", "jwt_expired"] as const) {
    const notice = gatewayErrorNotice(code);
    // Zero commercialization: no prices, no upgrades, no “Cloud Coach”.
    assert.doesNotMatch(notice.text, /¥|\d+ yuan|[Uu]pgrade|plan price|Cloud Coach/);
  }
  assert.equal(
    gatewayErrorNotice("quota_prehold_insufficient").text,
    translate("zh-CN", "member.quota.preholdInsufficient"),
  );
});

// ── Copy and formatting ─────────────────────────────────────────────────────────

test("member copy never says Cloud Coach and never quotes a price", () => {
  // i18n batch 1: copy lives in the dictionary (member.* namespace); the zero-commercialization red line follows the dictionary;
  // the MEMBER_COPY facade references the same source of truth via getters.
  const flat = JSON.stringify(Object.fromEntries(
    Object.entries(zhCN).filter(([key]) => key.startsWith("member.")),
  ));
  assert.doesNotMatch(flat, /Cloud Coach/);
  // The only monetary copy in ②c is the fixed booster ¥10 price label (wireframe original); no other prices appear.
  const withoutBoosterLabel = flat.replace(/Booster ¥10/g, "");
  assert.doesNotMatch(withoutBoosterLabel, /¥/);
  assert.equal(MEMBER_COPY.boosterBuy, translate("zh-CN", "member.center.boosterBuy"));
});

test("email masking and date formatting match the wireframe shapes", () => {
  assert.equal(maskEmail("user@gmail.com"), "u***@gmail.com");
  assert.equal(maskEmail("a@b.co"), "a***@b.co");
  assert.equal(maskEmail("no-at-sign"), "no-at-sign");
  assert.equal(formatMemberDate("2026-10-20T08:00:00.000Z"), "10-20");
  assert.equal(formatMemberDate(null), "—");
  assert.equal(planLabel("standard"), "Standard");
  assert.equal(planLabel("plus"), "Plus");
  assert.equal(planLabel(null), "—");
});

import assert from "node:assert/strict";
import { test } from "node:test";

import { describeEncoderPath } from "./encoder-path-label";
import { translate } from "./i18n/core";

// Performance panel encoder-path mapping contract: serialized values come from HardwareEncoderPath in window_capture.rs
// (serde camelCase). Both hardware tiers -> normal copy, software fallback -> warning copy, null -> not
// recording placeholder; unknown new enum values pass through as-is, no invented explanation, no crash.

test("both hardware encoder paths map to the same low-overhead label with ok tone", () => {
  for (const value of ["mediaFoundationHardwareH264", "mediaFoundationHardwareAdapterLuidH264"]) {
    const display = describeEncoderPath(value);
    assert.equal(display.tone, "ok");
    assert.equal(display.key, "settings.performance.encoderHardware");
    assert.equal(display.raw, null);
    assert.equal(translate("zh-CN", display.key), "Hardware encoding (low overhead)");
    assert.notEqual(translate("en-US", display.key), display.key);
  }
});

test("software fallback maps to the warning label with warning tone", () => {
  const display = describeEncoderPath("mediaFoundationSoftwareH264");
  assert.equal(display.tone, "warning");
  assert.equal(display.key, "settings.performance.encoderSoftware");
  assert.equal(display.raw, null);
  assert.equal(translate("zh-CN", display.key), "Software encoding (high CPU usage, may stutter games)");
  assert.notEqual(translate("en-US", display.key), display.key);
});

test("null or undefined encoder path means not recording (placeholder, neutral tone)", () => {
  for (const value of [null, undefined]) {
    const display = describeEncoderPath(value);
    assert.equal(display.tone, "idle");
    assert.equal(display.key, "settings.performance.notRecording");
    assert.equal(display.raw, null);
    assert.equal(translate("zh-CN", display.key), "Not recording");
  }
});

test("unknown future enum value passes through raw, never crashes", () => {
  const display = describeEncoderPath("someFutureEncoderPath");
  assert.equal(display.tone, "idle");
  assert.equal(display.key, null);
  assert.equal(display.raw, "someFutureEncoderPath");
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { defaultThinkingLevel } from "../src/turn.ts";

describe("defaultThinkingLevel (reasoning models default to the second-highest thinking level)", () => {
  it("Built-in deepseek reasoning model enables high", () => {
    assert.equal(
      defaultThinkingLevel({ provider: "deepseek", reasoning: true, baseUrl: "https://api.deepseek.com" }),
      "high",
    );
  });

  it("Custom deepseek.com-compatible endpoint reasoning model also enables high", () => {
    assert.equal(
      defaultThinkingLevel({ provider: "my-proxy", reasoning: true, baseUrl: "https://api.deepseek.com/v1" }),
      "high",
    );
  });

  it("Other reasoning models such as opencode-go also uniformly enable high (same metadata as deepseek)", () => {
    assert.equal(defaultThinkingLevel({ provider: "opencode-go", reasoning: true }), "high");
    assert.equal(
      defaultThinkingLevel({ provider: "openai", reasoning: true, baseUrl: "https://api.openai.com/v1" }),
      "high",
    );
  });

  it("Non-reasoning models do not enable it; stays at Default off", () => {
    assert.equal(defaultThinkingLevel({ provider: "deepseek", reasoning: false }), undefined);
    assert.equal(defaultThinkingLevel({ provider: "openai", reasoning: false }), undefined);
    assert.equal(defaultThinkingLevel(null), undefined);
    assert.equal(defaultThinkingLevel("deepseek"), undefined);
    assert.equal(defaultThinkingLevel({ provider: "deepseek" }), undefined);
  });
});

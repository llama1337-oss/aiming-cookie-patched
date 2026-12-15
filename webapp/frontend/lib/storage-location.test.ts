import assert from "node:assert/strict";
import { test } from "node:test";

import {
  STORAGE_LOCATION_UNKNOWN_ERROR,
  formatStorageBytes,
  migrationFailureKey,
  migrationPercent,
  storageLocationErrorMessage,
  type StorageMigrationStatusV1,
} from "./storage-location";
import { translate } from "./i18n/core";

// The shell (Rust) holds no natural language: it only returns stable storage_location.* codes plus optional numbers (need/have for insufficient space);
// all copy and formatting live here. These tests pin the “code → copy” mapping so it does not drift,
// and unknown codes never surface English diagnostics or raw codes to the user.

function migration(overrides: Partial<StorageMigrationStatusV1> = {}): StorageMigrationStatusV1 {
  return {
    sourceRoot: "C:\\Users\\me\\AppData\\Roaming\\com.aimingcookie.desktop",
    targetRoot: "D:\\ACData",
    phase: "running",
    movedEntries: [],
    pendingEntries: [],
    totalBytes: 0,
    copiedBytes: 0,
    error: null,
    updatedAt: "2026-09-28T00:00:00Z",
    ...overrides,
  };
}

test("storage location error codes map to localized sentences, never to raw codes", () => {
  const fallback = translate("zh-CN", STORAGE_LOCATION_UNKNOWN_ERROR);
  const codes = [
    "storage_location.not_absolute",
    "storage_location.not_a_directory",
    "storage_location.create_failed",
    "storage_location.not_writable",
    "storage_location.nested",
    "storage_location.write_failed",
    "storage_location.migration_in_progress",
    "storage_location.migration_unfinished",
    "storage_location.outside_app_data",
  ];
  for (const code of codes) {
    const message = storageLocationErrorMessage(code);
    assert.notEqual(message, code, `${code} must map to a sentence`);
    assert.ok(message.trim().length > 0);
    // Apart from the fallback code itself, no known code should land on the fallback sentence (guards against missing mappings/key drift).
    assert.notEqual(message, fallback, `${code} has no dedicated sentence`);
  }
  assert.equal(storageLocationErrorMessage("storage_location.errorUnknown"), fallback);
});

test("insufficient space reports both required and available bytes in human units", () => {
  const message = storageLocationErrorMessage({
    code: "storage_location.insufficient_space",
    requiredBytes: 200 * 1024 * 1024,
    availableBytes: 40 * 1024 * 1024,
  });
  assert.match(message, /200\.0 MB/);
  assert.match(message, /40\.0 MB/);
  // When numbers are missing, fall back to the generic sentence instead of showing the {required} placeholder verbatim.
  const bare = storageLocationErrorMessage({ code: "storage_location.insufficient_space" });
  assert.doesNotMatch(bare, /\{required\}|\{available\}/);
  assert.doesNotMatch(bare, /_|storage_location/);
});

test("unknown or malformed invoke failures degrade to the generic sentence", () => {
  const fallback = translate("zh-CN", STORAGE_LOCATION_UNKNOWN_ERROR);
  assert.equal(storageLocationErrorMessage("some_unknown_code"), fallback);
  assert.equal(storageLocationErrorMessage(undefined), fallback);
  assert.equal(storageLocationErrorMessage(new Error("boom")), fallback);
});

test("byte formatting matches the settings screen magnitude convention", () => {
  assert.equal(formatStorageBytes(0), "0 B");
  assert.equal(formatStorageBytes(-5), "0 B");
  assert.equal(formatStorageBytes(512), "512 B");
  assert.equal(formatStorageBytes(1024), "1.0 KB");
  assert.equal(formatStorageBytes(1536), "1.5 KB");
  assert.equal(formatStorageBytes(1024 ** 3 * 2.5), "2.5 GB");
});

test("migration progress is only reported while running with a known total", () => {
  assert.equal(migrationPercent(migration({ totalBytes: 0 })), null);
  assert.equal(migrationPercent(migration({ phase: "done", totalBytes: 100, copiedBytes: 100 })), null);
  assert.equal(migrationPercent(migration({ totalBytes: 200, copiedBytes: 50 })), 25);
  assert.equal(migrationPercent(migration({ totalBytes: 200, copiedBytes: 250 })), 100);
});

test("known migration failure prefixes translate; unknown causes stay generic", () => {
  const expectZh = (error: string) => translate("zh-CN", migrationFailureKey(migration({ error })));
  assert.match(expectZh("insufficient_space: need 1 bytes + headroom, available 0 bytes"), /not enough space/);
  assert.match(expectZh("source_missing: D:\\gone"), /the source data folder is missing/);
  assert.match(expectZh("target_unavailable: denied"), /not writable/);
  assert.match(expectZh("runs: byte mismatch at runs/7/video.mp4"), /unknown cause/);
  assert.match(expectZh(""), /unknown cause/);
});

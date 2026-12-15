/**
 * Custom data storage location (frontend client for the desktop shell's storage_location module).
 *
 * The Rust shell is authoritative: it resolves the “effective data root” (the custom root when the pointer file is valid
 * and the custom root is usable, otherwise it falls back to the default root); the shell's own writes and child-process DATA_ROOT always use the effective root. The frontend does only three things:
 * read status, write the location, and translate stable codes into copy in the current language (the shell holds no natural language).
 *
 * Switching the effective root only takes effect after a restart (migration runs at restart), so there is no illusion of “takes effect immediately” here:
 * when `restartRequired` is true the UI only prompts for a restart, and migration progress is shown live via `migration`.
 * `partial` = a migration pass finished but some entries were locked (os error 32/33) and remain pending:
 * no data is lost; migration resumes automatically on next launch.
 */

import { invoke } from "@tauri-apps/api/core";

import { isDesktopRuntime } from "./desktop";
import { t, type MessageKey } from "./i18n/core";

export type StorageMigrationPhase =
  | "planned"
  | "running"
  | "done"
  | "partial"
  | "failed";

export interface StorageMigrationStatusV1 {
  sourceRoot: string;
  targetRoot: string;
  phase: StorageMigrationPhase;
  movedEntries: string[];
  pendingEntries: string[];
  totalBytes: number;
  copiedBytes: number;
  error: string | null;
  updatedAt: string;
}

export interface StorageLocationStatusV1 {
  /** Effective data root (the one used for shell writes and child-process DATA_ROOT). */
  effectiveRoot: string;
  /** Default data root (where the pointer file lives; the effective root when no custom root is set). */
  defaultRoot: string;
  /** Custom root requested by the user; null = use the default location. */
  customRoot: string | null;
  /** Requested location ≠ effective root: switches only after restart (data is migrated automatically then). */
  restartRequired: boolean;
  migration: StorageMigrationStatusV1 | null;
}

/** Stable error code returned by the shell → dictionary key (unknown codes use a fallback key instead of echoing the raw code). */
const STORAGE_LOCATION_ERROR_KEYS: Record<string, MessageKey> = {
  "storage_location.not_absolute": "settings.storage.location.errorNotAbsolute",
  "storage_location.not_a_directory": "settings.storage.location.errorNotDirectory",
  "storage_location.create_failed": "settings.storage.location.errorCreateFailed",
  "storage_location.not_writable": "settings.storage.location.errorNotWritable",
  "storage_location.nested": "settings.storage.location.errorNested",
  "storage_location.write_failed": "settings.storage.location.errorWriteFailed",
  "storage_location.migration_in_progress": "settings.storage.location.errorMigrationInProgress",
  "storage_location.migration_unfinished": "settings.storage.location.errorMigrationUnfinished",
  "storage_location.insufficient_space": "settings.storage.location.errorInsufficientSpace",
  "storage_location.outside_app_data": "settings.storage.location.errorOutsideAppData",
};

export const STORAGE_LOCATION_UNKNOWN_ERROR: MessageKey = "settings.storage.location.errorUnknown";

/** Shape of the shell's error response: stable code + optional numbers (required/available bytes when space is insufficient). */
export interface StorageLocationErrorV1 {
  code: string;
  requiredBytes?: number;
  availableBytes?: number;
}

function parseStorageLocationError(reason: unknown): StorageLocationErrorV1 | null {
  if (typeof reason === "string") return { code: reason };
  if (reason && typeof reason === "object" && typeof (reason as { code?: unknown }).code === "string") {
    const value = reason as { code: string; requiredBytes?: unknown; availableBytes?: unknown };
    return {
      code: value.code,
      requiredBytes: typeof value.requiredBytes === "number" ? value.requiredBytes : undefined,
      availableBytes: typeof value.availableBytes === "number" ? value.availableBytes : undefined,
    };
  }
  return null;
}

/** Stable code → copy in the current language; unknown codes get a fallback sentence (never show raw codes or English diagnostics to the user). */
export function storageLocationErrorMessage(reason: unknown): string {
  const error = parseStorageLocationError(reason);
  if (!error) return t(STORAGE_LOCATION_UNKNOWN_ERROR);
  if (error.code === "storage_location.insufficient_space") {
    // When numbers are missing, do not render the sentence with placeholders (missing interpolation args would show {required} verbatim).
    if (error.requiredBytes == null || error.availableBytes == null) {
      return t("settings.storage.location.errorInsufficientSpaceUnknown");
    }
    return t("settings.storage.location.errorInsufficientSpace", {
      required: formatStorageBytes(error.requiredBytes),
      available: formatStorageBytes(error.availableBytes),
    });
  }
  return t(STORAGE_LOCATION_ERROR_KEYS[error.code] ?? STORAGE_LOCATION_UNKNOWN_ERROR);
}

/** Bytes → human-readable unit (B/KB/MB/GB, one decimal); same convention as the usage display on the settings page. */
export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function isDesktopStorageLocationAvailable(): boolean {
  return isDesktopRuntime();
}

export async function getStorageLocationStatus(): Promise<StorageLocationStatusV1> {
  if (!isDesktopRuntime()) {
    throw new Error("Storage location is only available in the desktop app");
  }
  return invoke<StorageLocationStatusV1>("desktop_storage_location_status");
}

/** Set the storage location: `null` = restore the default location. Throws an already-localized message when shell validation fails. */
export async function setStorageLocation(path: string | null): Promise<StorageLocationStatusV1> {
  if (!isDesktopRuntime()) {
    throw new Error("Storage location is only available in the desktop app");
  }
  return invoke<StorageLocationStatusV1>("desktop_set_storage_location", { path }).catch(
    (reason: unknown) => {
      throw new Error(storageLocationErrorMessage(reason));
    },
  );
}

/** Copy to clipboard; returns false when the non-WebView2 fallback path (execCommand) fails. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the fallback path below.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

/** Migration progress percentage (0-100); null when the data size is unknown or migration has ended (no fabricated progress). */
export function migrationPercent(migration: StorageMigrationStatusV1): number | null {
  if (migration.phase !== "running" || migration.totalBytes <= 0) return null;
  return Math.min(100, Math.round((migration.copiedBytes / migration.totalBytes) * 100));
}

/** Migration failure reason → dictionary key: only the shell's known prefixes are translated; everything else maps to “unknown reason”. */
export function migrationFailureKey(migration: StorageMigrationStatusV1): MessageKey {
  const error = migration.error ?? "";
  if (error.startsWith("insufficient_space")) return "settings.storage.location.failureSpace";
  if (error.startsWith("source_missing")) return "settings.storage.location.failureSourceMissing";
  if (error.startsWith("target_unavailable")) return "settings.storage.location.failureTarget";
  return "settings.storage.location.failureUnknown";
}

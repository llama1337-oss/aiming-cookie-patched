//! Custom data storage location (custom root).
//!
//! The Rust shell is the sole authority on the data root: the default root comes from Tauri
//! `app_data_dir()`. Users can move the data root in Settings (only between locations inside the
//! user's `%LOCALAPPDATA%`/`%APPDATA%`, see the security note below); the pointer file
//! `storage-location.json` **must stay in the default root** (it points elsewhere, so it cannot
//! itself be moved). Its content looks like:
//!
//! ```json
//! {"schema":1,"custom_root":"D:\\ACData","updated_at":"2026-09-28T00:00:00Z"}
//! ```
//!
//! Effective root resolution (`resolve_effective_root`): no pointer / corrupt pointer / custom
//! root unusable → fall back to the default root and log a single line; a bad pointer must never
//! block startup. If the custom root does not exist it is created automatically.
//!
//! Migration is driven by the **migration record** (`storage-migration.json`, in the default root
//! alongside the pointer): when the location is changed in Settings, it records the source (the
//! effective root at that time, where the data actually lives) and the target (the new location),
//! and the move is performed per the record on restart. This way "restore default location" also
//! knows which custom root the data was in, without inferring it from the pointer. Move procedure,
//! per top-level entry: "per-file comparison (newer mtime wins: copy only if the target is missing
//! or the source is newer, copies use atomic replace) → per-file reconciliation (file count + byte
//! count; if bytes differ but the target mtime is not older than the source, the target wins and
//! it is recorded in superseded_files) → delete the source only on success". While a migration is
//! pending the effective root is already the target root, so **new writes on the target side are
//! authoritative** (newer mtime wins; known edge case: FAT/exFAT mtime granularity is 2 seconds, so
//! ordering within the same granule cannot be distinguished and the target always wins); the
//! target's new data is never rolled back with the old source; **the source is never deleted if
//! reconciliation fails**. Single-entry failures fall into two classes: file in use (os error
//! 32/33, sharing violation/byte lock, routinely held by our own backend and sidecars) only leaves
//! that entry pending while the rest continue moving, and if pending is non-empty at the end the
//! result is `partial` (migration resumes on next startup); any other failure stops the whole
//! migration (`failed`), leaving the source intact.
//!
//! Root-level **runtime artifacts are not migrated** (see the constant's comment for per-item
//! reasons for `MIGRATION_SKIP_ENTRIES`): they are either created and held open by this app's own
//! processes at startup (moving = guaranteed self-lock failure, the direct cause of the 2026-09-29
//! real-machine P0), or transient files rebuilt/rewritten on every startup, or metadata whose
//! authoritative location is the default root (location pointer, migration record). As a
//! compromise, at the end of migration any files in the old `logs/` still missing from the target
//! are **copied** over (no verification, source not deleted) to preserve historical log continuity
//! for the diagnostics bundle; logs have a rotation cap (MB-scale), so leaving them in place has
//! negligible disk impact.
//!
//! Security: the app runs elevated (`requireAdministrator`), but the pointer and the migration
//! record live in the user-writable default root, and a migration copies every entry of the
//! source and then deletes it. Without a check, any process of the user could rewrite the record
//! and make the elevated app copy and delete protected directories. A move is therefore only
//! planned (`set_location`) or performed (`start_pending_migration`) when both roots resolve
//! strictly inside `%LOCALAPPDATA%` or `%APPDATA%` (`migration_root_allowed`); a record naming
//! anything else is marked failed (`untrusted_root`), the error is logged and nothing is touched.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

/// Pointer file name. Always located in the default data root (`app_data_dir()`).
pub const STORAGE_LOCATION_FILE_NAME: &str = "storage-location.json";
/// Migration record file name. Lives in the default root alongside the pointer.
pub const STORAGE_MIGRATION_FILE_NAME: &str = "storage-migration.json";
/// Pointer schema version.
pub const STORAGE_LOCATION_SCHEMA: u32 = 1;
/// Migration pre-check headroom: free bytes the target drive must have beyond the total source data.
const MIGRATION_FREE_SPACE_HEADROOM_BYTES: u64 = 64 * 1024 * 1024;
/// Retry count and interval when writing the migration record fails (concurrent-read sharing
/// violations are transient).
const MIGRATION_WRITE_ATTEMPTS: u8 = 5;
const MIGRATION_WRITE_RETRY_DELAY: std::time::Duration = std::time::Duration::from_millis(20);
/// Directory name not moved during migration (for historical log merging see `merge_legacy_logs`).
const MIGRATION_LOG_DIR_NAME: &str = "logs";
/// Root-level entries not migrated (directory names include `logs/`): runtime artifacts of the
/// shell/backend/sidecars. Moving them only does harm: they either inevitably hit handles held by
/// this app's own processes (guaranteed self-lock failure), or are transient files rebuilt/rewritten
/// on every startup, or their authoritative location is the default root.
/// Per-item reasons:
/// - `.runtime.lock`: the backend process creates it at startup and holds an exclusive byte lock
///   until exit (prevents two instances clobbering the same root). Migration starts concurrently
///   with the backend on the same machine, so moving it always ends in a sharing violation/lock
///   failure (2026-09-29 real-machine P0: aborted at the first entry, the whole migration always
///   failed); the lock for the new root is created by the backend itself at startup.
/// - `desktop-runtime.json`: runtime config the shell writes for child processes, rewritten on
///   every startup.
/// - `coach-debug.log` / `coach-error.log`: logs continuously appended by the coach sidecar process;
///   the handle stays open, so copy + reconcile is semantically meaningless (same as `logs/`).
/// - `logs/`: the shell's log handle binds to the effective root early in startup, and the
///   shell/Python/sidecar processes append concurrently, so it cannot be reconciled.
/// - `storage-location.json`: location pointer; its authoritative location is the default root, it
///   cannot itself be moved.
/// - `storage-migration.json`: migration record, the basis for resuming migration; must never be
///   touched.
const MIGRATION_SKIP_ENTRIES: &[&str] = &[
    ".runtime.lock",
    "desktop-runtime.json",
    "coach-debug.log",
    "coach-error.log",
    MIGRATION_LOG_DIR_NAME,
    STORAGE_LOCATION_FILE_NAME,
    STORAGE_MIGRATION_FILE_NAME,
];
/// Temp file suffix for atomic copy: the temp is named `.{target file name}.acmigration-tmp`, in the
/// same directory as the target; cleaned up on write failure, and crash leftovers are swept by
/// `cleanup_migration_temps` when a resumed migration starts.
const MIGRATION_TEMP_SUFFIX: &str = ".acmigration-tmp";
/// Cap on superseded_files (the target-wins list) entries: the migration record file is polled by
/// the Settings page and repeatedly serialized, so an abnormal number of concurrent rewrites must
/// not bloat it; entries beyond the cap only show up in the diag summary count.
const SUPERSEDED_FILES_LIMIT: usize = 200;

pub const MIGRATION_PHASE_PLANNED: &str = "planned";
pub const MIGRATION_PHASE_RUNNING: &str = "running";
pub const MIGRATION_PHASE_DONE: &str = "done";
pub const MIGRATION_PHASE_PARTIAL: &str = "partial";
pub const MIGRATION_PHASE_FAILED: &str = "failed";
/// Error prefix recorded when a migration record names a root outside the allowed locations (see
/// `migration_root_allowed`).
const MIGRATION_ERROR_UNTRUSTED_ROOT: &str = "untrusted_root";

// ── Pointer ────────────────────────────────────────────────────────────────────

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct StorageLocationPointer {
    pub schema: u32,
    pub custom_root: Option<String>,
    pub updated_at: String,
}

/// Parse the pointer. Bad JSON / schema mismatch / invalid custom_root → `None` (use default).
pub fn parse_pointer(bytes: &[u8]) -> Option<StorageLocationPointer> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let object = value.as_object()?;
    if object.get("schema")?.as_u64()? != STORAGE_LOCATION_SCHEMA as u64 {
        return None;
    }
    let custom_root = match object.get("custom_root") {
        Some(serde_json::Value::Null) | None => None,
        Some(serde_json::Value::String(text)) if !text.trim().is_empty() => {
            Some(text.trim().to_string())
        }
        // Empty string means "no custom root set"; any other type (number/object) is a bad pointer.
        Some(serde_json::Value::String(_)) => None,
        Some(_) => return None,
    };
    Some(StorageLocationPointer {
        schema: STORAGE_LOCATION_SCHEMA,
        custom_root,
        updated_at: object
            .get("updated_at")
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string(),
    })
}

/// Read pointer from the default root; `(None, None)` = no pointer (use default),
/// `(None, Some(reason))` = bad pointer.
pub fn read_pointer(default_root: &Path) -> (Option<StorageLocationPointer>, Option<String>) {
    let bytes = match fs::read(default_root.join(STORAGE_LOCATION_FILE_NAME)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return (None, None),
        Err(error) => return (None, Some(format!("unreadable: {error}"))),
    };
    match parse_pointer(&bytes) {
        Some(pointer) => (Some(pointer), None),
        None => (None, Some("malformed".to_string())),
    }
}

/// Atomically write the pointer. `custom_root = None` means "restore default location".
pub fn write_pointer(default_root: &Path, custom_root: Option<&str>) -> Result<(), String> {
    let pointer = StorageLocationPointer {
        schema: STORAGE_LOCATION_SCHEMA,
        custom_root: custom_root.map(|value| value.to_string()),
        updated_at: now_iso_like(),
    };
    let payload = serde_json::to_vec_pretty(&pointer)
        .map_err(|_| "storage_location.serialize_failed".to_string())?;
    crate::atomic_write_file(&default_root.join(STORAGE_LOCATION_FILE_NAME), &payload)
        .map_err(|error| format!("storage_location.write_failed: {error}"))
}

/// Custom root usability: absolute path, not a file, creatable, writable. Returns stable error codes.
pub fn custom_root_is_usable(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("storage_location.not_absolute".to_string());
    }
    if path.is_file() {
        return Err("storage_location.not_a_directory".to_string());
    }
    if !path.exists() {
        fs::create_dir_all(path).map_err(|_| "storage_location.create_failed".to_string())?;
    }
    // Verify write permission with a one-off probe file (on Windows, directory ACL != "creatable").
    let probe = path.join(format!(".aiming-cookie-write-probe-{}", std::process::id()));
    match fs::write(&probe, b"probe") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            Ok(())
        }
        Err(_) => Err("storage_location.not_writable".to_string()),
    }
}

/// Validate and normalize the user-selected storage location: `None` = restore default.
/// Rejects: relative path / points to a file / creation failed (drive letter does not exist) / not
/// writable / nested with the default root (either direction).
pub fn normalize_custom_root(
    default_root: &Path,
    requested: Option<&str>,
) -> Result<Option<String>, String> {
    let Some(requested) = requested.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let candidate = PathBuf::from(requested);
    custom_root_is_usable(&candidate)?;
    if same_path(&candidate, default_root) {
        // Custom root = default root → treated as restore default.
        return Ok(None);
    }
    if is_ancestor(&candidate, default_root) || is_ancestor(default_root, &candidate) {
        // Mutual nesting would make the move self-containing (source contains target or vice
        // versa); reject.
        return Err("storage_location.nested".to_string());
    }
    Ok(Some(candidate.to_string_lossy().into_owned()))
}

/// Strip the Windows extended-length path prefix: on Windows `fs::canonicalize()` returns the
/// `\\?\E:\ACData` (verbatim) form. Once this form is passed out as the effective root (pointer file,
/// child process `DATA_ROOT`, frontend "current location"), the backend's prefix matching of "which
/// files belong to the data root" fails entirely (2026-09-29 real machine: 2.5GB of Run recordings
/// vanished from the usage categories). Strip it uniformly here: `\\?\E:\ACData` → `E:\ACData`,
/// `\\?\UNC\server\share` → `\\server\share`; other forms are returned unchanged. Exception: paths
/// longer than 260 characters (MAX_PATH) after stripping keep the prefix, since Win32 APIs without
/// `\\?\` cannot handle overlong paths; there the prefix is functional, not a leak.
pub fn strip_extended_prefix(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    let stripped = match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => Some(format!(r"\\{rest}")),
        None => text.strip_prefix(r"\\?\").map(str::to_string),
    };
    let Some(stripped) = stripped else {
        return path.to_path_buf();
    };
    if stripped.chars().count() > 260 {
        return path.to_path_buf();
    }
    PathBuf::from(stripped)
}

/// Return the resolved absolute path (already confirmed writable) for direct use.
pub fn resolve_custom_root(requested: &str) -> PathBuf {
    strip_extended_prefix(&fs::canonicalize(requested).unwrap_or_else(|_| PathBuf::from(requested)))
}

/// Resolve the "effective data root": valid pointer + usable custom root → custom root; otherwise
/// the default root. The return value always goes through [`strip_extended_prefix`]: pointers from
/// older versions may already have persisted the `\\?\` form, and when read back it must still be
/// handed to child processes and the frontend in clean form.
pub fn resolve_effective_root(default_root: &Path) -> PathBuf {
    let (pointer, problem) = read_pointer(default_root);
    if let Some(problem) = problem {
        crate::diag_log::write_line(&format!(
            "storage-location: ignoring pointer ({problem}); using default data root {}",
            default_root.display()
        ));
        return strip_extended_prefix(default_root);
    }
    let Some(custom_root) = pointer.and_then(|pointer| pointer.custom_root) else {
        return strip_extended_prefix(default_root);
    };
    let candidate = PathBuf::from(&custom_root);
    if let Err(reason) = custom_root_is_usable(&candidate) {
        crate::diag_log::write_line(&format!(
            "storage-location: ignoring custom root {custom_root} ({reason}); using default data root {}",
            default_root.display()
        ));
        return strip_extended_prefix(default_root);
    }
    if same_path(&candidate, default_root) {
        return strip_extended_prefix(default_root);
    }
    strip_extended_prefix(&candidate)
}

/// Path equivalence comparison (case-insensitive; falls back to literal comparison if the path does
/// not exist).
fn same_path(left: &Path, right: &Path) -> bool {
    let normalize = |path: &Path| -> String {
        let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        resolved
            .to_string_lossy()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    normalize(left) == normalize(right)
}

/// Whether `ancestor` is an ancestor directory of `path` (strict containment, equality excluded).
fn is_ancestor(ancestor: &Path, path: &Path) -> bool {
    let normalize = |value: &Path| -> Vec<String> {
        fs::canonicalize(value)
            .unwrap_or_else(|_| value.to_path_buf())
            .to_string_lossy()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_lowercase()
            .split('\\')
            .map(str::to_string)
            .collect()
    };
    let ancestor = normalize(ancestor);
    let path = normalize(path);
    ancestor.len() < path.len() && path[..ancestor.len()] == ancestor[..]
}

/// Security gate for migration roots (see the module header): a root is accepted only if it
/// resolves to a location strictly inside the user's `%LOCALAPPDATA%` or `%APPDATA%`.
#[cfg(windows)]
fn migration_root_allowed(root: &Path) -> bool {
    let bases: Vec<PathBuf> = ["LOCALAPPDATA", "APPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    root_inside_any(root, &bases)
}

/// Non-Windows builds do not run elevated, so there is no privilege boundary to defend.
#[cfg(not(windows))]
fn migration_root_allowed(_root: &Path) -> bool {
    true
}

/// Whether `root` resolves strictly inside one of `bases` (both sides resolved with
/// [`resolve_for_containment`]; components compared case-insensitively, like Windows paths).
#[cfg(windows)]
fn root_inside_any(root: &Path, bases: &[PathBuf]) -> bool {
    let Some(root) = resolve_for_containment(root) else {
        return false;
    };
    let lowered = |path: &Path| -> Vec<String> {
        path.components()
            .map(|part| part.as_os_str().to_string_lossy().to_lowercase())
            .collect()
    };
    let root = lowered(&root);
    bases
        .iter()
        .filter_map(|base| resolve_for_containment(base))
        .map(|base| lowered(&base))
        .any(|base| base.len() < root.len() && root[..base.len()] == base[..])
}

/// Absolute, `.`/`..`-free form of `path` for containment checks: the deepest existing ancestor
/// is canonicalized, which follows junctions and symlinks (a link inside AppData cannot point the
/// migration somewhere else), and the not-yet-existing remainder is appended. Relative paths and
/// paths with `.`/`..` components yield `None`.
#[cfg(windows)]
fn resolve_for_containment(path: &Path) -> Option<PathBuf> {
    use std::path::Component;
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::CurDir | Component::ParentDir))
    {
        return None;
    }
    let mut existing = path;
    let mut remainder = Vec::new();
    loop {
        if let Ok(mut resolved) = fs::canonicalize(existing) {
            resolved.extend(remainder.iter().rev());
            return Some(resolved);
        }
        remainder.push(existing.file_name()?);
        existing = existing.parent()?;
    }
}

fn now_iso_like() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);
    format_unix_seconds(seconds)
}

/// Epoch seconds → `YYYY-MM-DDTHH:MM:SSZ` (chrono is not a dependency; uses the inverse of
/// days_from_civil).
fn format_unix_seconds(seconds: i64) -> String {
    let days = seconds.div_euclid(86_400);
    let seconds_of_day = seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        seconds_of_day / 3600,
        (seconds_of_day % 3600) / 60,
        seconds_of_day % 60,
    )
}

/// Days since 1970-01-01 → Gregorian date (Howard Hinnant's civil_from_days).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    (if month <= 2 { year + 1 } else { year }, month, day)
}

// ── Migration record ────────────────────────────────────────────────────────────────

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StorageMigrationState {
    /// Root where the data currently lives (the effective root when the record was written).
    pub source_root: String,
    /// Migration target root (the new location requested when the record was written).
    pub target_root: String,
    pub phase: String,
    pub moved_entries: Vec<String>,
    pub pending_entries: Vec<String>,
    /// List of files whose newer target-side version was kept during migration
    /// (`entry name/relative path within entry`). Target winning is the normal outcome of the
    /// newer-wins rule, not a failure; bounded (`SUPERSEDED_FILES_LIMIT`); old record files missing
    /// this field are filled with an empty list.
    #[serde(default)]
    pub superseded_files: Vec<String>,
    /// Total bytes of source data (for precheck and progress).
    pub total_bytes: u64,
    pub copied_bytes: u64,
    pub error: Option<String>,
    pub updated_at: String,
}

/// Stable error code when the migration record cannot be read (returned to the frontend by the
/// status command).
pub fn read_migration_state(default_root: &Path) -> Option<StorageMigrationState> {
    let bytes = fs::read(default_root.join(STORAGE_MIGRATION_FILE_NAME)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Atomically write the migration record. The settings page polls this file, and concurrent reads
/// can make the Windows atomic replace fail with a sharing violation (user-mode replace is not a
/// queued operation), so retry briefly a few times and report only if it still fails.
fn write_migration_state(default_root: &Path, state: &StorageMigrationState) -> Result<(), String> {
    let payload = serde_json::to_vec_pretty(state)
        .map_err(|_| "storage_migration.serialize_failed".to_string())?;
    let path = default_root.join(STORAGE_MIGRATION_FILE_NAME);
    let mut last_error = String::new();
    for attempt in 0..MIGRATION_WRITE_ATTEMPTS {
        match crate::atomic_write_file(&path, &payload) {
            Ok(()) => return Ok(()),
            Err(error) => {
                last_error = error.to_string();
                if attempt + 1 < MIGRATION_WRITE_ATTEMPTS {
                    std::thread::sleep(MIGRATION_WRITE_RETRY_DELAY);
                }
            }
        }
    }
    Err(format!("storage_migration.write_failed: {last_error}"))
}

/// Top-level entries that need moving: excludes the pointer, migration record and logs (see module
/// header comment).
fn migratable_entries(source: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(source) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path
                .file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default();
            !MIGRATION_SKIP_ENTRIES.contains(&name.as_str()) && name != MIGRATION_LOG_DIR_NAME
        })
        .collect();
    paths.sort();
    paths
}

/// Relative file list under the source directory (relative path → byte count). Symlinks are not
/// followed (metadata uses symlink_metadata), so reconciliation does not count external content the
/// links point to.
fn collect_files(root: &Path) -> io::Result<Vec<(PathBuf, u64)>> {
    let mut files = Vec::new();
    let mut queue = vec![root.to_path_buf()];
    while let Some(dir) = queue.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let metadata = entry.metadata()?;
            if metadata.is_dir() {
                queue.push(entry.path());
            } else if metadata.is_file() {
                files.push((entry.path(), metadata.len()));
            }
        }
    }
    Ok(files)
}

fn relative_files(root: &Path, source: &Path) -> io::Result<Vec<(PathBuf, u64)>> {
    Ok(collect_files(source)?
        .into_iter()
        .filter_map(|(path, size)| {
            path.strip_prefix(root)
                .ok()
                .map(|relative| (relative.to_path_buf(), size))
        })
        .collect())
}

fn total_bytes(files: &[(PathBuf, u64)]) -> u64 {
    files.iter().map(|(_, size)| *size).sum()
}

/// Atomic copy: first write to a deterministic temp in the target's directory
/// (`.{file name}.acmigration-tmp`), then atomically replace into place. Two purposes: a crash
/// never leaves a half-written file at the target path (the partial file exists only under the temp
/// name and is swept when a resumed migration starts); placement is an atomic rename, so readers see
/// the target path with either the old content or the complete new content. Preserves the source
/// mtime: a copied file's mtime == source mtime, which naturally serves as the resume criterion (same
/// mtime = already copied in a previous round). Returns whether the copy was actually placed: false =
/// the pre-rename recheck found the target had been concurrently written to a newer version (target
/// wins), so overwriting is abandoned.
fn copy_file(source: &Path, destination: &Path) -> io::Result<bool> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    let file_name = destination
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default();
    let temp = destination.with_file_name(format!(".{file_name}{MIGRATION_TEMP_SUFFIX}"));
    let outcome = (|| -> io::Result<bool> {
        fs::copy(source, &temp)?;
        // Give the temp the source modification time: moving does not change "recently used"
        // ordering, and mtime is the resume criterion.
        let source_modified = fs::metadata(source)
            .and_then(|metadata| metadata.modified())
            .ok();
        if let Some(modified) = source_modified {
            let _ = filetime_set(&temp, modified);
        }
        // Recheck the target mtime before rename to narrow the race window of "target rewritten
        // after comparison": target already newer → target wins, abandon overwrite (also
        // conservatively abandon if the source mtime is unreadable).
        let superseded_by_target = match source_modified {
            Some(source_time) => fs::metadata(destination)
                .and_then(|metadata| metadata.modified())
                .map(|target_time| target_time >= source_time)
                .unwrap_or(false),
            None => true,
        };
        if superseded_by_target {
            return Ok(false);
        }
        crate::atomic_replace(&temp, destination)?;
        Ok(true)
    })();
    // On success the temp has already been renamed away, so this delete is an idempotent no-op; on
    // failure/abandon it cleans up the partial copy.
    let _ = fs::remove_file(&temp);
    outcome
}

/// Windows sharing violation (32) / byte-range lock violation (33): the file is held by another handle.
/// Our own backend (database, `.runtime.lock`) and sidecars (logs) routinely hold these handles
/// during migration. This is normal for concurrent operation, not a fatal error.
fn is_lock_error(error: &io::Error) -> bool {
    matches!(error.raw_os_error(), Some(32) | Some(33))
}

/// Error for migrating a single entry. `locked` marks "file in use (os error 32/33)": such failures
/// only leave the entry in pending and continue with the remaining entries, finishing as `partial`
/// (migration resumes on restart); other errors still halt everything (`failed`, source left intact).
/// `message` is the raw text used for the record and logs.
#[derive(Debug)]
struct MigrationEntryError {
    message: String,
    locked: bool,
}

impl MigrationEntryError {
    fn other(message: String) -> Self {
        Self {
            message,
            locked: false,
        }
    }

    fn from_io(context: &str, error: &io::Error) -> Self {
        Self {
            message: format!("{context}: {error}"),
            locked: is_lock_error(error),
        }
    }
}

/// Per-file reconciliation (task criterion: file count + byte count): every file in the source list
/// must exist in the target with the same byte count. Only the source list is compared; extra files
/// in the target (newly written by child processes during migration) do not affect the result,
/// otherwise concurrent writes would keep the migration from ever passing verification. Exception: if
/// the byte count differs but the target mtime is not older than the source (the target side was
/// concurrently rewritten during the migration window), the target wins under the newer-wins rule; it
/// is exempted and the relative path is recorded in the returned superseded list (the source is then
/// deleted along with the whole entry). Any other mismatch stays Err (fail-closed, source left intact).
fn verify_copy(source: &Path, destination: &Path) -> Result<(u64, u64, Vec<String>), String> {
    let files = relative_files(source, source).map_err(|error| format!("scan: {error}"))?;
    let mut missing_relative: Option<PathBuf> = None;
    let mut mismatched: Option<(PathBuf, u64, u64)> = None;
    let mut superseded: Vec<String> = Vec::new();
    for (relative, size) in &files {
        let target = destination.join(relative);
        match fs::metadata(&target) {
            Ok(metadata) if metadata.len() == *size => {}
            Ok(metadata) => {
                let source_time = fs::metadata(source.join(relative))
                    .and_then(|metadata| metadata.modified())
                    .ok();
                let target_time = metadata.modified().ok();
                let target_won = match (source_time, target_time) {
                    (Some(source_time), Some(target_time)) => target_time >= source_time,
                    // If mtime is unreadable we cannot prove the target is newer: stay fail-closed.
                    _ => false,
                };
                if target_won {
                    superseded.push(relative.to_string_lossy().into_owned());
                } else {
                    mismatched.get_or_insert((relative.clone(), *size, metadata.len()));
                }
            }
            Err(_) => {
                missing_relative.get_or_insert(relative.clone());
            }
        }
    }
    if let Some((relative, expected, actual)) = mismatched {
        return Err(format!(
            "byte mismatch at {}: expected {expected}, found {actual}",
            relative.display()
        ));
    }
    if let Some(relative) = missing_relative {
        return Err(format!("missing at target: {}", relative.display()));
    }
    Ok((files.len() as u64, total_bytes(&files), superseded))
}

/// Move the source directory into the target: fill in file by file (mtime newer wins) → reconcile
/// file by file → delete the source only if it passes.
///
/// The target directory is **add-only, never deleted from**: migration runs in the background on
/// restart, and child processes of the same process have already written new data into the target
/// root (new sessions, new logs, new runs); clearing the whole directory would delete them too. During
/// migration, **new target-side writes are authoritative** (mtime newer wins): copy and overwrite only
/// if the target is missing or the source mtime is newer; if the target has the same or newer mtime,
/// keep the target. Same mtime and same byte count is treated as already copied in a previous round
/// (`copy_file` preserves the source mtime); differing byte counts are uniformly exempted by
/// `verify_copy` and recorded in the superseded list. Known edge case: FAT/exFAT mtime granularity is
/// 2 seconds, so ordering within the same granule cannot be distinguished and is always treated as
/// target wins. Better to overwrite less than to roll back new data in the target.
fn migrate_entry(
    source: &Path,
    destination: &Path,
) -> Result<(u64, Vec<String>), MigrationEntryError> {
    let files = relative_files(source, source)
        .map_err(|error| MigrationEntryError::from_io("scan", &error))?;
    for (relative, _) in &files {
        let target = destination.join(relative);
        // Resume criterion (mtime newer wins): copy only if the target is missing or the source is
        // newer; never touch the target if it has the same or a newer mtime.
        if let Ok(target_metadata) = fs::metadata(&target) {
            let source_time = fs::metadata(source.join(relative))
                .and_then(|metadata| metadata.modified())
                .ok();
            let target_time = target_metadata.modified().ok();
            let source_wins = match (source_time, target_time) {
                (Some(source_time), Some(target_time)) => source_time > target_time,
                // mtime unreadable: no evidence, no overwrite; conservatively treat as target wins.
                _ => false,
            };
            if !source_wins {
                continue;
            }
        }
        // false = the pre-rename recheck found the target already newer (target wins); exempted and
        // recorded by the reconciliation below.
        let _copied = copy_file(&source.join(relative), &target).map_err(|error| {
            MigrationEntryError::from_io(&format!("copy {}", relative.display()), &error)
        })?;
    }
    let (_, bytes, superseded) =
        verify_copy(source, destination).map_err(MigrationEntryError::other)?;
    // Only delete the source once reconciliation passes (per-file byte counts match; files rewritten
    // on the target side are exempted as target-wins); on failure stop here and leave the source
    // untouched. Deleting the source can also hit a still-held handle (e.g. an open database)
    // → likewise treated as locked and left in pending.
    fs::remove_dir_all(source)
        .map_err(|error| MigrationEntryError::from_io("remove source", &error))?;
    Ok((bytes, superseded))
}

/// Single-file entry migration: same newer-wins rule, reconcile before deleting the source. Returns
/// (bytes, target-wins list -- for a single-file entry that is just the file name itself).
fn migrate_file(
    source: &Path,
    destination: &Path,
) -> Result<(u64, Vec<String>), MigrationEntryError> {
    let source_metadata = fs::metadata(source)
        .map_err(|error| MigrationEntryError::from_io("stat", &error))?;
    let size = source_metadata.len();
    let source_time = source_metadata.modified().ok();
    let name = source
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default();
    if let Ok(target_metadata) = fs::metadata(destination) {
        let target_time = target_metadata.modified().ok();
        let source_wins = match (source_time, target_time) {
            (Some(source_time), Some(target_time)) => source_time > target_time,
            // mtime unreadable: no evidence, no overwrite; conservatively treat as target wins.
            _ => false,
        };
        if !source_wins {
            // Same mtime and size = already copied last round (copy_file keeps source mtime): just
            // delete source.
            if target_metadata.len() == size {
                fs::remove_file(source)
                    .map_err(|error| MigrationEntryError::from_io("remove source", &error))?;
                return Ok((size, Vec::new()));
            }
            // Target is newer (or same mtime, different content): target wins; don't overwrite, add
            // to list.
            fs::remove_file(source)
                .map_err(|error| MigrationEntryError::from_io("remove source", &error))?;
            return Ok((size, vec![name]));
        }
    }
    // false = re-check before rename found the target already updated (target wins); keep target,
    // delete source.
    let copied = copy_file(source, destination)
        .map_err(|error| MigrationEntryError::from_io("copy", &error))?;
    if !copied {
        fs::remove_file(source)
            .map_err(|error| MigrationEntryError::from_io("remove source", &error))?;
        return Ok((size, vec![name]));
    }
    let target_metadata = fs::metadata(destination)
        .map_err(|error| MigrationEntryError::from_io("verify", &error))?;
    if target_metadata.len() != size {
        // Target was concurrently rewritten after the copy: target mtime not older than source →
        // target wins, keep the new content and delete the source; otherwise reconciliation fails,
        // fail-closed (source left untouched).
        let target_won = match (source_time, target_metadata.modified().ok()) {
            (Some(source_time), Some(target_time)) => target_time >= source_time,
            _ => false,
        };
        if target_won {
            fs::remove_file(source)
                .map_err(|error| MigrationEntryError::from_io("remove source", &error))?;
            return Ok((size, vec![name]));
        }
        return Err(MigrationEntryError::other(format!(
            "byte mismatch: expected {size}, found {}",
            target_metadata.len()
        )));
    }
    fs::remove_file(source)
        .map_err(|error| MigrationEntryError::from_io("remove source", &error))?;
    Ok((size, Vec::new()))
}

/// Free space on the target drive (bytes). Returns None if unavailable (skip precheck, don't block
/// migration).
#[cfg(windows)]
fn available_space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use winapi::shared::ntdef::ULARGE_INTEGER;
    use winapi::um::fileapi::GetDiskFreeSpaceExW;

    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free: ULARGE_INTEGER = unsafe { std::mem::zeroed() };
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then(|| unsafe { *free.QuadPart_mut() })
}

#[cfg(not(windows))]
fn available_space(_path: &Path) -> Option<u64> {
    None
}

/// Total bytes of a directory (for the precheck).
pub fn directory_total_bytes(root: &Path) -> u64 {
    collect_files(root)
        .map(|files| total_bytes(&files))
        .unwrap_or(0)
}

/// Total bytes of top-level entries to migrate (basis for progress and precheck: excludes skipped
/// items like logs and the pointer).
fn entries_total_bytes(entries: &[PathBuf]) -> u64 {
    entries
        .iter()
        .map(|path| {
            if path.is_dir() {
                directory_total_bytes(path)
            } else {
                fs::metadata(path)
                    .map(|metadata| metadata.len())
                    .unwrap_or(0)
            }
        })
        .sum()
}

/// Pre-migration check: target drive free space must fit the total source data + headroom.
pub fn precheck_free_space(source_root: &Path, target_root: &Path) -> Result<(), (u64, u64)> {
    let required = directory_total_bytes(source_root);
    match available_space(target_root) {
        Some(free) if free < required.saturating_add(MIGRATION_FREE_SPACE_HEADROOM_BYTES) => {
            Err((required, free))
        }
        _ => Ok(()),
    }
}

/// Set the file modification time: migration doesn't change the "recently used" ordering (std's
/// `File::set_modified`).
fn filetime_set(path: &Path, modified: SystemTime) -> io::Result<()> {
    std::fs::OpenOptions::new()
        .write(true)
        .open(path)?
        .set_modified(modified)
}

/// File-level merge of the legacy log directory: copy over same-named files missing on the target,
/// no verification, no source deletion. The sole purpose is to let the diagnostics bundle still read
/// historical logs after a location change (failure only writes one log line).
fn merge_legacy_logs(source_root: &Path, target_root: &Path) {
    let source_logs = source_root.join(MIGRATION_LOG_DIR_NAME);
    if !source_logs.is_dir() {
        return;
    }
    let target_logs = target_root.join(MIGRATION_LOG_DIR_NAME);
    if fs::create_dir_all(&target_logs).is_err() {
        return;
    }
    let Ok(entries) = fs::read_dir(&source_logs) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let target = target_logs.join(entry.file_name());
        if target.exists() || !entry.path().is_file() {
            continue;
        }
        let _ = fs::copy(entry.path(), &target);
    }
}

/// Sweep atomic-copy temps (`.name.acmigration-tmp`) left by crashes in the target tree: temps sit
/// in the same directory as their target and may be nested at any level. If deletion fails, leave
/// them (hidden files, excluded from reconciliation, harmless).
fn cleanup_migration_temps(root: &Path) {
    let Ok(files) = collect_files(root) else {
        return;
    };
    for (path, _) in files {
        let is_temp = path
            .file_name()
            .is_some_and(|name| name.to_string_lossy().ends_with(MIGRATION_TEMP_SUFFIX));
        if is_temp {
            let _ = fs::remove_file(path);
        }
    }
}

/// Run the migration (called on a background thread at restart).
pub fn run_migration(
    default_root: &Path,
    source_root: &Path,
    target_root: &Path,
    mut state: StorageMigrationState,
) -> StorageMigrationState {
    let fail = |mut state: StorageMigrationState, message: String| -> StorageMigrationState {
        state.phase = MIGRATION_PHASE_FAILED.to_string();
        state.error = Some(message.clone());
        state.updated_at = now_iso_like();
        let _ = write_migration_state(default_root, &state);
        crate::diag_log::write_line(&format!("storage-migration: failed: {message}"));
        state
    };

    if same_path(source_root, target_root) {
        state.phase = MIGRATION_PHASE_DONE.to_string();
        state.pending_entries = Vec::new();
        state.error = None;
        state.updated_at = now_iso_like();
        let _ = write_migration_state(default_root, &state);
        return state;
    }
    if let Err(error) = fs::create_dir_all(target_root) {
        return fail(state, format!("target_unavailable: {error}"));
    }
    // When resuming, first sweep half-copied temps left on the target by a previous crash (atomic
    // copy landing spots).
    cleanup_migration_temps(target_root);
    if let Err((required, available)) = precheck_free_space(source_root, target_root) {
        return fail(
            state,
            format!(
                "insufficient_space: need {required} bytes + headroom, available {available} bytes"
            ),
        );
    }

    let entries = migratable_entries(source_root);
    let pending: Vec<String> = entries
        .iter()
        .map(|path| {
            path.file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default()
        })
        .collect();
    state.phase = MIGRATION_PHASE_RUNNING.to_string();
    state.pending_entries = pending.clone();
    state.total_bytes = entries_total_bytes(&entries);
    state.copied_bytes = 0;
    state.moved_entries = Vec::new();
    state.superseded_files = Vec::new();
    state.error = None;
    state.updated_at = now_iso_like();
    if let Err(error) = write_migration_state(default_root, &state) {
        return fail(state, error);
    }

    let mut moved: Vec<String> = Vec::new();
    let mut copied_bytes = 0u64;
    let mut superseded_count = 0usize;
    for path in &entries {
        let name = path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_default();
        let destination = target_root.join(&name);
        let result = if path.is_dir() {
            migrate_entry(path, &destination)
        } else {
            migrate_file(path, &destination)
        };
        match result {
            Ok((bytes, entry_superseded)) => {
                copied_bytes += bytes;
                moved.push(name.clone());
                // Target-wins list: entry name used as prefix to locate the top-level entry; bounded,
                // entries beyond the limit only count toward the diag summary.
                superseded_count += entry_superseded.len();
                for relative in entry_superseded {
                    if state.superseded_files.len() < SUPERSEDED_FILES_LIMIT {
                        state.superseded_files.push(
                            Path::new(&name)
                                .join(relative)
                                .to_string_lossy()
                                .into_owned(),
                        );
                    }
                }
            }
            // File in use (os error 32/33): leave the entry in pending, keep moving the rest.
            // Lesson from the 0929 real machine: giving up entirely on the first failed entry made
            // the flow fail on every launch.
            Err(error) if error.locked => {
                crate::diag_log::write_line(&format!(
                    "storage-migration: {name} is in use, left pending for next launch ({})",
                    error.message
                ));
            }
            Err(error) => {
                state.moved_entries = moved;
                state.pending_entries = pending
                    .iter()
                    .filter(|entry| !state.moved_entries.contains(entry))
                    .cloned()
                    .collect();
                state.copied_bytes = copied_bytes;
                return fail(state, format!("{name}: {}", error.message));
            }
        }
        state.moved_entries = moved.clone();
        state.pending_entries = pending
            .iter()
            .filter(|entry| !moved.contains(entry))
            .cloned()
            .collect();
        state.copied_bytes = copied_bytes;
        state.updated_at = now_iso_like();
        if let Err(error) = write_migration_state(default_root, &state) {
            return fail(state, error);
        }
        if moved.contains(&name) {
            crate::diag_log::write_line(&format!(
                "storage-migration: moved {name} ({} bytes) to {}",
                copied_bytes,
                target_root.display()
            ));
        }
    }

    // Target-wins summary: the full list is in the migration record (bounded); diag only gets one
    // bounded summary.
    if superseded_count > 0 {
        let samples: Vec<String> = state.superseded_files.iter().take(8).cloned().collect();
        crate::diag_log::write_line(&format!(
            "storage-migration: {} file(s) kept the newer target version (target wins on mtime): {}{}",
            superseded_count,
            samples.join(", "),
            if state.superseded_files.len() > 8 { ", ..." } else { "" }
        ));
    }

    // Some entries are still in use and couldn't be moved: phase=partial, the pointer keeps the target
    // direction written by set_location (refreshed only when migration completes), and
    // start_pending_migration resumes on next launch.
    if !state.pending_entries.is_empty() {
        state.phase = MIGRATION_PHASE_PARTIAL.to_string();
        state.error = Some(format!(
            "locked_entries: {}",
            state.pending_entries.join(", ")
        ));
        state.updated_at = now_iso_like();
        if let Err(error) = write_migration_state(default_root, &state) {
            crate::diag_log::write_line(&format!(
                "storage-migration: partial but status write failed: {error}"
            ));
        }
        crate::diag_log::write_line(&format!(
            "storage-migration: partial; {} entries in use, resumes next launch ({} -> {})",
            state.pending_entries.len(),
            source_root.display(),
            target_root.display()
        ));
        return state;
    }

    // Special handling for the log directory: only fill in historical logs missing on the target,
    // no move or delete.
    merge_legacy_logs(source_root, target_root);

    state.phase = MIGRATION_PHASE_DONE.to_string();
    state.moved_entries = moved;
    state.pending_entries = Vec::new();
    state.copied_bytes = copied_bytes;
    state.error = None;
    state.updated_at = now_iso_like();
    if let Err(error) = write_migration_state(default_root, &state) {
        crate::diag_log::write_line(&format!(
            "storage-migration: migrated but status write failed: {error}"
        ));
    }
    // Migration success = the pointer's location truly takes effect: atomically rewrite the pointer
    // once (refreshing updated_at). If the target is the default root, write null ("restore
    // default" semantics, rather than recording the default root as a custom root).
    let pointer_target =
        (!same_path(target_root, default_root)).then(|| target_root.to_string_lossy().into_owned());
    if let Err(error) = write_pointer(default_root, pointer_target.as_deref()) {
        crate::diag_log::write_line(&format!(
            "storage-migration: migrated but pointer refresh failed: {error}"
        ));
    }
    crate::diag_log::write_line(&format!(
        "storage-migration: complete; {} -> {}",
        source_root.display(),
        target_root.display()
    ));
    state
}

// ── Tauri state and command support ────────────────────────────────────────────────────

/// Settings command error: returns only a stable code + optional numbers (text lives in the
/// frontend dictionary).
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StorageLocationError {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub available_bytes: Option<u64>,
}

impl StorageLocationError {
    fn code(code: &str) -> Self {
        Self {
            code: code.to_string(),
            required_bytes: None,
            available_bytes: None,
        }
    }
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StorageLocationStatus {
    pub effective_root: String,
    pub default_root: String,
    /// Custom root requested in the pointer (may not be in effect yet / migration in progress).
    pub custom_root: Option<String>,
    /// Requested location != effective root: a restart is required to switch.
    pub restart_required: bool,
    pub migration: Option<StorageMigrationState>,
}

/// Whether retargeting is safe while a record is unfinished: only when all data is still in source
/// (source == current effective root) does overwriting the record avoid losing the resume entry point
/// and avoid mistaking the old target for authoritative.
fn retargeting_is_safe(record: &StorageMigrationState, effective_root: &Path) -> bool {
    let source_matches_effective = same_path(Path::new(&record.source_root), effective_root);
    match record.phase.as_str() {
        // Not yet applied by a restart: all data is in source; retargeting is just a change of mind.
        MIGRATION_PHASE_PLANNED => source_matches_effective,
        // Target-side precheck failures (failed to create target dir / insufficient space on target
        // drive) happen before any entry is moved, and only records that never entered the move
        // loop carry this kind of error: records that entered the loop finish with pending = all
        // entries (at least including the failed entry), and later precheck failures only
        // overwrite error without clearing pending. So moved and pending both empty + precheck
        // error = no round ever entered the loop, the old target is at most an empty directory,
        // and source is complete. Non-empty moved (old target already holds authoritative data),
        // non-empty pending (the last round may have partially copied) or source != effective root
        // (new writes after restart already landed in the old target) cannot be allowed;
        // source_missing is naturally blocked by the prefix mismatch (when the source directory is
        // missing we cannot prove the data is still in source).
        MIGRATION_PHASE_FAILED => {
            source_matches_effective
                && record.moved_entries.is_empty()
                && record.pending_entries.is_empty()
                && record.error.as_deref().is_some_and(|error| {
                    error.starts_with("target_unavailable")
                        || error.starts_with("insufficient_space")
                })
        }
        // partial / running: target already written or being written; always resume, never allow.
        _ => false,
    }
}

/// In-shell singleton: default root, effective root and migration state.
pub struct StorageLocationState {
    default_root: PathBuf,
    effective_root: PathBuf,
    migration: Mutex<Option<StorageMigrationState>>,
}

impl StorageLocationState {
    /// Resolve the effective root (a bad pointer is only logged, falling back to default); return
    /// the singleton.
    pub fn initialize(default_root: PathBuf) -> Self {
        let effective_root = resolve_effective_root(&default_root);
        Self {
            default_root,
            effective_root,
            migration: Mutex::new(None),
        }
    }

    pub fn effective_root(&self) -> &Path {
        &self.effective_root
    }

    pub fn status(&self) -> StorageLocationStatus {
        let (pointer, _) = read_pointer(&self.default_root);
        let custom_root = pointer.and_then(|pointer| pointer.custom_root);
        let requested_root = custom_root
            .as_deref()
            .map(PathBuf::from)
            .unwrap_or_else(|| self.default_root.clone());
        let restart_required = !same_path(&requested_root, &self.effective_root);
        // Prefer this process's in-memory migration state (finer byte-level progress), else read
        // the record file.
        let migration = self
            .migration
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
            .or_else(|| read_migration_state(&self.default_root));
        StorageLocationStatus {
            effective_root: self.effective_root.to_string_lossy().into_owned(),
            default_root: self.default_root.to_string_lossy().into_owned(),
            custom_root,
            restart_required,
            migration,
        }
    }

    /// On startup, if there is an unfinished migration record, resume it on a background thread
    /// (not blocking main thread/UI).
    pub fn start_pending_migration(self: &Arc<Self>) {
        let Some(mut state) = read_migration_state(&self.default_root) else {
            return;
        };
        if state.phase == MIGRATION_PHASE_DONE {
            return;
        }
        let source_root = PathBuf::from(&state.source_root);
        let target_root = PathBuf::from(&state.target_root);
        if let Some(untrusted) = [&source_root, &target_root]
            .into_iter()
            .find(|root| !migration_root_allowed(root))
        {
            // The record is user-writable but the move runs elevated: never act on a root
            // outside %LOCALAPPDATA%/%APPDATA% (see migration_root_allowed). Nothing is touched.
            state.phase = MIGRATION_PHASE_FAILED.to_string();
            state.error = Some(format!(
                "{MIGRATION_ERROR_UNTRUSTED_ROOT}: {}",
                untrusted.display()
            ));
            state.updated_at = now_iso_like();
            let _ = write_migration_state(&self.default_root, &state);
            crate::diag_log::write_line(&format!(
                "storage-migration: error: record names {} outside %LOCALAPPDATA%/%APPDATA%; migration aborted",
                untrusted.display()
            ));
            return;
        }
        if !source_root.is_dir() {
            // Source dir missing (external drive not plugged in, etc.): record failed, keep source,
            // wait for next launch.
            state.phase = MIGRATION_PHASE_FAILED.to_string();
            state.error = Some(format!("source_missing: {}", source_root.display()));
            state.updated_at = now_iso_like();
            let _ = write_migration_state(&self.default_root, &state);
            crate::diag_log::write_line(&format!(
                "storage-migration: source missing {}; will retry next launch",
                source_root.display()
            ));
            return;
        }
        if same_path(&source_root, &target_root) {
            let mut state = state;
            state.phase = MIGRATION_PHASE_DONE.to_string();
            state.pending_entries = Vec::new();
            state.updated_at = now_iso_like();
            let _ = write_migration_state(&self.default_root, &state);
            return;
        }
        if let Ok(mut guard) = self.migration.lock() {
            // Set the in-memory state to running before spawning the thread: WebView cannot send
            // commands before setup completes, and afterwards set_location rejects due to
            // migration_running, preventing the user from rewriting the record while a background
            // move is in progress (an overwritten record would make the move go to the old target).
            state.phase = MIGRATION_PHASE_RUNNING.to_string();
            state.updated_at = now_iso_like();
            *guard = Some(state.clone());
        }
        let this = Arc::clone(self);
        std::thread::spawn(move || {
            let finished = run_migration(&this.default_root, &source_root, &target_root, state);
            if let Ok(mut guard) = this.migration.lock() {
                *guard = Some(finished);
            }
        });
    }

    /// Whether a migration is in progress (the settings command uses this to reject concurrent
    /// location changes).
    fn migration_running(&self) -> bool {
        self.migration
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|state| state.phase.clone()))
            .is_some_and(|phase| phase == MIGRATION_PHASE_RUNNING)
    }

    /// Set storage location: validate → precheck space → atomically write pointer + migration
    /// record (restart to apply).
    pub fn set_location(
        &self,
        requested: Option<String>,
    ) -> Result<StorageLocationStatus, StorageLocationError> {
        if self.migration_running() {
            return Err(StorageLocationError::code(
                "storage_location.migration_in_progress",
            ));
        }
        // An unfinished migration record blocks changing the location (including restoring default):
        // the record's source_root points to the old root that still holds data to migrate, and
        // overwriting the record would lose the resume entry point for that data. Two exceptions
        // (data has not yet left source, so overwriting the record is safe): planned and source ==
        // current effective root (not yet applied by a restart); failed and source == current
        // effective root, the error is a target-side precheck error, and moved and pending are
        // both empty (no round ever entered the move loop, see retargeting_is_safe). Everything
        // else (source_missing, entries already moved, last round entered the loop, source !=
        // effective root) is still blocked. done means the old source is cleared, not blocked.
        if let Some(record) = read_migration_state(&self.default_root) {
            if record.phase != MIGRATION_PHASE_DONE
                && !retargeting_is_safe(&record, &self.effective_root)
            {
                return Err(StorageLocationError::code(
                    "storage_location.migration_unfinished",
                ));
            }
        }
        if let Some(problem) = read_pointer(&self.default_root).1 {
            // A bad pointer does not stop the user overwriting with a new location (new pointer
            // atomically replaces it).
            crate::diag_log::write_line(&format!(
                "storage-location: overwriting pointer ({problem})"
            ));
        }
        let normalized = normalize_custom_root(&self.default_root, requested.as_deref())
            .map_err(|code| StorageLocationError::code(&code))?;
        let resolved_effective = match &normalized {
            Some(path) => resolve_custom_root(path),
            None => self.default_root.clone(),
        };
        // Precheck free space on the target drive: reject outright if insufficient (no pointer write).
        if !same_path(&resolved_effective, &self.effective_root) {
            // start_pending_migration refuses roots outside %LOCALAPPDATA%/%APPDATA%, so never plan
            // such a move: the pointer would switch while the data never arrives.
            if !migration_root_allowed(&self.effective_root)
                || !migration_root_allowed(&resolved_effective)
            {
                return Err(StorageLocationError::code(
                    "storage_location.outside_app_data",
                ));
            }
            if let Err((required, available)) =
                precheck_free_space(&self.effective_root, &resolved_effective)
            {
                return Err(StorageLocationError {
                    code: "storage_location.insufficient_space".to_string(),
                    required_bytes: Some(required),
                    available_bytes: Some(available),
                });
            }
        }
        // record-first: persist the migration record (planned) before writing the pointer. If the
        // pointer write fails the record is already there, and start_pending_migration resumes on
        // next launch (run_migration writes the pointer on completion anyway); if the pointer were
        // written first, a failure would leave the pointer at the new root with no migration
        // record, making old data look entirely lost (actually stranded in the old root).
        let state = StorageMigrationState {
            source_root: self.effective_root.to_string_lossy().into_owned(),
            target_root: resolved_effective.to_string_lossy().into_owned(),
            phase: if same_path(&resolved_effective, &self.effective_root) {
                MIGRATION_PHASE_DONE.to_string()
            } else {
                MIGRATION_PHASE_PLANNED.to_string()
            },
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: now_iso_like(),
        };
        write_migration_state(&self.default_root, &state)
            .map_err(|_| StorageLocationError::code("storage_location.write_failed"))?;
        write_pointer(&self.default_root, normalized.as_deref())
            .map_err(|_| StorageLocationError::code("storage_location.write_failed"))?;
        if let Ok(mut guard) = self.migration.lock() {
            *guard = Some(state);
        }
        crate::diag_log::write_line(&format!(
            "storage-location: location set to {} (effective after restart)",
            resolved_effective.display()
        ));
        Ok(self.status())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "aiming-cookie-storage-location-{}-{name}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("mkdir");
        root
    }

    /// Target dir outside the default root (a custom root can't be nested in it, or the move would
    /// contain itself).
    fn custom_root_outside(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "aiming-cookie-storage-location-{}-{name}-outside",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        root
    }

    fn write_pointer_json(root: &Path, custom_root: Option<&str>) {
        let payload = match custom_root {
            Some(path) => format!(
                r#"{{"schema":1,"custom_root":{},"updated_at":"2026-09-28T00:00:00Z"}}"#,
                serde_json::to_string(path).unwrap()
            ),
            None => {
                r#"{"schema":1,"custom_root":null,"updated_at":"2026-09-28T00:00:00Z"}"#.to_string()
            }
        };
        fs::write(root.join(STORAGE_LOCATION_FILE_NAME), payload).expect("write pointer");
    }

    #[cfg(windows)]
    #[test]
    fn migration_roots_must_resolve_strictly_inside_an_allowed_base() {
        let root = scratch("containment");
        let base = root.join("AppData").join("Local");
        fs::create_dir_all(base.join("existing")).expect("mkdir");
        let bases = [base.clone()];
        // Inside the base, whether or not the directory exists yet; case does not matter.
        assert!(root_inside_any(&base.join("existing"), &bases));
        assert!(root_inside_any(&base.join("not-yet").join("deeper"), &bases));
        let upper = base.join("existing").to_string_lossy().to_uppercase();
        assert!(root_inside_any(Path::new(&upper), &bases));
        // The base itself, a sibling sharing the name prefix, `..` escapes and relative paths
        // are refused.
        assert!(!root_inside_any(&base, &bases));
        assert!(!root_inside_any(&root.join("AppData").join("LocalEvil"), &bases));
        assert!(!root_inside_any(&base.join("..").join("..").join("elsewhere"), &bases));
        assert!(!root_inside_any(Path::new(r"relative\dir"), &bases));
        // A junction inside the base that points elsewhere is resolved and refused.
        let outside = root.join("outside");
        fs::create_dir_all(&outside).expect("mkdir");
        let link = base.join("link-out");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .status()
            .expect("mklink");
        assert!(status.success());
        assert!(!root_inside_any(&link, &bases));
        assert!(!root_inside_any(&link.join("child"), &bases));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_pointer_accepts_only_well_formed_schema_one_pointers() {
        assert_eq!(
            parse_pointer(
                br#"{"schema":1,"custom_root":"D:\\ACData","updated_at":"2026-09-28T00:00:00Z"}"#
            )
            .and_then(|pointer| pointer.custom_root),
            Some("D:\\ACData".to_string())
        );
        assert_eq!(
            parse_pointer(br#"{"schema":1,"custom_root":null,"updated_at":""}"#)
                .and_then(|pointer| pointer.custom_root),
            None
        );
        for invalid in [
            &br#"not json"#[..],
            &br#"{"schema":2,"custom_root":"D:\\ACData"}"#[..],
            &br#"{"custom_root":"D:\\ACData"}"#[..],
            &br#"{"schema":1,"custom_root":42}"#[..],
            &br#"{"schema":1,"custom_root":{}}"#[..],
        ] {
            assert!(
                parse_pointer(invalid).is_none(),
                "{:?}",
                String::from_utf8_lossy(invalid)
            );
        }
    }

    #[test]
    fn read_pointer_distinguishes_missing_from_malformed() {
        let root = scratch("read-pointer");
        assert_eq!(read_pointer(&root), (None, None));
        fs::write(root.join(STORAGE_LOCATION_FILE_NAME), "not json").expect("write");
        let (pointer, problem) = read_pointer(&root);
        assert!(pointer.is_none());
        assert_eq!(problem.as_deref(), Some("malformed"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn resolve_effective_root_falls_back_on_missing_malformed_or_unusable_pointers() {
        let root = scratch("resolve");
        // No pointer → default root
        assert_eq!(resolve_effective_root(&root), root);
        // Bad pointer → default root (does not block startup)
        fs::write(root.join(STORAGE_LOCATION_FILE_NAME), "{").expect("write malformed");
        assert_eq!(resolve_effective_root(&root), root);
        // Points to nonexistent drive letter → default root
        write_pointer_json(&root, Some("Q:\\aiming-cookie-does-not-exist"));
        assert_eq!(resolve_effective_root(&root), root);
        // Valid custom root → custom root, created automatically if missing
        let custom = root.join("custom-root");
        write_pointer_json(&root, Some(&custom.to_string_lossy()));
        assert_eq!(resolve_effective_root(&root), custom);
        assert!(custom.is_dir());
        // Custom root = default root → treated as default, no migration triggered
        write_pointer_json(&root, Some(&root.to_string_lossy()));
        assert_eq!(resolve_effective_root(&root), root);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn strip_extended_prefix_strips_verbatim_and_unc_prefixes_but_keeps_long_paths() {
        // verbatim drive-letter path → clean form
        assert_eq!(
            strip_extended_prefix(Path::new(r"\\?\E:\ACData")),
            PathBuf::from(r"E:\ACData")
        );
        // verbatim UNC → plain UNC
        assert_eq!(
            strip_extended_prefix(Path::new(r"\\?\UNC\server\share")),
            PathBuf::from(r"\\server\share")
        );
        // Plain paths (drive letter / UNC / forward slashes) are returned as-is
        assert_eq!(
            strip_extended_prefix(Path::new(r"E:\ACData")),
            PathBuf::from(r"E:\ACData")
        );
        assert_eq!(
            strip_extended_prefix(Path::new(r"\\server\share")),
            PathBuf::from(r"\\server\share")
        );
        assert_eq!(
            strip_extended_prefix(Path::new("E:/ACData")),
            PathBuf::from("E:/ACData")
        );
        // Long path (> 260 chars after stripping): keep the prefix, otherwise Win32 APIs can't handle it
        let long = format!(r"\\?\E:\{}", "a".repeat(300));
        assert_eq!(
            strip_extended_prefix(Path::new(&long)),
            PathBuf::from(&long)
        );
    }

    #[cfg(windows)]
    #[test]
    fn resolve_effective_root_strips_a_verbatim_prefix_stored_in_the_pointer() {
        // A pointer written by an older version already carries the \\?\ prefix: the effective root
        // must be read back in clean form
        // (both the child-process DATA_ROOT and the frontend "current location" exit through here).
        let root = scratch("verbatim-pointer");
        let custom = custom_root_outside("verbatim-pointer");
        fs::create_dir_all(&custom).expect("mkdir");
        let verbatim = format!(r"\\?\{}", custom.to_string_lossy());
        write_pointer_json(&root, Some(&verbatim));
        assert_eq!(resolve_effective_root(&root), custom);
        let _ = fs::remove_dir_all(&custom);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn set_location_records_a_clean_target_root_without_verbatim_prefix() {
        // set_location canonicalizes the target (Windows returns the \\?\ form);
        // the value persisted into the migration record's target_root must already be stripped.
        let root = scratch("set-verbatim");
        let custom = custom_root_outside("set-verbatim");
        let state = StorageLocationState::initialize(root.clone());
        state
            .set_location(Some(custom.to_string_lossy().into_owned()))
            .expect("set location");
        let record = read_migration_state(&root).expect("record");
        assert!(
            !record.target_root.starts_with(r"\\?\"),
            "target_root leaked the verbatim prefix: {}",
            record.target_root
        );
        assert!(same_path(Path::new(&record.target_root), &custom));
        let _ = fs::remove_dir_all(&custom);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_pointer_round_trips_and_leaves_no_temp_artifacts() {
        let root = scratch("write-pointer");
        write_pointer(&root, Some("D:\\ACData")).expect("write custom");
        let (pointer, problem) = read_pointer(&root);
        assert_eq!(problem, None);
        assert_eq!(
            pointer.and_then(|pointer| pointer.custom_root),
            Some("D:\\ACData".to_string())
        );
        write_pointer(&root, None).expect("write default");
        assert_eq!(
            read_pointer(&root)
                .0
                .and_then(|pointer| pointer.custom_root),
            None
        );
        let names: Vec<String> = fs::read_dir(&root)
            .expect("read")
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec![STORAGE_LOCATION_FILE_NAME.to_string()]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn normalize_custom_root_rejects_relative_file_and_nested_paths() {
        let root = scratch("normalize");
        assert_eq!(
            normalize_custom_root(&root, Some("relative/dir")),
            Err("storage_location.not_absolute".to_string())
        );
        let file = root.join("plain-file");
        fs::write(&file, b"x").expect("write");
        assert_eq!(
            normalize_custom_root(&root, Some(&file.to_string_lossy())),
            Err("storage_location.not_a_directory".to_string())
        );
        // Empty string / whitespace / None → restore default
        assert_eq!(normalize_custom_root(&root, None), Ok(None));
        assert_eq!(normalize_custom_root(&root, Some("   ")), Ok(None));
        // Equivalent to the default root → restore default
        assert_eq!(
            normalize_custom_root(&root, Some(&root.to_string_lossy())),
            Ok(None)
        );
        // Reject both parent and child directories of the default root (the move would contain itself)
        let child = root.join("nested-child");
        fs::create_dir_all(&child).expect("mkdir");
        assert_eq!(
            normalize_custom_root(&root, Some(&child.to_string_lossy())),
            Err("storage_location.nested".to_string())
        );
        let parent = root.parent().expect("parent").to_path_buf();
        assert_eq!(
            normalize_custom_root(&root, Some(&parent.to_string_lossy())),
            Err("storage_location.nested".to_string())
        );
        // Normal path (sibling directory outside the default root): return the resolved absolute path
        let outside = std::env::temp_dir().join(format!(
            "aiming-cookie-storage-location-{}-normalize-outside",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&outside);
        assert_eq!(
            normalize_custom_root(&root, Some(&outside.to_string_lossy())),
            Ok(Some(outside.to_string_lossy().into_owned()))
        );
        assert!(outside.is_dir());
        let _ = fs::remove_dir_all(&outside);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_copies_verifies_and_removes_source_entries() {
        let root = scratch("migrate");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("runs/7")).expect("mkdir");
        fs::write(source.join("runs/7/meta.json"), b"meta").expect("write");
        fs::write(source.join("runs/7/video.mp4"), vec![b'v'; 128]).expect("write");
        fs::write(source.join("desktop-runtime.json"), b"{}").expect("write");
        // The pointer / migration record / logs stay in the default root and never move along.
        fs::write(source.join(STORAGE_LOCATION_FILE_NAME), b"{}").expect("write");
        fs::write(source.join(STORAGE_MIGRATION_FILE_NAME), b"{}").expect("write");
        fs::create_dir_all(source.join("logs")).expect("mkdir");
        fs::write(source.join("logs/backend.log.1"), b"rotated").expect("write");

        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PLANNED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };
        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE);
        assert_eq!(finished.total_bytes, finished.copied_bytes);
        assert!(finished.pending_entries.is_empty());
        assert_eq!(
            fs::read(target.join("runs/7/meta.json")).expect("read"),
            b"meta"
        );
        assert_eq!(
            fs::read(target.join("runs/7/video.mp4")).expect("read"),
            vec![b'v'; 128]
        );
        assert!(!source.join("runs").exists());
        assert!(source.join(STORAGE_LOCATION_FILE_NAME).is_file());
        assert!(source.join(STORAGE_MIGRATION_FILE_NAME).is_file());
        // Logs: only fill in historical logs missing from the target; the source log dir is kept.
        assert_eq!(
            fs::read(target.join("logs/backend.log.1")).expect("read"),
            b"rotated"
        );
        assert!(source.join("logs/backend.log.1").is_file());
        // The record persists the done state, and the pointer is atomically refreshed to the target.
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_DONE);
        let pointer = fs::read(root.join(STORAGE_LOCATION_FILE_NAME)).expect("pointer");
        assert_eq!(
            parse_pointer(&pointer).and_then(|pointer| pointer.custom_root),
            Some(target.to_string_lossy().into_owned())
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_keeps_the_source_when_verification_cannot_pass() {
        let root = scratch("verify-fail");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("runs")).expect("mkdir");
        fs::write(source.join("runs/meta.json"), b"meta").expect("write");
        // Target root is occupied by a regular file: fails in the copy phase; source must stay intact.
        fs::write(&target, b"blocked").expect("write");
        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PLANNED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };

        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_FAILED);
        assert!(finished.error.is_some());
        assert!(
            source.join("runs/meta.json").is_file(),
            "source must survive a failed migration"
        );
        assert_eq!(
            read_migration_state(&root).expect("record").phase,
            MIGRATION_PHASE_FAILED
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_resumes_by_skipping_already_copied_files() {
        let root = scratch("resume");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("runs/7")).expect("mkdir");
        fs::write(source.join("runs/7/meta.json"), b"meta").expect("write");
        fs::write(source.join("runs/7/video.mp4"), vec![b'v'; 64]).expect("write");
        // File already copied last round (copy_file keeps source mtime): same mtime and size → skip.
        fs::create_dir_all(target.join("runs/7")).expect("mkdir");
        copy_file(&source.join("runs/7/video.mp4"), &target.join("runs/7/video.mp4"))
            .expect("precopy");
        // Target concurrently rewritten at the breakpoint (newer content, later mtime): target wins.
        fs::write(target.join("runs/7/meta.json"), b"stale-but-newer").expect("write");
        let newer = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        filetime_set(&target.join("runs/7/meta.json"), newer).expect("set newer mtime");
        // Target-only file: not part of reconciliation, and must never be cleaned up.
        fs::write(target.join("runs/7/partial.tmp"), b"partial").expect("write");
        // Entry already moved but source not deleted: only finish deleting the source directory.
        fs::create_dir_all(source.join("analyses")).expect("mkdir");
        fs::write(source.join("analyses/overview.json"), b"overview").expect("write");
        fs::create_dir_all(target.join("analyses")).expect("mkdir");
        copy_file(
            &source.join("analyses/overview.json"),
            &target.join("analyses/overview.json"),
        )
        .expect("precopy");
        // New files written to the target by child processes during migration: not reconciled,
        // never cleaned.
        fs::create_dir_all(target.join("sessions")).expect("mkdir");
        fs::write(target.join("sessions/1.json"), b"fresh").expect("write");

        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_RUNNING.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };
        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        // Same mtime and same size (copied last round): skipped, content unchanged.
        assert_eq!(
            fs::read(target.join("runs/7/video.mp4")).expect("read"),
            vec![b'v'; 64]
        );
        // A rewritten target file keeps its newer target-side content, not rolled back by old source.
        assert_eq!(
            fs::read(target.join("runs/7/meta.json")).expect("read"),
            b"stale-but-newer"
        );
        assert!(
            finished
                .superseded_files
                .iter()
                .any(|path| path.ends_with("meta.json")),
            "superseded must record the target-won file: {:?}",
            finished.superseded_files
        );
        // Target dir only grows: new-session data and "target-only" files are all kept as-is.
        assert_eq!(
            fs::read(target.join("sessions/1.json")).expect("read"),
            b"fresh"
        );
        assert!(target.join("runs/7/partial.tmp").exists());
        assert!(!source.join("runs").exists());
        assert!(!source.join("analyses").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_keeps_newer_target_files_and_records_them_as_superseded() {
        // Core regression: while migration is pending, the effective root is already the target root,
        // and child processes write new data to the target. Same-named files in the source hold old
        // content; resuming must never overwrite the target's new files with the old source
        // (newer mtime wins).
        let root = scratch("target-wins");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("sessions")).expect("mkdir");
        fs::write(source.join("sessions/meta.json"), br#"{"v":1}"#).expect("write");
        fs::create_dir_all(target.join("sessions")).expect("mkdir");
        // Target content is newer and differs in size: the old rule (skip if same size, else
        // overwrite) would roll back the target with the old source - exactly the defect this
        // regression pins down.
        fs::write(target.join("sessions/meta.json"), br#"{"v":2,"bigger":true}"#)
            .expect("write");
        // Explicitly push mtime 1 hour later: immune to FS timestamp granularity, ensures "target
        // newer".
        let newer = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        filetime_set(&target.join("sessions/meta.json"), newer).expect("set newer mtime");

        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_RUNNING.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };
        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        // Target's new content kept intact, not overwritten by old source; source deleted with
        // entry move.
        assert_eq!(
            fs::read(target.join("sessions/meta.json")).expect("read"),
            br#"{"v":2,"bigger":true}"#
        );
        assert!(!source.join("sessions").exists());
        // The target-wins list (entry names / relative paths) is persisted into the done-state record.
        assert!(
            finished
                .superseded_files
                .iter()
                .any(|path| path.ends_with("meta.json")),
            "superseded must contain the target-won file: {:?}",
            finished.superseded_files
        );
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.superseded_files, finished.superseded_files);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_sweeps_crash_leftover_temp_files_from_target() {
        // The atomic-copy temp file lives in the same directory as the target; crash leftovers (at
        // any nesting depth) are swept when a resumed migration starts.
        let root = scratch("temp-cleanup");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("runs")).expect("mkdir");
        fs::write(source.join("runs/meta.json"), b"meta").expect("write");
        fs::create_dir_all(target.join("runs")).expect("mkdir");
        fs::write(target.join("runs/.meta.json.acmigration-tmp"), b"half").expect("write");
        fs::write(target.join(".orphan.acmigration-tmp"), b"half").expect("write");

        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_RUNNING.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };
        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        assert!(!target.join("runs/.meta.json.acmigration-tmp").exists());
        assert!(!target.join(".orphan.acmigration-tmp").exists());
        assert_eq!(fs::read(target.join("runs/meta.json")).expect("read"), b"meta");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_moves_top_level_files_with_byte_accounting() {
        let root = scratch("files");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(&source).expect("mkdir");
        fs::write(source.join("capture-enabled"), br#"{"enabled":true}"#).expect("write");
        fs::write(source.join("coach-error.log"), b"coach").expect("write");
        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PLANNED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };

        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        assert_eq!(
            fs::read(target.join("capture-enabled")).expect("read"),
            br#"{"enabled":true}"#
        );
        assert!(!source.join("capture-enabled").exists());
        // coach-error.log is on the exclusion list (a runtime trace the sidecar keeps open): it
        // stays at the source and is not moved.
        assert!(source.join("coach-error.log").is_file());
        assert!(!target.join("coach-error.log").exists());
        // total counts only data entries (the 16 bytes of capture-enabled).
        assert_eq!(finished.total_bytes, 16);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_leaves_runtime_trace_entries_at_the_source() {
        let root = scratch("excluded");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("runs")).expect("mkdir");
        fs::write(source.join("runs/meta.json"), b"meta").expect("write");
        // Runtime traces: files this app itself creates/holds/rewrites as soon as it starts.
        fs::write(source.join(".runtime.lock"), b"locked").expect("write");
        fs::write(source.join("desktop-runtime.json"), b"{}").expect("write");
        fs::write(source.join("coach-debug.log"), b"debug").expect("write");
        fs::write(source.join("coach-error.log"), b"error").expect("write");
        fs::create_dir_all(source.join("logs")).expect("mkdir");
        fs::write(source.join("logs/native.log"), b"log").expect("write");
        // Pointer and migration record (source = mirror toward the default root): the authoritative
        // copy lives in the default root; never move them.
        fs::write(source.join(STORAGE_LOCATION_FILE_NAME), b"{}").expect("write");
        fs::write(source.join(STORAGE_MIGRATION_FILE_NAME), b"{}").expect("write");

        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PLANNED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };

        let finished = run_migration(&root, &source, &target, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        assert_eq!(finished.pending_entries, Vec::<String>::new());
        // Data entries are migrated normally.
        assert!(target.join("runs/meta.json").is_file());
        assert!(!source.join("runs").exists());
        // None of the runtime traces are moved: they stay at the source and do not appear at the target.
        for name in [
            ".runtime.lock",
            "desktop-runtime.json",
            "coach-debug.log",
            "coach-error.log",
            STORAGE_LOCATION_FILE_NAME,
            STORAGE_MIGRATION_FILE_NAME,
        ] {
            assert!(source.join(name).is_file(), "{name} stays at source");
            assert!(!target.join(name).exists(), "{name} must not migrate");
        }
        assert!(source.join("logs/native.log").is_file());
        // total counts only data entries (the 4 bytes of runs/meta.json); runtime traces are not
        // counted.
        assert_eq!(finished.total_bytes, 4);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn run_migration_keeps_a_locked_entry_pending_and_finishes_partial() {
        use std::os::windows::io::AsRawHandle;
        use winapi::shared::ntdef::HANDLE;
        use winapi::um::fileapi::LockFileEx;
        use winapi::um::minwinbase::{
            LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY, OVERLAPPED,
        };

        let root = scratch("locked");
        let source = root.join("source");
        let target = root.join("target");
        fs::create_dir_all(source.join("runs")).expect("mkdir");
        fs::write(source.join("runs/meta.json"), b"meta").expect("write");
        fs::write(source.join("aiming_cookie.db"), vec![b'd'; 32]).expect("write");

        // Simulate a byte-range lock held by our own backend: take an exclusive lock on the db's first
        // byte (LockFileEx), so the migration copy reading that region hits the os error 33
        // (ERROR_LOCK_VIOLATION) path.
        let held = fs::OpenOptions::new()
            .read(true)
            .open(source.join("aiming_cookie.db"))
            .expect("open");
        let mut overlapped: OVERLAPPED = unsafe { std::mem::zeroed() };
        let handle = held.as_raw_handle() as HANDLE;
        let locked = unsafe {
            LockFileEx(
                handle,
                LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
                0,
                1,
                0,
                &mut overlapped,
            )
        };
        assert_ne!(locked, 0, "LockFileEx must succeed");

        let state = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_RUNNING.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };

        let finished = run_migration(&root, &source, &target, state);

        // The locked entry stays in pending (phase=partial) while the other entries finish moving as
        // usual. This is exactly the 0929 real-machine P0 scenario: the whole migration must not be
        // abandoned just because the first entry is in use.
        assert_eq!(
            finished.phase, MIGRATION_PHASE_PARTIAL,
            "{:?}",
            finished.error
        );
        assert_eq!(
            finished.pending_entries,
            vec!["aiming_cookie.db".to_string()]
        );
        assert_eq!(finished.moved_entries, vec!["runs".to_string()]);
        assert!(target.join("runs/meta.json").is_file());
        assert!(!source.join("runs").exists());
        // The locked source file stays in place, and the target side has no half-copy of it.
        assert!(source.join("aiming_cookie.db").is_file());
        assert!(!target.join("aiming_cookie.db").exists());
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_PARTIAL);
        assert_eq!(record.pending_entries, vec!["aiming_cookie.db".to_string()]);
        drop(held);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn migration_precheck_accepts_a_target_with_room_and_accounts_bytes() {
        let root = scratch("precheck");
        let source = root.join("source");
        fs::create_dir_all(source.join("runs")).expect("mkdir");
        fs::write(source.join("runs/meta.json"), vec![b'x'; 1024]).expect("write");
        assert_eq!(directory_total_bytes(&source), 1024);
        if available_space(&root).is_none() {
            // Non-Windows cannot get available space → the precheck is skipped (does not block
            // migration).
            assert_eq!(precheck_free_space(&source, &root), Ok(()));
        } else {
            assert_eq!(precheck_free_space(&source, &root), Ok(()));
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_location_writes_pointer_and_migration_record_without_touching_effective_root() {
        let root = scratch("set-location");
        let custom = custom_root_outside("set-location");
        let state = StorageLocationState::initialize(root.clone());
        assert_eq!(state.effective_root(), root.as_path());
        let status = state
            .set_location(Some(custom.to_string_lossy().into_owned()))
            .expect("set location");
        // The pointer and migration record are written immediately, but the effective root only
        // switches after a restart.
        assert_eq!(state.effective_root(), root.as_path());
        assert!(status.restart_required);
        assert_eq!(
            status.custom_root.as_deref(),
            Some(custom.to_string_lossy().as_ref())
        );
        assert_eq!(
            status.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_PLANNED.to_string())
        );
        // Restore default: the pointer is written as null and the record's target returns to the
        // default root.
        let restored = state.set_location(None).expect("restore");
        assert_eq!(restored.custom_root, None);
        assert_eq!(
            restored.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_DONE.to_string())
        );
        let _ = fs::remove_dir_all(&custom);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_location_rejects_invalid_targets_without_writing_a_pointer() {
        let root = scratch("set-invalid");
        let state = StorageLocationState::initialize(root.clone());
        assert_eq!(
            state
                .set_location(Some("relative".to_string()))
                .unwrap_err()
                .code,
            "storage_location.not_absolute"
        );
        assert_eq!(
            state
                .set_location(Some(root.join("child").to_string_lossy().into_owned()))
                .unwrap_err()
                .code,
            "storage_location.nested"
        );
        // On rejection no pointer is left behind: still "use the default root".
        assert!(!root.join(STORAGE_LOCATION_FILE_NAME).exists());
        assert!(!state.status().restart_required);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_location_keeps_an_unfinished_partial_record_instead_of_overwriting_it() {
        // 2026-10-16 review item 5: after an A→B migration restarts and switches to B, some entries are
        // still in use and left in A (phase=partial). At that point both B→C and restore-default must
        // be rejected: overwriting the record would leave A's pending entries with no resume path.
        let root = scratch("retarget-partial");
        let old_source = custom_root_outside("retarget-partial-a");
        let current = custom_root_outside("retarget-partial-b");
        let next = custom_root_outside("retarget-partial-c");
        fs::create_dir_all(old_source.join("runs")).expect("mkdir");
        fs::write(old_source.join("runs/meta.json"), b"meta").expect("write");
        fs::create_dir_all(&current).expect("mkdir");
        // State after restarting into B: the pointer points to B (effective root = B), and the
        // partial record points to the old source A.
        write_pointer_json(&root, Some(&current.to_string_lossy()));
        let partial = StorageMigrationState {
            source_root: old_source.to_string_lossy().into_owned(),
            target_root: current.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PARTIAL.to_string(),
            // Matches the fixture above: A has only one data entry, runs, held in use as a whole
            // and left pending.
            moved_entries: Vec::new(),
            pending_entries: vec!["runs".to_string()],
            superseded_files: Vec::new(),
            total_bytes: 4,
            copied_bytes: 0,
            error: Some("locked_entries: runs".to_string()),
            updated_at: String::new(),
        };
        write_migration_state(&root, &partial).expect("write record");
        let state = StorageLocationState::initialize(root.clone());
        assert!(same_path(state.effective_root(), &current));

        // B→C is rejected; the record and pointer are kept unchanged.
        let error = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .unwrap_err();
        assert_eq!(error.code, "storage_location.migration_unfinished");
        assert_eq!(read_migration_state(&root).expect("record"), partial);
        assert_eq!(
            read_pointer(&root)
                .0
                .and_then(|pointer| pointer.custom_root),
            Some(current.to_string_lossy().into_owned())
        );
        // Restore default goes through the same gate.
        let restore = state.set_location(None).unwrap_err();
        assert_eq!(restore.code, "storage_location.migration_unfinished");
        assert_eq!(read_migration_state(&root).expect("record"), partial);
        for path in [&old_source, &current, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_keeps_a_failed_record_even_when_pending_entries_are_empty() {
        // Source-missing failed (external drive was unplugged): empty pending_entries does not prove the
        // old source has no data (it reappears once the drive is plugged back in), so an empty list must
        // not be allowed to permit an overwrite.
        let root = scratch("retarget-failed");
        let old_source = custom_root_outside("retarget-failed-a");
        let current = custom_root_outside("retarget-failed-b");
        let next = custom_root_outside("retarget-failed-c");
        fs::create_dir_all(old_source.join("runs")).expect("mkdir");
        fs::write(old_source.join("runs/meta.json"), b"meta").expect("write");
        fs::create_dir_all(&current).expect("mkdir");
        write_pointer_json(&root, Some(&current.to_string_lossy()));
        let failed = StorageMigrationState {
            source_root: old_source.to_string_lossy().into_owned(),
            target_root: current.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_FAILED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 4,
            copied_bytes: 0,
            error: Some(format!("source_missing: {}", old_source.display())),
            updated_at: String::new(),
        };
        write_migration_state(&root, &failed).expect("write record");
        let state = StorageLocationState::initialize(root.clone());

        let error = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .unwrap_err();
        assert_eq!(error.code, "storage_location.migration_unfinished");
        assert_eq!(read_migration_state(&root).expect("record"), failed);
        for path in [&old_source, &current, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_allows_retargeting_when_a_precheck_failed_migration_never_moved_data() {
        // Real path: after planning A→B, the target location gets occupied by a file (the
        // deterministic form of an unplugged drive / occupied path), so on restart the effective
        // root falls back to A and the migration fails at the target precheck without moving
        // anything. Retargeting / restoring the default must then be allowed; a blanket block would
        // cut off the user's way around a bad target.
        let root = scratch("retarget-precheck-fail");
        let broken = custom_root_outside("retarget-precheck-fail-b");
        let next = custom_root_outside("retarget-precheck-fail-c");
        fs::create_dir_all(root.join("runs")).expect("mkdir");
        fs::write(root.join("runs/meta.json"), b"meta").expect("write");
        let planner = StorageLocationState::initialize(root.clone());
        planner
            .set_location(Some(broken.to_string_lossy().into_owned()))
            .expect("plan A -> B");
        // The target location is then occupied by a regular file.
        fs::remove_dir(&broken).expect("drop target dir");
        fs::write(&broken, b"blocked").expect("occupy target with a file");
        // Restart: the effective root falls back to A (B is no longer usable).
        let state = Arc::new(StorageLocationState::initialize(root.clone()));
        assert!(same_path(state.effective_root(), &root));

        state.start_pending_migration();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        while std::time::Instant::now() < deadline {
            if read_migration_state(&root)
                .is_some_and(|record| record.phase == MIGRATION_PHASE_FAILED)
            {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let failed = read_migration_state(&root).expect("record");
        assert_eq!(failed.phase, MIGRATION_PHASE_FAILED);
        assert!(
            failed
                .error
                .as_deref()
                .is_some_and(|error| error.starts_with("target_unavailable")),
            "{:?}",
            failed.error
        );
        assert!(failed.moved_entries.is_empty());
        // The data stays in A untouched.
        assert!(root.join("runs/meta.json").is_file());

        // Retarget allowed: new record is planned, source is still A, pointer points at the new target.
        let status = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .expect("retarget past a precheck failure");
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_PLANNED);
        assert!(same_path(Path::new(&record.source_root), &root));
        assert!(same_path(Path::new(&record.target_root), &next));
        assert_eq!(
            read_pointer(&root)
                .0
                .and_then(|pointer| pointer.custom_root),
            Some(next.to_string_lossy().into_owned())
        );
        assert_eq!(
            status.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_PLANNED.to_string())
        );
        // Restoring the default is likewise allowed (planned, not yet in effect).
        let restored = state.set_location(None).expect("restore default");
        assert_eq!(
            restored.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_DONE.to_string())
        );
        for path in [&broken, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_allows_retargeting_a_space_precheck_failure_that_moved_nothing() {
        // A space precheck failure is also a pre-move failure: nothing moved, source==effective
        // root → retarget allowed.
        let root = scratch("retarget-space-fail");
        let current = custom_root_outside("retarget-space-fail-b");
        let next = custom_root_outside("retarget-space-fail-c");
        fs::create_dir_all(&current).expect("mkdir");
        write_pointer_json(&root, Some(&current.to_string_lossy()));
        let failed = StorageMigrationState {
            source_root: current.to_string_lossy().into_owned(),
            target_root: custom_root_outside("retarget-space-fail-t")
                .to_string_lossy()
                .into_owned(),
            phase: MIGRATION_PHASE_FAILED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 4,
            copied_bytes: 0,
            error: Some(
                "insufficient_space: need 4 bytes + headroom, available 0 bytes".to_string(),
            ),
            updated_at: String::new(),
        };
        write_migration_state(&root, &failed).expect("write record");
        let state = StorageLocationState::initialize(root.clone());

        let status = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .expect("retarget past a space precheck failure");
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_PLANNED);
        assert!(same_path(Path::new(&record.source_root), &current));
        assert!(same_path(Path::new(&record.target_root), &next));
        assert_eq!(
            status.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_PLANNED.to_string())
        );
        for path in [&current, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_blocks_a_failed_migration_that_already_moved_entries() {
        // failed with some entries already moved: the old target already holds authoritative data.
        // Even with pending empty it must not be allowed - the criterion is the moved list and
        // source==effective root, not whether pending is empty.
        let root = scratch("retarget-failed-moved");
        let current = custom_root_outside("retarget-failed-moved-b");
        let next = custom_root_outside("retarget-failed-moved-c");
        let abandoned = custom_root_outside("retarget-failed-moved-t");
        fs::create_dir_all(&current).expect("mkdir");
        write_pointer_json(&root, Some(&current.to_string_lossy()));
        let failed = StorageMigrationState {
            source_root: current.to_string_lossy().into_owned(),
            target_root: abandoned.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_FAILED.to_string(),
            moved_entries: vec!["sessions".to_string()],
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 4,
            copied_bytes: 4,
            error: Some("analyses: byte mismatch at analyses/overview.json".to_string()),
            updated_at: String::new(),
        };
        write_migration_state(&root, &failed).expect("write record");
        let state = StorageLocationState::initialize(root.clone());

        let error = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .unwrap_err();
        assert_eq!(error.code, "storage_location.migration_unfinished");
        assert_eq!(read_migration_state(&root).expect("record"), failed);
        for path in [&current, &abandoned, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_blocks_a_failed_record_that_once_entered_the_migration_loop() {
        // The previous round entered the move loop (hard failure after a partial copy inside the
        // first entry: pending = all entries, moved empty), then a precheck failure overwrote error
        // with target_unavailable - a non-empty pending must still block: the old target may hold a
        // partial copy from the previous round, so an empty moved list cannot justify allowing it.
        let root = scratch("retarget-loop-failed");
        let next = custom_root_outside("retarget-loop-failed-c");
        let failed = StorageMigrationState {
            source_root: root.to_string_lossy().into_owned(),
            target_root: custom_root_outside("retarget-loop-failed-t")
                .to_string_lossy()
                .into_owned(),
            phase: MIGRATION_PHASE_FAILED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: vec!["runs".to_string()],
            superseded_files: Vec::new(),
            total_bytes: 4,
            copied_bytes: 0,
            error: Some("target_unavailable: access denied".to_string()),
            updated_at: String::new(),
        };
        write_migration_state(&root, &failed).expect("write record");
        let state = StorageLocationState::initialize(root.clone());

        let error = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .unwrap_err();
        assert_eq!(error.code, "storage_location.migration_unfinished");
        assert_eq!(read_migration_state(&root).expect("record"), failed);
        for path in [&next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_still_allows_retargeting_a_planned_migration_that_never_started() {
        // planned with all data still in the source (source == current effective root): retarget /
        // restore default is legal. This is the normal "changed my mind before restarting" path and
        // must not be wrongly blocked by the unfinished gate.
        let root = scratch("retarget-planned");
        let first = custom_root_outside("retarget-planned-b");
        let second = custom_root_outside("retarget-planned-c");
        let state = StorageLocationState::initialize(root.clone());
        state
            .set_location(Some(first.to_string_lossy().into_owned()))
            .expect("plan A -> B");

        let status = state
            .set_location(Some(second.to_string_lossy().into_owned()))
            .expect("retarget before restart");
        assert!(status.restart_required);
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_PLANNED);
        assert!(same_path(Path::new(&record.source_root), &root));
        assert!(same_path(Path::new(&record.target_root), &second));
        // Restoring the default is likewise allowed.
        let restored = state.set_location(None).expect("restore");
        assert_eq!(
            restored.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_DONE.to_string())
        );
        for path in [&first, &second, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn set_location_allows_changing_location_again_after_a_done_migration() {
        // done record: old source already emptied, changing location is not gated; new record
        // source is the current effective root.
        let root = scratch("retarget-done");
        let current = custom_root_outside("retarget-done-b");
        let next = custom_root_outside("retarget-done-c");
        fs::create_dir_all(&current).expect("mkdir");
        write_pointer_json(&root, Some(&current.to_string_lossy()));
        let done = StorageMigrationState {
            source_root: root.to_string_lossy().into_owned(),
            target_root: current.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_DONE.to_string(),
            moved_entries: vec!["sessions".to_string()],
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 4,
            copied_bytes: 4,
            error: None,
            updated_at: String::new(),
        };
        write_migration_state(&root, &done).expect("write record");
        let state = StorageLocationState::initialize(root.clone());

        state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .expect("set C after done");
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_PLANNED);
        assert!(same_path(Path::new(&record.source_root), &current));
        assert!(same_path(Path::new(&record.target_root), &next));
        for path in [&current, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[cfg(windows)]
    #[test]
    fn set_location_blocks_retarget_until_a_locked_migration_finishes_resuming() {
        // Combined behavior (real path, no hand-built state): a real file lock leaves the A→B
        // migration partial → retarget is rejected and the record is untouched → after releasing the
        // lock, start_pending_migration resumes to done → retargeting is allowed again.
        use std::os::windows::io::AsRawHandle;
        use winapi::shared::ntdef::HANDLE;
        use winapi::um::fileapi::LockFileEx;
        use winapi::um::minwinbase::{
            LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY, OVERLAPPED,
        };

        let root = scratch("retarget-resume");
        let target = custom_root_outside("retarget-resume-b");
        let next = custom_root_outside("retarget-resume-c");
        fs::create_dir_all(root.join("runs")).expect("mkdir");
        fs::write(root.join("runs/meta.json"), b"meta").expect("write");
        // Simulate a byte-range lock held by our own backend: exclusive lock on the first byte of
        // runs/meta.json.
        let held = fs::OpenOptions::new()
            .read(true)
            .open(root.join("runs/meta.json"))
            .expect("open");
        let mut overlapped: OVERLAPPED = unsafe { std::mem::zeroed() };
        let handle = held.as_raw_handle() as HANDLE;
        let locked = unsafe {
            LockFileEx(
                handle,
                LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
                0,
                1,
                0,
                &mut overlapped,
            )
        };
        assert_ne!(locked, 0, "LockFileEx must succeed");

        // After planning A→B, run the migration from the record: runs is locked → partial, entry
        // stays in source.
        let state = Arc::new(StorageLocationState::initialize(root.clone()));
        state
            .set_location(Some(target.to_string_lossy().into_owned()))
            .expect("plan A -> B");
        let planned = read_migration_state(&root).expect("record");
        let finished = run_migration(&root, &root, &target, planned);
        assert_eq!(
            finished.phase, MIGRATION_PHASE_PARTIAL,
            "{:?}",
            finished.error
        );
        assert_eq!(finished.pending_entries, vec!["runs".to_string()]);

        // Retarget in the partial state is rejected: old source runs still has data to migrate; the
        // record must not be overwritten.
        let error = state
            .set_location(Some(next.to_string_lossy().into_owned()))
            .unwrap_err();
        assert_eq!(error.code, "storage_location.migration_unfinished");
        assert_eq!(
            read_migration_state(&root).expect("record").phase,
            MIGRATION_PHASE_PARTIAL
        );

        // After releasing the lock, the restart entry point resumes: runs moves to B, record
        // persisted as done.
        drop(held);
        state.start_pending_migration();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        while std::time::Instant::now() < deadline {
            if read_migration_state(&root)
                .is_some_and(|record| record.phase == MIGRATION_PHASE_DONE)
            {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(
            read_migration_state(&root).expect("record").phase,
            MIGRATION_PHASE_DONE
        );
        assert!(target.join("runs/meta.json").is_file());
        assert!(!root.join("runs").exists());

        // After done, retargeting is allowed again: re-initialize to simulate the restarted shell
        // (the pointer was refreshed when the resume finished, effective root = B); the new record's
        // source must be B, not the old A.
        let restarted = StorageLocationState::initialize(root.clone());
        assert!(same_path(restarted.effective_root(), &target));
        let status = restarted
            .set_location(Some(next.to_string_lossy().into_owned()))
            .expect("set C after resume");
        let record = read_migration_state(&root).expect("record");
        assert_eq!(record.phase, MIGRATION_PHASE_PLANNED);
        assert!(same_path(Path::new(&record.source_root), &target));
        assert!(same_path(Path::new(&record.target_root), &next));
        assert_eq!(
            read_pointer(&root)
                .0
                .and_then(|pointer| pointer.custom_root),
            Some(next.to_string_lossy().into_owned())
        );
        assert_eq!(
            status.migration.map(|migration| migration.phase),
            Some(MIGRATION_PHASE_PLANNED.to_string())
        );
        for path in [&target, &next, &root] {
            let _ = fs::remove_dir_all(path);
        }
    }

    #[test]
    fn start_pending_migration_settles_records_without_a_source() {
        let root = scratch("pending-missing-source");
        let state = Arc::new(StorageLocationState::initialize(root.clone()));
        let missing = root.join("missing-source");
        let record = StorageMigrationState {
            source_root: missing.to_string_lossy().into_owned(),
            target_root: root.join("target").to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_RUNNING.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };
        write_migration_state(&root, &record).expect("write record");

        state.start_pending_migration();

        let settled = read_migration_state(&root).expect("record");
        assert_eq!(settled.phase, MIGRATION_PHASE_FAILED);
        assert!(settled.error.unwrap_or_default().contains("source_missing"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn start_pending_migration_runs_the_recorded_migration() {
        let root = scratch("pending-run");
        let source = root.join("source");
        fs::create_dir_all(source.join("runs")).expect("mkdir");
        fs::write(source.join("runs/meta.json"), b"meta").expect("write");
        let target = root.join("target");
        let record = StorageMigrationState {
            source_root: source.to_string_lossy().into_owned(),
            target_root: target.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PLANNED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };
        write_migration_state(&root, &record).expect("write record");
        let state = Arc::new(StorageLocationState::initialize(root.clone()));

        state.start_pending_migration();

        // Background thread: wait until the record is persisted in the done state.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        while std::time::Instant::now() < deadline {
            if read_migration_state(&root)
                .is_some_and(|record| record.phase == MIGRATION_PHASE_DONE)
            {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(target.join("runs/meta.json").is_file());
        assert!(!source.join("runs").exists());
        let finished = read_migration_state(&root).expect("record");
        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn run_migration_back_to_default_clears_the_pointer_instead_of_recording_it() {
        let root = scratch("restore");
        let custom = root.join("custom");
        fs::create_dir_all(custom.join("runs")).expect("mkdir");
        fs::write(custom.join("runs/meta.json"), b"meta").expect("write");
        // Restore-default direction: source = custom root, target = default root (= where the
        // pointer lives).
        write_pointer_json(&root, Some(&custom.to_string_lossy()));
        let state = StorageMigrationState {
            source_root: custom.to_string_lossy().into_owned(),
            target_root: root.to_string_lossy().into_owned(),
            phase: MIGRATION_PHASE_PLANNED.to_string(),
            moved_entries: Vec::new(),
            pending_entries: Vec::new(),
            superseded_files: Vec::new(),
            total_bytes: 0,
            copied_bytes: 0,
            error: None,
            updated_at: String::new(),
        };

        let finished = run_migration(&root, &custom, &root, state);

        assert_eq!(finished.phase, MIGRATION_PHASE_DONE, "{:?}", finished.error);
        assert!(root.join("runs/meta.json").is_file());
        assert!(!custom.join("runs").exists());
        assert_eq!(resolve_effective_root(&root), root);
        // After restoring the default the pointer must be null (not recording the default root as a
        // custom root).
        assert_eq!(
            read_pointer(&root)
                .0
                .and_then(|pointer| pointer.custom_root),
            None
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unix_epoch_formats_as_rfc3339_utc() {
        assert_eq!(format_unix_seconds(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_unix_seconds(1_787_668_697), "2026-08-25T14:38:17Z");
        assert_eq!(format_unix_seconds(1_709_251_199), "2024-02-29T23:59:59Z");
    }
}

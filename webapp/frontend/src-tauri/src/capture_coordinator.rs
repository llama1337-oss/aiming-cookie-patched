use crate::raw_input::{RawInputState, SnapshotBarrierReceipt};
use crate::window_capture::{
    CaptureClockMetadata, GeometryEvent, ReplayExportReceipt, WindowCaptureState,
    WindowCaptureStatus,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const CONTROL_MAX_MESSAGE_BYTES: usize = 16 * 1024;
const CONTROL_READ_TIMEOUT: Duration = Duration::from_secs(5);
const CONTROL_EXPORT_TIMEOUT: Duration = Duration::from_secs(60);
// Hard cap on waiting for in-flight control connections during exit cleanup (the heaviest is
// the 60s export); once exceeded, remaining connections are abandoned so process exit can never
// be stuck on a single connection.
const CONTROL_CONNECTION_JOIN_TIMEOUT: Duration = Duration::from_secs(65);
// [rb P1-9 engineering half 2026-10-11] Hard join caps for each leg of the synchronous
// window-close exit chain. They only guard against abnormal hangs (a thread stuck in a syscall
// or lock) dragging the main thread down forever; every deadline is above the corresponding
// thread's legitimate worst-case duration, so normal-path behavior is unchanged:
// - accept thread: non-blocking accept + 20ms polling, normally exits within one polling
//   period; 5s is purely defensive;
// - monitor thread: longest legitimate tick = stop join in the resize rebuild (65s export cap)
//   + WGC startup ready 5s + startup-failure join 5s + 500ms interval; cap set to 80s.
const CONTROL_ACCEPT_JOIN_TIMEOUT: Duration = Duration::from_secs(5);
const MONITOR_JOIN_TIMEOUT: Duration = Duration::from_secs(80);
const MONITOR_INTERVAL: Duration = Duration::from_millis(500);
// Snapshot-worker death / sticky snapshot_error leaves capture_healthy false.
// Wait longer than one snapshot retry (5s) so a transient write failure can
// recover before we restart the backend.
const RAW_UNHEALTHY_RESTART_TIMEOUT: Duration = Duration::from_secs(6);
// After entering Finalizing, if the Python-side release keeps not arriving (control channel
// occupied by an export, timing races, etc.), once this threshold is exceeded the capture
// sources are force-released and we fall back to WaitingForKovaak.
// Must be greater than the desktop backend's hard release grace (30s), leaving a window for a
// normal release.
const FINALIZING_STALE_TIMEOUT: Duration = Duration::from_secs(45);
// Resize-rebuild quiet gate (0930 decision: after resize is finalized, reopen capture
// automatically at the new size): rebuild is only allowed when the last encoded packet is
// ≥30s old -- confirming no run currently recording or just recorded and awaiting finalization
// would have its evidence destroyed by the rebuild.
const RESIZE_REBUILD_QUIET_DURATION: Duration = Duration::from_secs(30);
// Resize-rebuild rate-limit gate: the next rebuild is only allowed ≥10s after the last attempt
// (continuous resize jitter from dragging the window border won't flood rebuilds).
const RESIZE_REBUILD_MIN_INTERVAL: Duration = Duration::from_secs(10);
const DIAGNOSTIC_EVENT_LIMIT: usize = 64;
// Persistence file for the capture master switch, located in the capture data root
// (= app_data_dir). An explicit user disable is also a state to remember, so only this one
// boolean is written, with no delete semantics.
const CAPTURE_ENABLED_FILE_NAME: &str = "capture-enabled.json";

#[derive(Serialize, Deserialize)]
struct StoredCaptureEnabled {
    enabled: bool,
}

fn capture_enabled_file_path(data_root: &Path) -> PathBuf {
    data_root.join(CAPTURE_ENABLED_FILE_NAME)
}

fn write_capture_enabled_file(data_root: &Path, enabled: bool) -> Result<(), String> {
    let payload = serde_json::to_vec(&StoredCaptureEnabled { enabled })
        .map_err(|error| format!("capture enabled serialization failed: {error}"))?;
    fs::create_dir_all(data_root)
        .map_err(|error| format!("capture enabled persistence failed: {error}"))?;
    crate::atomic_write_file(&capture_enabled_file_path(data_root), &payload)
        .map_err(|error| format!("capture enabled persistence failed: {error}"))
}

/// Reads the persisted master switch: Ok(Some(value)) is a normally read state; Ok(None) means
/// first launch with no persisted file yet (default off); Err means corrupt/unreadable, and the
/// caller conservatively treats it as off and logs it -- this is how "why is capture off after
/// restart" gets diagnosed in the field. Kept free of logging side effects so it is easy to
/// unit-test and doesn't pollute the global log sink.
fn load_capture_enabled_file(data_root: &Path) -> Result<Option<bool>, String> {
    let bytes = match fs::read(capture_enabled_file_path(data_root)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("stored state unreadable: {error}")),
    };
    serde_json::from_slice::<StoredCaptureEnabled>(&bytes)
        .map(|stored| Some(stored.enabled))
        .map_err(|error| format!("stored state malformed: {error}"))
}

fn diagnostic_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn bounded_diagnostic_text(value: &str) -> String {
    let mut text = value
        .chars()
        .filter(|character| !character.is_control() || *character == '\n' || *character == '\t')
        .collect::<String>();
    if text.len() > 32 * 1024 {
        // truncate only accepts a char boundary; error text may contain multi-byte characters
        // (Chinese paths, localized messages), and byte 32K landing mid-character would panic, so
        // back off to a boundary before truncating.
        let mut boundary = 32 * 1024;
        while !text.is_char_boundary(boundary) {
            boundary -= 1;
        }
        text.truncate(boundary);
        text.push_str("...");
    }
    text
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CapturePhase {
    Disabled,
    WaitingForKovaak,
    Capturing,
    Finalizing,
    Degraded,
    Error,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CaptureSourceState {
    Disabled,
    Waiting,
    Capturing,
    Finalizing,
    Degraded,
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSourceStatus {
    pub state: CaptureSourceState,
    pub reason: Option<String>,
}

/// Lesion A: video sub-state reason when hard-coded letterbox following takes effect (stable
/// code, matching the string style of capture_resized_unsupported).
const CAPTURE_RESIZED_FOLLOWING: &str = "capture_resized_following";

/// Bare degrade cause code for control-channel server setup failure (antivirus blocking socket /
/// Winsock corruption family): the fixed code satisfies the control-plane reason contract
/// ^[a-z][a-z0-9_]{0,63}$, the original error only goes to dlog, and capture is disabled
/// entirely while the shell starts normally.
const CAPTURE_CONTROL_BIND_FAILED: &str = "capture_control_bind_failed";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureCoordinatorStatus {
    pub enabled: bool,
    pub phase: CapturePhase,
    pub capture_session_id: Option<String>,
    pub kovaak_process_present: bool,
    pub window_handle: Option<usize>,
    pub reason: Option<String>,
    pub raw: CaptureSourceStatus,
    pub video: CaptureSourceStatus,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDiagnosticEvent {
    pub timestamp_utc_ms: i64,
    pub phase: CapturePhase,
    pub reason: Option<String>,
    pub kovaak_process_present: bool,
    pub raw_state: CaptureSourceState,
    pub video_state: CaptureSourceState,
}

impl CaptureCoordinatorStatus {
    pub fn disabled() -> Self {
        Self {
            enabled: false,
            phase: CapturePhase::Disabled,
            capture_session_id: None,
            kovaak_process_present: false,
            window_handle: None,
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Disabled,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Disabled,
                reason: None,
            },
        }
    }

    fn after_enable(&self, process_present: bool, hwnd: Option<usize>) -> Self {
        if process_present && hwnd.is_some() {
            Self {
                enabled: true,
                phase: CapturePhase::Capturing,
                capture_session_id: self.capture_session_id.clone(),
                kovaak_process_present: true,
                window_handle: hwnd,
                reason: None,
                raw: self.raw.clone(),
                video: self.video.clone(),
            }
        } else {
            Self {
                enabled: true,
                phase: CapturePhase::WaitingForKovaak,
                capture_session_id: self.capture_session_id.clone(),
                kovaak_process_present: process_present,
                window_handle: hwnd,
                reason: None,
                raw: CaptureSourceStatus {
                    state: CaptureSourceState::Waiting,
                    reason: None,
                },
                video: CaptureSourceStatus {
                    state: CaptureSourceState::Waiting,
                    reason: None,
                },
            }
        }
    }

    fn raw_only_degraded(capture_session_id: String) -> Self {
        Self {
            enabled: true,
            phase: CapturePhase::Degraded,
            capture_session_id: Some(capture_session_id),
            kovaak_process_present: true,
            window_handle: None,
            reason: Some("kovaak_window_unavailable".to_string()),
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Waiting,
                reason: Some("kovaak_window_unavailable".to_string()),
            },
        }
    }

    fn after_process_exit(&self) -> Self {
        Self {
            enabled: true,
            phase: CapturePhase::Finalizing,
            capture_session_id: self.capture_session_id.clone(),
            kovaak_process_present: false,
            window_handle: None,
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Finalizing,
                reason: None,
            },
            video: self.video.clone(),
        }
    }

    fn after_release(process_present: bool) -> Self {
        Self {
            enabled: true,
            phase: CapturePhase::WaitingForKovaak,
            capture_session_id: None,
            kovaak_process_present: process_present,
            window_handle: None,
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Waiting,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Waiting,
                reason: None,
            },
        }
    }
}

fn monitor_start_failure_status() -> CaptureCoordinatorStatus {
    CaptureCoordinatorStatus {
        enabled: false,
        phase: CapturePhase::Error,
        capture_session_id: None,
        kovaak_process_present: false,
        window_handle: None,
        reason: Some("capture_monitor_unavailable".to_string()),
        raw: CaptureSourceStatus {
            state: CaptureSourceState::Unavailable,
            reason: Some("capture_monitor_unavailable".to_string()),
        },
        video: CaptureSourceStatus {
            state: CaptureSourceState::Unavailable,
            reason: Some("capture_monitor_unavailable".to_string()),
        },
    }
}

/// F6: when the Capturing phase detects that the recording session was honestly finalized due
/// to window size drift, only the video sub-state is degraded to an explicit reason; phase/raw
/// stay unchanged, no restart flow is triggered, and the next run's release → start chain
/// recovers naturally. Non-Capturing phases (e.g. Finalizing after process exit) are not handled
/// by this path. Returning None means no change needed (already degraded or not a finalization
/// event), keeping tick idempotent and not re-flooding the event stream.
fn resized_video_degraded_status(
    current: &CaptureCoordinatorStatus,
    recording_terminated_by_resize: bool,
) -> Option<CaptureCoordinatorStatus> {
    if current.phase != CapturePhase::Capturing
        || !recording_terminated_by_resize
        || current.video.state == CaptureSourceState::Degraded
    {
        return None;
    }
    Some(CaptureCoordinatorStatus {
        video: CaptureSourceStatus {
            state: CaptureSourceState::Degraded,
            reason: Some("capture_resized_unsupported".to_string()),
        },
        ..current.clone()
    })
}

/// A finalizing run (game exited, phase/raw entering finalizing) may still fetch the snapshot
/// coverage receipt: the raw backend is kept until release, the receipt's coverage gate and
/// time-base checks are unchanged, only the fetch timing is relaxed.
fn raw_snapshot_flush_allowed(phase: CapturePhase, raw_state: CaptureSourceState) -> bool {
    matches!(
        phase,
        CapturePhase::Capturing | CapturePhase::Degraded | CapturePhase::Finalizing
    ) && matches!(
        raw_state,
        CaptureSourceState::Capturing | CaptureSourceState::Finalizing
    )
}

/// Projects "now" onto the WGC packet PTS time base (QPC/100ns): the quiet gate judges by packet
/// age. If the time-base anchor is unavailable (abnormal environment), returns None and the
/// quiet gate treats it as not quiet.
fn capture_clock_now_pts_100ns() -> Option<i64> {
    let anchor = crate::raw_input::capture_clock_anchor();
    i64::try_from(anchor.monotonic_elapsed_ns / 100).ok()
}

/// Pure decision for the resize-rebuild safety gates (0930 decision). None means all four gates
/// are open and rebuild is allowed; Some(reason) is a bare blocking code (dlog only, not part of
/// the control-plane reason contract).
/// The "recording_terminated_by_resize" gate is short-circuited by the caller beforehand (tick
/// idempotency semantics) and is not repeated in this function.
fn resize_rebuild_block_reason(
    replay_export_in_flight: bool,
    last_packet_age_100ns: Option<i64>,
    since_last_rebuild: Option<Duration>,
) -> Option<&'static str> {
    if replay_export_in_flight {
        return Some("resize_rebuild_export_in_flight");
    }
    let quiet_100ns =
        i64::try_from(RESIZE_REBUILD_QUIET_DURATION.as_nanos() / 100).unwrap_or(i64::MAX);
    match last_packet_age_100ns {
        // Age unknown (no packet or time-base conversion failed) → cannot prove quiet, defer.
        None => return Some("resize_rebuild_buffer_unquiet"),
        // A negative age means a misaligned time base; likewise treated as not quiet.
        Some(age) if age < quiet_100ns => return Some("resize_rebuild_buffer_unquiet"),
        _ => {}
    }
    if since_last_rebuild.is_some_and(|elapsed| elapsed < RESIZE_REBUILD_MIN_INTERVAL) {
        return Some("resize_rebuild_rate_limited");
    }
    None
}

/// Result of one resize-rebuild attempt. Deferred means the safety gates were not open at
/// execution time (doesn't consume rate-limit quota; re-evaluated next tick); Failed is a real
/// startup failure, handled by the existing degraded fallback.
#[derive(Debug, PartialEq, Eq)]
enum ResizeRebuildOutcome {
    Rebuilt,
    Deferred(&'static str),
    Failed(String),
}

#[derive(Clone, Debug)]
pub struct CaptureControlConnection {
    pub address: SocketAddr,
    pub secret: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExportReplayRequest {
    pub request_id: String,
    pub run_id: u64,
    pub capture_session_id: String,
    pub start_epoch_ms: i64,
    pub end_epoch_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum ControlRequest {
    Status,
    FlushRawSnapshot { capture_session_id: String },
    ExportReplay(ExportReplayRequest),
    ReleaseCaptureSession { capture_session_id: String },
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum ControlRequestWire {
    #[serde(rename = "status")]
    Status { secret: String },
    #[serde(rename = "flushRawSnapshot")]
    FlushRawSnapshot {
        secret: String,
        capture_session_id: String,
    },
    #[serde(rename = "exportReplay")]
    ExportReplay {
        secret: String,
        request_id: String,
        run_id: u64,
        capture_session_id: String,
        start_epoch_ms: i64,
        end_epoch_ms: i64,
    },
    #[serde(rename = "releaseCaptureSession")]
    ReleaseCaptureSession {
        secret: String,
        capture_session_id: String,
    },
}

#[derive(Clone, Debug)]
struct ManagedExportPaths {
    mp4: PathBuf,
    receipt: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileFingerprint {
    size: u64,
    digest: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredReplayReceipt {
    requested_start_100ns: i64,
    requested_end_100ns: i64,
    decode_start_100ns: i64,
    visible_duration_100ns: i64,
    decode_preroll_100ns: i64,
    packet_count: usize,
    encoded_bytes: usize,
    reencoded_frames: u64,
    capture_clock: StoredCaptureClock,
    // Lesion A: window-size-drift letterbox following events (epoch millisecond axis; canonicalMs
    // and resizeEvents.atUtcMs share the same source and axis). #[serde(default)] is a hard
    // backward-compat requirement: old receipts persisted to disk lack this key, and reading them
    // back must succeed and be treated as no transform.
    #[serde(default)]
    geometry_events: Vec<GeometryEvent>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredCaptureClock {
    utc_epoch_ms: i64,
    qpc_ns: u128,
    clock_source: String,
    timebase_version: String,
}

impl From<CaptureClockMetadata> for StoredCaptureClock {
    fn from(clock: CaptureClockMetadata) -> Self {
        Self {
            utc_epoch_ms: clock.utc_epoch_ms,
            qpc_ns: clock.qpc_ns,
            clock_source: clock.clock_source.to_string(),
            timebase_version: clock.timebase_version.to_string(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReceiptRecord {
    version: String,
    request_digest: String,
    request_id: String,
    run_id: u64,
    capture_session_id: String,
    start_epoch_ms: i64,
    end_epoch_ms: i64,
    replay: StoredReplayReceipt,
    file: FileFingerprint,
}

impl ReceiptRecord {
    fn placeholder(request: &ExportReplayRequest) -> Self {
        Self {
            version: "capture_receipt.v1".to_string(),
            request_digest: request_digest(request),
            request_id: request.request_id.clone(),
            run_id: request.run_id,
            capture_session_id: request.capture_session_id.clone(),
            start_epoch_ms: request.start_epoch_ms,
            end_epoch_ms: request.end_epoch_ms,
            replay: StoredReplayReceipt {
                requested_start_100ns: 0,
                requested_end_100ns: 0,
                decode_start_100ns: 0,
                visible_duration_100ns: 0,
                decode_preroll_100ns: 0,
                packet_count: 0,
                encoded_bytes: 0,
                reencoded_frames: 0,
                capture_clock: StoredCaptureClock {
                    utc_epoch_ms: 0,
                    qpc_ns: 0,
                    clock_source: "unavailable".to_string(),
                    timebase_version: "time_alignment.v2".to_string(),
                },
                geometry_events: Vec::new(),
            },
            file: FileFingerprint {
                size: 0,
                digest: String::new(),
            },
        }
    }

    #[cfg(test)]
    fn fixture(request: ExportReplayRequest) -> Self {
        Self {
            version: "capture_receipt.v1".to_string(),
            request_digest: request_digest(&request),
            request_id: request.request_id,
            run_id: request.run_id,
            capture_session_id: request.capture_session_id,
            start_epoch_ms: request.start_epoch_ms,
            end_epoch_ms: request.end_epoch_ms,
            replay: StoredReplayReceipt {
                requested_start_100ns: 0,
                requested_end_100ns: 10_000_000,
                decode_start_100ns: 0,
                visible_duration_100ns: 10_000_000,
                decode_preroll_100ns: 0,
                packet_count: 1,
                encoded_bytes: 3,
                reencoded_frames: 0,
                capture_clock: StoredCaptureClock {
                    utc_epoch_ms: 1_000,
                    qpc_ns: 0,
                    clock_source: "test".to_string(),
                    timebase_version: "time_alignment.v2".to_string(),
                },
                geometry_events: Vec::new(),
            },
            file: FileFingerprint::from_bytes(b"mp4"),
        }
    }

    fn from_export(
        request: &ExportReplayRequest,
        receipt: ReplayExportReceipt,
        path: &Path,
    ) -> Result<Self, String> {
        Ok(Self {
            version: "capture_receipt.v1".to_string(),
            request_digest: request_digest(request),
            request_id: request.request_id.clone(),
            run_id: request.run_id,
            capture_session_id: request.capture_session_id.clone(),
            start_epoch_ms: request.start_epoch_ms,
            end_epoch_ms: request.end_epoch_ms,
            replay: StoredReplayReceipt {
                requested_start_100ns: receipt.requested_start_100ns,
                requested_end_100ns: receipt.requested_end_100ns,
                decode_start_100ns: receipt.decode_start_100ns,
                visible_duration_100ns: receipt.visible_duration_100ns,
                decode_preroll_100ns: receipt.decode_preroll_100ns,
                packet_count: receipt.packet_count,
                encoded_bytes: receipt.encoded_bytes,
                reencoded_frames: receipt.reencoded_frames,
                capture_clock: receipt.capture_clock.into(),
                geometry_events: receipt.geometry_events,
            },
            file: FileFingerprint::from_file(path)?,
        })
    }

    fn write_atomic(&self, path: &Path) -> Result<(), String> {
        let parent = path
            .parent()
            .ok_or_else(|| "receipt path has no parent".to_string())?;
        let temporary = parent.join(format!(
            ".{}.partial",
            path.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("receipt")
        ));
        let payload = serde_json::to_vec(self)
            .map_err(|error| format!("capture receipt serialization failed: {error}"))?;
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|error| format!("capture receipt partial creation failed: {error}"))?;
        file.write_all(&payload)
            .and_then(|()| file.flush())
            .and_then(|()| file.sync_all())
            .map_err(|error| format!("capture receipt write failed: {error}"))?;
        drop(file);
        fs::rename(&temporary, path)
            .map_err(|error| format!("capture receipt publication failed: {error}"))
    }

    fn read_matching(paths: &ManagedExportPaths, request: &Self) -> Result<bool, String> {
        if !paths.mp4.is_file() || !paths.receipt.is_file() {
            return Ok(false);
        }
        let bytes = fs::read(&paths.receipt)
            .map_err(|error| format!("capture receipt read failed: {error}"))?;
        let observed: Self = serde_json::from_slice(&bytes)
            .map_err(|_| "capture receipt is malformed".to_string())?;
        if !observed.matches_request_record(request) {
            return Err("existing capture artifact conflicts with the export request".to_string());
        }
        if FileFingerprint::from_file(&paths.mp4)? != observed.file {
            return Err(
                "existing capture artifact fingerprint does not match its receipt".to_string(),
            );
        }
        Ok(true)
    }

    fn matches_request_record(&self, expected: &Self) -> bool {
        self.version == expected.version
            && self.request_digest == expected.request_digest
            && self.request_id == expected.request_id
            && self.run_id == expected.run_id
            && self.capture_session_id == expected.capture_session_id
            && self.start_epoch_ms == expected.start_epoch_ms
            && self.end_epoch_ms == expected.end_epoch_ms
    }

    fn read(path: &Path) -> Result<Self, String> {
        serde_json::from_slice(
            &fs::read(path).map_err(|error| format!("capture receipt read failed: {error}"))?,
        )
        .map_err(|_| "capture receipt is malformed".to_string())
    }
}

impl FileFingerprint {
    #[cfg(test)]
    fn from_bytes(bytes: &[u8]) -> Self {
        Self {
            size: bytes.len() as u64,
            digest: sha256_hex(bytes),
        }
    }

    fn from_file(path: &Path) -> Result<Self, String> {
        let mut file =
            File::open(path).map_err(|error| format!("capture artifact read failed: {error}"))?;
        let mut buffer = [0_u8; 64 * 1024];
        let mut size = 0_u64;
        let mut hasher = StreamingSha256::new();
        loop {
            let count = file
                .read(&mut buffer)
                .map_err(|error| format!("capture artifact read failed: {error}"))?;
            if count == 0 {
                break;
            }
            size = size
                .checked_add(count as u64)
                .ok_or_else(|| "capture artifact size overflow".to_string())?;
            hasher.update(&buffer[..count])?;
        }
        Ok(Self {
            size,
            digest: hasher.finish()?,
        })
    }
}

fn request_digest(request: &ExportReplayRequest) -> String {
    sha256_hex(
        format!(
            "capture_export.v1|{}|{}|{}|{}|{}",
            request.request_id,
            request.run_id,
            request.capture_session_id,
            request.start_epoch_ms,
            request.end_epoch_ms,
        )
        .as_bytes(),
    )
}

fn sha256_hex(bytes: &[u8]) -> String {
    to_hex(Sha256::digest(bytes).as_slice())
}

fn to_hex(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

struct StreamingSha256(Sha256);

impl StreamingSha256 {
    fn new() -> Self {
        Self(Sha256::new())
    }

    fn update(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.0.update(bytes);
        Ok(())
    }

    fn finish(self) -> Result<String, String> {
        Ok(to_hex(self.0.finalize().as_slice()))
    }
}

pub struct CaptureCoordinatorState {
    data_root: PathBuf,
    raw_input: Arc<RawInputState>,
    window_capture: Arc<Mutex<WindowCaptureState>>,
    status: Mutex<CaptureCoordinatorStatus>,
    diagnostic_events: Mutex<VecDeque<CaptureDiagnosticEvent>>,
    finalizing_since: Mutex<Option<Instant>>,
    raw_unhealthy_since: Mutex<Option<Instant>>,
    // Rate-limit anchor for video capture start-failure dlogs: the coordinator advancing by phase
    // may trigger multiple start failures per run, so logs are rate-limited to "first + one every
    // 30s"; human-readable details are also kept in full in the startup-failure snapshot
    // (diagnostics bundle v7).
    video_capture_failure_log_at: Mutex<Option<Instant>>,
    // Rate-limit anchor for raw health restart events: recover_unhealthy_raw's 6s pacing can form
    // a minute-scale restart loop under worst-case load, so events are rate-limited to "first + one
    // every 30s" to keep a 6s-period restart storm from flooding the 64-entry event ring; error
    // details also go to dlog in full.
    raw_health_restart_event_at: Mutex<Option<Instant>>,
    // Rate-limit anchor for resize rebuilds (0930 decision): records the last rebuild attempt time;
    // no retry within 10s, preventing continuous resizes from dragging the window border from
    // flooding rebuilds.
    last_resize_rebuild_at: Mutex<Option<Instant>>,
    shutdown: Arc<AtomicBool>,
    monitor: Mutex<Option<JoinHandle<()>>>,
    control: Mutex<Option<ControlServer>>,
    // Degrade marker for control-channel server setup failure: non-None means the control plane is
    // absent, capture is disabled entirely while the shell starts normally; the value is always
    // CAPTURE_CONTROL_BIND_FAILED. It is a Mutex because ControlServer::bind needs the
    // coordinator's Weak, so the bind result can only occur after the Arc is built, and the degrade
    // info is backfilled via interior mutability.
    control_bind_failure: Mutex<Option<String>>,
}

/// Failure dlog rate-limit rule: the first one is always emitted, then one every 30s.
const VIDEO_CAPTURE_FAILURE_LOG_INTERVAL: Duration = Duration::from_secs(30);

fn video_capture_failure_log_allowed(last: Option<Instant>, now: Instant) -> bool {
    last.is_none_or(|at| now.duration_since(at) >= VIDEO_CAPTURE_FAILURE_LOG_INTERVAL)
}

/// Rate-limit rule for raw health restart events: same parameters as failure dlogs (first + one
/// every 30s). recover_unhealthy_raw's 6s pacing can form a minute-scale restart loop under
/// worst-case load; without rate limiting it would flood the 64-entry event ring and crowd out
/// phase-transition evidence.
const RAW_HEALTH_RESTART_EVENT_INTERVAL: Duration = Duration::from_secs(30);

fn raw_health_restart_event_allowed(last: Option<Instant>, now: Instant) -> bool {
    last.is_none_or(|at| now.duration_since(at) >= RAW_HEALTH_RESTART_EVENT_INTERVAL)
}

/// Diagnostic event for a raw health restart: reason is a fixed bare code (control-plane contract
/// ^[a-z][a-z0-9_]{0,63}$, human-readable details only in dlog); phase/sub-states are taken from
/// the coordinator status at the moment of the restart decision.
fn raw_health_restart_event(status: &CaptureCoordinatorStatus) -> CaptureDiagnosticEvent {
    CaptureDiagnosticEvent {
        timestamp_utc_ms: diagnostic_now_ms(),
        phase: status.phase,
        reason: Some("raw_health_restart".to_string()),
        kovaak_process_present: status.kovaak_process_present,
        raw_state: status.raw.state,
        video_state: status.video.state,
    }
}

impl CaptureCoordinatorState {
    /// [rb P1-7 2026-10-11] Construction no longer returns Err (the old Err chain, via the setup `?`,
    /// became a tauri "Failed to setup app" panic, exit 101 crash on startup -- same governing
    /// principle as 0f6a0362 fix D (packaged_runtime_layout resource check degrade): never panic on
    /// the setup main thread). All real failure surfaces degrade in place and are carried by the
    /// cause code/log of the corresponding path: data root directory creation failure (disk full /
    /// antivirus ransomware-protection family) is logged to dlog and construction continues, with
    /// each later write reporting errors explicitly via the existing failure path; bind failure
    /// keeps the "capture disabled + CAPTURE_CONTROL_BIND_FAILED" degrade contract.
    pub fn new(
        data_root: PathBuf,
        raw_input: Arc<RawInputState>,
        window_capture: Arc<Mutex<WindowCaptureState>>,
    ) -> Arc<Self> {
        Self::new_inner(data_root, raw_input, window_capture, |coordinator| {
            ControlServer::bind(Arc::downgrade(coordinator))
        })
    }

    /// Internal constructor with injectable bind result: the real path passes ControlServer::bind,
    /// tests inject Err to verify the degrade contract. Control-plane server setup failure
    /// (antivirus blocking sockets / corrupted Winsock, production precedent) does not block
    /// startup: dlog records the raw error, capture is degraded to disabled with a fixed cause
    /// code, the shell starts normally and no capture env is injected into the runtime.
    fn new_inner(
        data_root: PathBuf,
        raw_input: Arc<RawInputState>,
        window_capture: Arc<Mutex<WindowCaptureState>>,
        bind: impl FnOnce(&Arc<Self>) -> Result<ControlServer, String>,
    ) -> Arc<Self> {
        if !data_root.is_absolute() {
            // Upstream only constructs from app_data_dir / an absolute temp dir; this branch is
            // maintained as unreachable. Degrade without panic: write failures under a relative
            // root surface explicitly at the use sites.
            crate::dlog!(
                "[capture-coordinator] capture data root is not absolute: {} —— continuing; per-path failures surface at use sites",
                data_root.display()
            );
        }
        if let Err(error) = fs::create_dir_all(&data_root) {
            // [rb P1-7] Directory creation failure (disk full / antivirus ransomware protection)
            // must not make setup return Err and crash on startup: leave a dlog trace and construct
            // as usual; writes such as switch persistence / receipt persist to disk fail on their
            // own paths with cause/logs, so observability is not silent.
            crate::dlog!(
                "[capture-coordinator] capture data root creation failed: {error} —— continuing; per-path failures surface at use sites"
            );
        }
        let coordinator = Arc::new(Self {
            data_root,
            raw_input,
            window_capture,
            status: Mutex::new(CaptureCoordinatorStatus::disabled()),
            diagnostic_events: Mutex::new(VecDeque::from([CaptureDiagnosticEvent {
                timestamp_utc_ms: diagnostic_now_ms(),
                phase: CapturePhase::Disabled,
                reason: None,
                kovaak_process_present: false,
                raw_state: CaptureSourceState::Disabled,
                video_state: CaptureSourceState::Disabled,
            }])),
            finalizing_since: Mutex::new(None),
            raw_unhealthy_since: Mutex::new(None),
            video_capture_failure_log_at: Mutex::new(None),
            raw_health_restart_event_at: Mutex::new(None),
            last_resize_rebuild_at: Mutex::new(None),
            shutdown: Arc::new(AtomicBool::new(false)),
            monitor: Mutex::new(None),
            control: Mutex::new(None),
            control_bind_failure: Mutex::new(None),
        });
        match bind(&coordinator) {
            Ok(server) => match coordinator.control.lock() {
                Ok(mut control) => {
                    control.replace(server);
                }
                Err(_) => {
                    // [rb P1-7] Poisoned slot does not panic: degrade under the same contract as bind
                    // failure. First cleanly shut down the accept thread of the already-bound server,
                    // then set the degrade marker.
                    crate::dlog!(
                        "[capture-coordinator] capture control state poisoned after bind, capture degraded disabled"
                    );
                    server.shutdown();
                    if let Ok(mut failure) = coordinator.control_bind_failure.lock() {
                        *failure = Some(CAPTURE_CONTROL_BIND_FAILED.to_string());
                    }
                }
            },
            Err(error) => {
                crate::dlog!("[capture-control] {error}, capture degraded disabled");
                if let Ok(mut failure) = coordinator.control_bind_failure.lock() {
                    *failure = Some(CAPTURE_CONTROL_BIND_FAILED.to_string());
                }
            }
        }
        coordinator
    }

    /// Control-plane degrade cause (None = control channel healthy); a poisoned slot is treated as
    /// no degrade - better to lose one interception than to let the capture side panic.
    fn control_bind_failure_code(&self) -> Option<String> {
        self.control_bind_failure
            .lock()
            .ok()
            .and_then(|failure| failure.clone())
    }

    pub fn control_connection(&self) -> Result<CaptureControlConnection, String> {
        self.control
            .lock()
            .map_err(|_| "capture control state is unavailable".to_string())?
            .as_ref()
            .map(ControlServer::connection)
            .ok_or_else(|| "capture control server is unavailable".to_string())
    }

    /// Rate limit for failure dlog: the first one always goes out, then one per 30s; bookkeeping is
    /// done when allowed. A poisoned slot is treated as not allowed (better to lose a log line than
    /// to panic the capture side).
    fn video_capture_failure_log_allowed(&self) -> bool {
        let Ok(mut slot) = self.video_capture_failure_log_at.lock() else {
            return false;
        };
        let allowed = video_capture_failure_log_allowed(*slot, Instant::now());
        if allowed {
            *slot = Some(Instant::now());
        }
        allowed
    }

    /// Rate limit for raw health restart events: same shape as failure dlog (first always goes out,
    /// then one per 30s, bookkeeping when allowed); a poisoned slot is treated as not allowed.
    fn raw_health_restart_event_allowed(&self) -> bool {
        let Ok(mut slot) = self.raw_health_restart_event_at.lock() else {
            return false;
        };
        let allowed = raw_health_restart_event_allowed(*slot, Instant::now());
        if allowed {
            *slot = Some(Instant::now());
        }
        allowed
    }

    /// Append a diagnostic event, keeping a ring cap of 64 entries (oldest evicted first).
    fn push_diagnostic_event(&self, event: CaptureDiagnosticEvent) {
        if let Ok(mut events) = self.diagnostic_events.lock() {
            events.push_back(event);
            while events.len() > DIAGNOSTIC_EVENT_LIMIT {
                events.pop_front();
            }
        }
    }

    pub fn status(&self) -> CaptureCoordinatorStatus {
        let mut status = self
            .status
            .lock()
            .map(|status| status.clone())
            .unwrap_or_else(|_| CaptureCoordinatorStatus {
                enabled: false,
                phase: CapturePhase::Error,
                capture_session_id: None,
                kovaak_process_present: false,
                window_handle: None,
                reason: Some("capture coordinator state is unavailable".to_string()),
                raw: CaptureSourceStatus {
                    state: CaptureSourceState::Unavailable,
                    reason: Some("coordinator_state_unavailable".to_string()),
                },
                video: CaptureSourceStatus {
                    state: CaptureSourceState::Unavailable,
                    reason: Some("coordinator_state_unavailable".to_string()),
                },
            });
        // When the control plane is degraded, the disabled state must carry a cause code: the
        // settings page polling uses it to show "capture unavailable" rather than a silent
        // plain disabled.
        if !status.enabled && status.reason.is_none() {
            if let Some(code) = self.control_bind_failure_code() {
                status.reason = Some(code);
            }
        }
        status
    }

    pub fn diagnostic_events(&self) -> Vec<CaptureDiagnosticEvent> {
        self.diagnostic_events
            .lock()
            .map(|events| events.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn diagnostic_data_root(&self) -> String {
        self.data_root.to_string_lossy().into_owned()
    }

    pub fn set_enabled(
        self: &Arc<Self>,
        enabled: bool,
    ) -> Result<CaptureCoordinatorStatus, String> {
        let previously_enabled = self.status().enabled;
        if !enabled {
            self.disable()?;
            if previously_enabled {
                self.persist_capture_enabled(false);
            }
            return Ok(self.status());
        }
        if let Some(code) = self.control_bind_failure_code() {
            // No fake enable when the control plane is absent: otherwise the UI shows on but the
            // backend gets no trajectory (silent degrade); must explicitly reject with the same
            // stable code as the startup degrade.
            return Err(code);
        }
        let next_status = {
            let status = self
                .status
                .lock()
                .map_err(|_| "capture coordinator state is unavailable".to_string())?;
            if status.enabled {
                return Ok(status.clone());
            }
            status.after_enable(false, None)
        };
        self.replace_status(next_status);
        if let Err(error) = self.start_monitor() {
            self.replace_status(monitor_start_failure_status());
            return Err(error);
        }
        self.persist_capture_enabled(true);
        Ok(self.status())
    }

    /// Restore the persisted master switch at startup (called in setup, before the window is shown).
    /// A missing or corrupt file keeps the default off; restore failure likewise does not block
    /// startup, and a leftover enabled file makes the next startup try again. Coexists idempotently
    /// with later repeated enables from the frontend.
    pub fn restore_persisted_enabled(self: &Arc<Self>) {
        match load_capture_enabled_file(&self.data_root) {
            Ok(Some(true)) => {
                if let Err(error) = self.set_enabled(true) {
                    crate::dlog!("[capture-enabled] restore failed, staying disabled: {error}");
                } else {
                    crate::dlog!("[capture-enabled] restored enabled=true from persisted state");
                }
            }
            Ok(_) => {}
            Err(error) => {
                crate::dlog!("[capture-enabled] {error}, staying disabled");
            }
        }
    }

    /// Master switch persistence is best-effort: write failure is only logged; the already applied
    /// in-memory state is not rolled back.
    fn persist_capture_enabled(&self, enabled: bool) {
        if let Err(error) = write_capture_enabled_file(&self.data_root, enabled) {
            crate::dlog!("[capture-enabled] persistence failed: {error}");
        }
    }

    fn start_monitor(self: &Arc<Self>) -> Result<(), String> {
        let mut monitor = self
            .monitor
            .lock()
            .map_err(|_| "capture monitor state is unavailable".to_string())?;
        if monitor.is_some() {
            return Ok(());
        }
        let coordinator = Arc::downgrade(self);
        let shutdown = Arc::clone(&self.shutdown);
        *monitor = Some(
            thread::Builder::new()
                .name("aiming-cookie-capture-coordinator".to_string())
                .spawn(move || {
                    while !shutdown.load(Ordering::Acquire) {
                        let Some(coordinator) = coordinator.upgrade() else {
                            break;
                        };
                        coordinator.monitor_once();
                        thread::sleep(MONITOR_INTERVAL);
                    }
                })
                .map_err(|_| "capture_monitor_unavailable".to_string())?,
        );
        Ok(())
    }

    fn monitor_once(&self) {
        let (process_present, hwnd) = match find_kovaak_window() {
            Ok(result) => result,
            Err(code) => {
                self.replace_status(CaptureCoordinatorStatus {
                    enabled: true,
                    phase: CapturePhase::Error,
                    capture_session_id: None,
                    kovaak_process_present: false,
                    window_handle: None,
                    reason: Some(code.to_string()),
                    raw: CaptureSourceStatus {
                        state: CaptureSourceState::Unavailable,
                        reason: Some(code.to_string()),
                    },
                    video: CaptureSourceStatus {
                        state: CaptureSourceState::Unavailable,
                        reason: Some(code.to_string()),
                    },
                });
                return;
            }
        };
        let current = self.status();
        if !current.enabled {
            return;
        }
        if current.phase == CapturePhase::Finalizing && self.release_stale_finalizing() {
            // Forced fallback already happened this round; next round re-evaluates capture by new state.
            return;
        }
        if !process_present {
            if matches!(
                current.phase,
                CapturePhase::Capturing | CapturePhase::Degraded
            ) {
                // Keep the raw backend during finalizing: the Python finalizer must fetch the coverage
                // receipt in the finalizing phase to attach the trace immediately (otherwise the
                // finalizing run waits out the full snapshot retention period).
                // The real end points for raw are release / stale / disable; see those branches.
                self.replace_status(current.after_process_exit());
            } else if current.phase != CapturePhase::Finalizing {
                self.replace_status(current.after_enable(process_present, hwnd));
            }
            return;
        }
        if current.phase == CapturePhase::Finalizing {
            return;
        }
        if current.phase == CapturePhase::Capturing {
            self.recover_unhealthy_raw();
            self.report_following_resize(&current);
            self.report_or_rebuild_resized_video(&current, hwnd, |capture, hwnd| {
                capture.stop();
                capture.start_for_window(hwnd)
            });
            return;
        }
        if let Err(error) = self.raw_input.set_enabled(true) {
            // reason holds only a pure error code (Python control-plane contract
            // ^[a-z][a-z0-9_]{0,63}$); human-readable details go to the native log and must not be
            // put into reason (0929 contract-violation fix).
            crate::dlog!(
                "[capture-coordinator] raw input enable failed: {}",
                bounded_diagnostic_text(&error)
            );
            let reason = "raw_input_unavailable".to_string();
            self.replace_status(CaptureCoordinatorStatus {
                enabled: true,
                phase: CapturePhase::Error,
                capture_session_id: None,
                kovaak_process_present: true,
                window_handle: hwnd,
                reason: Some(reason.clone()),
                raw: CaptureSourceStatus {
                    state: CaptureSourceState::Unavailable,
                    reason: Some(reason),
                },
                video: current.video,
            });
            return;
        }
        let capture_session_id = current
            .capture_session_id
            .clone()
            .unwrap_or_else(create_ephemeral_secret);
        let Some(hwnd) = hwnd else {
            self.replace_status(CaptureCoordinatorStatus::raw_only_degraded(
                capture_session_id,
            ));
            return;
        };
        if !is_current_kovaak_window(hwnd) {
            self.replace_status(current.after_enable(true, None));
            return;
        }
        let capture = self.window_capture.lock();
        let outcome = capture
            .map_err(|_| "window capture state is unavailable".to_string())
            .and_then(|mut capture| capture.start_for_window(hwnd));
        match outcome {
            Ok(_) => self.replace_status(CaptureCoordinatorStatus {
                enabled: true,
                phase: CapturePhase::Capturing,
                capture_session_id: Some(capture_session_id),
                kovaak_process_present: true,
                window_handle: Some(hwnd),
                reason: None,
                raw: CaptureSourceStatus {
                    state: CaptureSourceState::Capturing,
                    reason: None,
                },
                video: CaptureSourceStatus {
                    state: CaptureSourceState::Capturing,
                    reason: None,
                },
            }),
            Err(error) => {
                // reason holds only a pure error code (Python control-plane contract
                // ^[a-z][a-z0-9_]{0,63}$); human-readable details go to the native log and must not
                // be put into reason (0929 contract-violation fix: a reason with text once made the
                // backend judge schema_invalid, cascading into dead sessions never being released and
                // video trajectories being lost for every later run).
                if self.video_capture_failure_log_allowed() {
                    crate::dlog!(
                        "[capture-coordinator] window capture start failed: {}",
                        bounded_diagnostic_text(&error)
                    );
                }
                let reason = "video_capture_unavailable".to_string();
                self.replace_status(CaptureCoordinatorStatus {
                    enabled: true,
                    phase: CapturePhase::Degraded,
                    capture_session_id: Some(capture_session_id),
                    kovaak_process_present: true,
                    window_handle: Some(hwnd),
                    reason: Some(reason.clone()),
                    raw: CaptureSourceStatus {
                        state: CaptureSourceState::Capturing,
                        reason: None,
                    },
                    video: CaptureSourceStatus {
                        state: CaptureSourceState::Degraded,
                        reason: Some(reason),
                    },
                })
            }
        }
    }

    fn replace_status(&self, replacement: CaptureCoordinatorStatus) {
        if let Ok(mut status) = self.status.lock() {
            let enters_finalizing = status.phase != CapturePhase::Finalizing
                && replacement.phase == CapturePhase::Finalizing;
            let exits_finalizing = status.phase == CapturePhase::Finalizing
                && replacement.phase != CapturePhase::Finalizing;
            if status.phase != replacement.phase {
                crate::dlog!(
                    "[capture-export] phase {:?} -> {:?} session={:?}",
                    status.phase,
                    replacement.phase,
                    replacement.capture_session_id
                );
            }
            let event = if *status != replacement {
                Some(CaptureDiagnosticEvent {
                    timestamp_utc_ms: diagnostic_now_ms(),
                    phase: replacement.phase,
                    reason: replacement
                        .reason
                        .clone()
                        .map(|value| bounded_diagnostic_text(&value)),
                    kovaak_process_present: replacement.kovaak_process_present,
                    raw_state: replacement.raw.state,
                    video_state: replacement.video.state,
                })
            } else {
                None
            };
            *status = replacement;
            drop(status);
            if enters_finalizing || exits_finalizing {
                if let Ok(mut since) = self.finalizing_since.lock() {
                    *since = if enters_finalizing {
                        Some(Instant::now())
                    } else {
                        None
                    };
                }
            }
            if let Some(event) = event {
                if let Ok(mut events) = self.diagnostic_events.lock() {
                    events.push_back(event);
                    while events.len() > DIAGNOSTIC_EVENT_LIMIT {
                        events.pop_front();
                    }
                }
            }
        }
    }

    // If release never arrives after entering Finalizing (control channel busy with export, or a
    // timing race), force-release the capture source and fall back to WaitingForKovaak so every
    // later run can capture again.
    fn release_stale_finalizing(&self) -> bool {
        let stale = self
            .finalizing_since
            .lock()
            .ok()
            .and_then(|since| *since)
            .map(|since| since.elapsed() >= FINALIZING_STALE_TIMEOUT)
            .unwrap_or(false);
        if !stale {
            return false;
        }
        let _ = self.raw_input.set_enabled(false);
        if let Ok(mut capture) = self.window_capture.lock() {
            capture.stop();
        }
        let (process_present, _hwnd) = find_kovaak_window().unwrap_or((false, None));
        self.replace_status(CaptureCoordinatorStatus::after_release(process_present));
        true
    }

    // Lesion A: while hardcoded letterbox following is in effect, mark the video sub-state as
    // capture_resized_following (state stays Capturing); clear the mark once drift resolves.
    // When finalization is present, never touch the video state - the degraded/rebuild path owns
    // it, and the two must not overwrite each other.
    fn report_following_resize(&self, current: &CaptureCoordinatorStatus) {
        if current.phase != CapturePhase::Capturing {
            return;
        }
        let (terminated, following) = match self.window_capture.lock() {
            Ok(capture) => (
                capture.recording_terminated_by_resize(),
                capture.recording_following_resize(),
            ),
            Err(_) => return,
        };
        if terminated {
            return;
        }
        if following {
            // Do not touch video degrades not caused by this chain; tick is idempotent if already
            // marked.
            if current.video.state != CaptureSourceState::Capturing
                || current.video.reason.as_deref() == Some(CAPTURE_RESIZED_FOLLOWING)
            {
                return;
            }
            self.replace_status(CaptureCoordinatorStatus {
                video: CaptureSourceStatus {
                    state: CaptureSourceState::Capturing,
                    reason: Some(CAPTURE_RESIZED_FOLLOWING.to_string()),
                },
                ..current.clone()
            });
        } else if current.video.reason.as_deref() == Some(CAPTURE_RESIZED_FOLLOWING) {
            // Drift resolved (content back to session size): clear the following mark, state unchanged.
            self.replace_status(CaptureCoordinatorStatus {
                video: CaptureSourceStatus {
                    state: CaptureSourceState::Capturing,
                    reason: None,
                },
                ..current.clone()
            });
        }
    }

    // F6 linkage: after the recording session is honestly finalized due to window size drift, first
    // degrade the video sub-state to an explicit reason (visible in the running state and event
    // stream, rather than "silently cut off but showing capturing"); when all safety gates are open,
    // automatically rebuild capture at the current window size (0930 decision), so later runs are
    // not all lost due to a single resize. capture_session_id and the raw backend are untouched.
    fn report_or_rebuild_resized_video(
        &self,
        current: &CaptureCoordinatorStatus,
        hwnd: Option<usize>,
        restart: impl FnOnce(&mut WindowCaptureState, usize) -> Result<WindowCaptureStatus, String>,
    ) {
        let (terminated, export_in_flight, last_packet_pts_100ns) = match self.window_capture.lock()
        {
            Ok(capture) => (
                capture.recording_terminated_by_resize(),
                capture.replay_export_in_flight(),
                capture.status().last_packet_pts_100ns,
            ),
            Err(_) => return,
        };
        // Do nothing without a finalization event: tick is idempotent, no repeated state/event
        // refresh.
        if !terminated {
            return;
        }
        if let Some(replacement) = resized_video_degraded_status(current, true) {
            self.replace_status(replacement);
        }
        let Some(hwnd) = hwnd else {
            return;
        };
        // Quiet gate: packet age = "now" - last encoded packet PTS (same QPC/100ns time base).
        // Unknown or negative age (time base mismatch) is always treated as not quiet and deferred.
        let quiet_age_100ns =
            capture_clock_now_pts_100ns().and_then(|now| now.checked_sub(last_packet_pts_100ns?));
        if resize_rebuild_block_reason(
            export_in_flight,
            quiet_age_100ns,
            self.resize_rebuild_rate_limit_elapsed(),
        )
        .is_some()
        {
            return;
        }
        match self.attempt_resize_rebuild(hwnd, restart) {
            ResizeRebuildOutcome::Rebuilt => {
                // Rebuild succeeded: video back to capturing; phase/session/raw stay unchanged.
                self.replace_status(CaptureCoordinatorStatus {
                    video: CaptureSourceStatus {
                        state: CaptureSourceState::Capturing,
                        reason: None,
                    },
                    ..current.clone()
                });
            }
            ResizeRebuildOutcome::Deferred(reason) => {
                crate::dlog!(
                    "[capture-coordinator] resize rebuild deferred at execution: {reason}"
                );
            }
            ResizeRebuildOutcome::Failed(error) => {
                // reason carries only a bare error code (control-plane contract ^[a-z][a-z0-9_]{0,63}$);
                // human-readable details go to the native log, never into reason (0929 remediation).
                if self.video_capture_failure_log_allowed() {
                    crate::dlog!(
                        "[capture-coordinator] resize rebuild start failed: {}",
                        bounded_diagnostic_text(&error)
                    );
                }
                // Reuse the existing video start failure semantics (phase degrades → main path
                // retries start every tick; session id unchanged); do not invent a new error code.
                let reason = "video_capture_unavailable".to_string();
                self.replace_status(CaptureCoordinatorStatus {
                    enabled: true,
                    phase: CapturePhase::Degraded,
                    capture_session_id: current.capture_session_id.clone(),
                    kovaak_process_present: true,
                    window_handle: Some(hwnd),
                    reason: Some(reason.clone()),
                    raw: CaptureSourceStatus {
                        state: CaptureSourceState::Capturing,
                        reason: None,
                    },
                    video: CaptureSourceStatus {
                        state: CaptureSourceState::Degraded,
                        reason: Some(reason),
                    },
                });
            }
        }
    }

    /// Elapsed time since the resize-rebuild rate-limit anchor; None if never rebuilt.
    fn resize_rebuild_rate_limit_elapsed(&self) -> Option<Duration> {
        self.last_resize_rebuild_at
            .lock()
            .ok()
            .and_then(|slot| *slot)
            .map(|at| at.elapsed())
    }

    /// Perform one rebuild attempt: stop the current window capture, then start again with the
    /// current window size (the new size takes effect automatically). The in-flight export recheck
    /// is done under the same lock, mutually exclusive with handle_export queuing, which rules out
    /// the sub-tick race "gate check passes → export slips in → stop destroys evidence"; a
    /// deferral does not consume the rate-limit quota.
    fn attempt_resize_rebuild(
        &self,
        hwnd: usize,
        restart: impl FnOnce(&mut WindowCaptureState, usize) -> Result<WindowCaptureStatus, String>,
    ) -> ResizeRebuildOutcome {
        let Ok(mut capture) = self.window_capture.lock() else {
            return ResizeRebuildOutcome::Failed("window capture state is unavailable".to_string());
        };
        if capture.replay_export_in_flight() {
            return ResizeRebuildOutcome::Deferred("replay_export_in_flight");
        }
        if let Ok(mut slot) = self.last_resize_rebuild_at.lock() {
            *slot = Some(Instant::now());
        }
        crate::dlog!(
            "[capture-coordinator] resize rebuild: restarting window capture at the current window size"
        );
        match restart(&mut capture, hwnd) {
            Ok(_) => ResizeRebuildOutcome::Rebuilt,
            Err(error) => ResizeRebuildOutcome::Failed(error),
        }
    }

    fn recover_unhealthy_raw(&self) {
        let raw_status = self.raw_input.status();
        let healthy = raw_status.capture_healthy;
        let should_restart = {
            let Ok(mut since) = self.raw_unhealthy_since.lock() else {
                return;
            };
            if healthy {
                *since = None;
                false
            } else {
                let started = since.get_or_insert_with(Instant::now);
                if started.elapsed() < RAW_UNHEALTHY_RESTART_TIMEOUT {
                    false
                } else {
                    *since = None;
                    true
                }
            }
        };
        if !should_restart {
            return;
        }
        // Restarts must leave a trace: dlog carries the error code and details (visible in the
        // diagnostics bundle native log tail), and the event stream carries the bare code (first
        // one rate-limited + one every 30s); otherwise a raw-only silent restart is completely
        // invisible in the diagnostics bundle (this path does not transition phase, so the event
        // ring was previously blind to it).
        crate::dlog!(
            "[capture-recovery] raw health restart: code={:?} error={:?} failures={} anchor_utc_ms={}",
            raw_status.snapshot_error_code,
            raw_status
                .snapshot_error
                .as_deref()
                .map(bounded_diagnostic_text),
            raw_status.snapshot_failures,
            raw_status.clock_anchor_utc_ms
        );
        if self.raw_health_restart_event_allowed() {
            self.push_diagnostic_event(raw_health_restart_event(&self.status()));
        }
        // Before restarting, request one barrier flush to write any points in the ring not yet
        // persisted to disk (already protected by a 5s timeout; on timeout/failure we give up; under
        // write-failure-type unhealthiness the barrier may also fail - this narrows the loss window
        // rather than eliminating it; honest quantification still relies on the receipt).
        let _ = self.raw_input.flush_snapshot_barrier();
        // Force-cycle past set_enabled's no-op when enabled is already true.
        // Video capture is left running; only the raw backend is restarted.
        let _ = self.raw_input.set_enabled(false);
        let _ = self.raw_input.set_enabled(true);
    }

    fn disable(&self) -> Result<(), String> {
        if let Ok(mut since) = self.raw_unhealthy_since.lock() {
            *since = None;
        }
        self.raw_input.set_enabled(false)?;
        self.window_capture
            .lock()
            .map_err(|_| "window capture state is unavailable".to_string())?
            .stop();
        self.replace_status(CaptureCoordinatorStatus::disabled());
        Ok(())
    }

    fn flush_raw_snapshot(
        &self,
        capture_session_id: &str,
    ) -> Result<SnapshotBarrierReceipt, String> {
        let status = self.status();
        if status.capture_session_id.as_deref() != Some(capture_session_id) {
            return Err("capture_session_mismatch".to_string());
        }
        if !raw_snapshot_flush_allowed(status.phase, status.raw.state) {
            return Err("raw_snapshot_unavailable".to_string());
        }
        self.raw_input.flush_snapshot_barrier()
    }

    fn handle_export(&self, request: ExportReplayRequest) -> Result<ReceiptRecord, String> {
        let started = Instant::now();
        crate::dlog!(
            "[capture-export] handle_export: id={} run={} session={}",
            request.request_id,
            request.run_id,
            request.capture_session_id
        );
        let status = self.status();
        if !matches!(
            status.phase,
            CapturePhase::Capturing | CapturePhase::Finalizing
        ) {
            crate::dlog!(
                "[capture-export] handle_export: phase={:?} rejects export",
                status.phase
            );
            return Err("capture_unavailable".to_string());
        }
        if status.capture_session_id.as_deref() != Some(request.capture_session_id.as_str()) {
            crate::dlog!(
                "[capture-export] handle_export: session mismatch current={:?} requested={}",
                status.capture_session_id,
                request.capture_session_id
            );
            return Err("capture_session_mismatch".to_string());
        }
        let paths = managed_export_paths(&self.data_root, request.run_id, &request.request_id)?;
        let placeholder = ReceiptRecord::placeholder(&request);
        if paths.mp4.exists() || paths.receipt.exists() {
            crate::dlog!(
                "[capture-export] handle_export: artifacts already exist, revalidating {}",
                paths.mp4.display()
            );
            return match ReceiptRecord::read_matching(&paths, &placeholder) {
                Ok(true) => ReceiptRecord::read(&paths.receipt),
                Ok(false) => Err("existing capture artifact is incomplete".to_string()),
                Err(error) => Err(error),
            };
        }
        // Rebuild safety gate (b): the in-flight export count starts before queuing into mux and
        // lasts until the receipt is finalized; the guard's Drop ensures panics/early returns never
        // miss the decrement, and the capture-stopping rebuild decision uses it to avoid in-flight
        // exports.
        let _export_in_flight = ReplayExportInFlightGuard::begin(&self.window_capture);
        let receiver = {
            let capture = self
                .window_capture
                .lock()
                .map_err(|_| "window capture state is unavailable".to_string())?;
            let (start_100ns, end_100ns) = capture
                .epoch_window_to_replay_pts(request.start_epoch_ms, request.end_epoch_ms)
                .map_err(|_| "capture_window_invalid".to_string())?;
            crate::dlog!(
                "[capture-export] handle_export: pts window {}..{} path={}",
                start_100ns,
                end_100ns,
                paths.mp4.display()
            );
            capture
                .request_replay_export(start_100ns, end_100ns, paths.mp4.clone())
                .map_err(|error| replay_failure_code(error.kind).to_string())?
        };
        crate::dlog!("[capture-export] handle_export: queued, waiting for mux worker");
        let receipt = self.wait_for_export(receiver)?;
        let record = ReceiptRecord::from_export(&request, receipt, &paths.mp4)?;
        record.write_atomic(&paths.receipt)?;
        crate::dlog!(
            "[capture-export] handle_export: receipt published {} elapsed_ms={}",
            paths.receipt.display(),
            started.elapsed().as_millis()
        );
        Ok(record)
    }

    fn release_capture_session(
        &self,
        capture_session_id: &str,
    ) -> Result<CaptureCoordinatorStatus, String> {
        let current = self.status();
        if current.phase != CapturePhase::Finalizing
            || current.capture_session_id.as_deref() != Some(capture_session_id)
        {
            return Err("capture_session_mismatch".to_string());
        }
        self.window_capture
            .lock()
            .map_err(|_| "window capture state is unavailable".to_string())?
            .stop();
        // During finalizing the raw backend is kept for the finishing run's snapshot receipt;
        // release is its end.
        let _ = self.raw_input.set_enabled(false);
        let (process_present, _hwnd) = find_kovaak_window().map_err(str::to_string)?;
        let waiting = CaptureCoordinatorStatus::after_release(process_present);
        self.replace_status(waiting.clone());
        Ok(waiting)
    }

    fn wait_for_export(
        &self,
        receiver: std::sync::mpsc::Receiver<
            Result<ReplayExportReceipt, crate::window_capture::ReplayExportFailure>,
        >,
    ) -> Result<ReplayExportReceipt, String> {
        let deadline = std::time::Instant::now() + CONTROL_EXPORT_TIMEOUT;
        let started = std::time::Instant::now();
        crate::dlog!("[capture-export] wait_for_export: begin");
        let mut draining = false;
        loop {
            if self.shutdown.load(Ordering::Acquire) && !draining {
                draining = true;
                crate::dlog!(
                    "[capture-export] wait_for_export: shutdown requested, draining in-flight mux until receipt or export timeout"
                );
            }
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() {
                crate::dlog!("[capture-export] wait_for_export: timed out");
                return Err("capture_export_timed_out".to_string());
            }
            match receiver.recv_timeout(remaining.min(Duration::from_millis(50))) {
                Ok(Ok(receipt)) => {
                    crate::dlog!(
                        "[capture-export] wait_for_export: receipt packets={} elapsed_ms={}",
                        receipt.packet_count,
                        started.elapsed().as_millis()
                    );
                    return Ok(receipt);
                }
                Ok(Err(error)) => {
                    crate::dlog!(
                        "[capture-export] wait_for_export: mux failed kind={:?} elapsed_ms={}",
                        error.kind,
                        started.elapsed().as_millis()
                    );
                    return Err(replay_failure_code(error.kind).to_string());
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    crate::dlog!(
                        "[capture-export] wait_for_export: mux worker dropped the channel"
                    );
                    return Err("capture_export_failed".to_string());
                }
            }
        }
    }

    pub fn shutdown(&self) {
        self.shutdown.store(true, Ordering::Release);
        if let Ok(mut control) = self.control.lock() {
            if let Some(server) = control.take() {
                server.shutdown();
            }
        }
        if let Ok(mut monitor) = self.monitor.lock() {
            if let Some(join) = monitor.take() {
                // [rb P1-9 engineering half] The monitor's longest legitimate tick is capped by the
                // resize rebuild's stop join (65s export limit); the deadline is above it, so normal
                // path behavior is unchanged; it only prevents an abnormal hang from permanently
                // blocking the window-closing main thread.
                if !crate::join_thread_with_deadline(join, MONITOR_JOIN_TIMEOUT) {
                    crate::dlog!(
                        "[capture-coordinator] monitor thread did not exit within {MONITOR_JOIN_TIMEOUT:?}; detached"
                    );
                }
            }
        }
    }
}

/// RAII guard for in-flight export accounting: handle_export's export segment (queue → mux →
/// receipt persisted to disk) holds one; Drop decrements the count by 1, and panics/early returns
/// never miss the decrement.
struct ReplayExportInFlightGuard {
    capture: Arc<Mutex<WindowCaptureState>>,
}

impl ReplayExportInFlightGuard {
    fn begin(capture: &Arc<Mutex<WindowCaptureState>>) -> Self {
        if let Ok(state) = capture.lock() {
            state.replay_export_begin();
        }
        Self {
            capture: Arc::clone(capture),
        }
    }
}

impl Drop for ReplayExportInFlightGuard {
    fn drop(&mut self) {
        if let Ok(state) = self.capture.lock() {
            state.replay_export_end();
        }
    }
}

fn replay_failure_code(kind: crate::window_capture::ReplayExportFailureKind) -> &'static str {
    use crate::window_capture::ReplayExportFailureKind;

    match kind {
        ReplayExportFailureKind::ExportBusy => "capture_export_busy",
        ReplayExportFailureKind::CaptureUnavailable => "capture_unavailable",
        ReplayExportFailureKind::InvalidWindow | ReplayExportFailureKind::WindowTooLong => {
            "capture_window_invalid"
        }
        ReplayExportFailureKind::MissingKeyframeCoverage
        | ReplayExportFailureKind::IncompleteCoverage
        | ReplayExportFailureKind::CoverageGap => "capture_coverage_gap",
        ReplayExportFailureKind::MissingCodecConfiguration
        | ReplayExportFailureKind::UnsupportedCodecProfile
        | ReplayExportFailureKind::UnsupportedBitstreamFormat
        | ReplayExportFailureKind::UnsupportedPacketTiming
        | ReplayExportFailureKind::InvalidSnapshot
        | ReplayExportFailureKind::TimelineOverflow => "capture_video_invalid",
        ReplayExportFailureKind::IoFailure | ReplayExportFailureKind::FinalizationFailure => {
            "capture_export_failed"
        }
    }
}

impl Drop for CaptureCoordinatorState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

struct ControlServer {
    connection: CaptureControlConnection,
    shutdown: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
    connection_joins: Arc<Mutex<Vec<JoinHandle<()>>>>,
}

// [capture-export] Diagnostics: panic output in the GUI child process usually doesn't reach the log;
// after catch_unwind, this function recovers the panic message and prints it to stderr.
fn panic_message(panic: Box<dyn std::any::Any + Send>) -> String {
    panic
        .downcast_ref::<&str>()
        .map(|message| (*message).to_string())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic payload".to_string())
}

// Track in-flight connection threads; finished handles are cleaned up immediately to avoid
// unbounded growth.
fn track_control_connection_thread(
    connection_joins: &Mutex<Vec<JoinHandle<()>>>,
    join: JoinHandle<()>,
) {
    if let Ok(mut joins) = connection_joins.lock() {
        joins.retain(|join| !join.is_finished());
        joins.push(join);
    }
}

// Wait for each in-flight connection to finish before the deadline (exports take up to 60s); stop
// waiting on connections that time out (dropping the handle detaches it; the thread exits with the
// process), so shutdown never hangs.
fn join_control_connections(connection_joins: &Mutex<Vec<JoinHandle<()>>>, deadline: Instant) {
    let Ok(mut joins) = connection_joins.lock() else {
        return;
    };
    for join in joins.drain(..) {
        while !join.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        if join.is_finished() {
            let _ = join.join();
        } else {
            // [rb P1-9 UX half] Timeout abandons in-flight control connections (heaviest is the 60s
            // export): the degradation must be observable - leave a dlog trace, then detach the
            // thread, which finishes when the process exits.
            crate::dlog!(
                "[capture-coordinator] control connection did not exit by shutdown deadline; detached (in-flight export suspected)"
            );
        }
    }
}

impl ControlServer {
    fn bind(coordinator: Weak<CaptureCoordinatorState>) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|error| format!("capture control loopback bind failed: {error}"))?;
        let address = listener
            .local_addr()
            .map_err(|error| format!("capture control local address failed: {error}"))?;
        if !address.ip().is_loopback() {
            return Err("capture control must bind loopback".to_string());
        }
        listener
            .set_nonblocking(true)
            .map_err(|error| format!("capture control nonblocking setup failed: {error}"))?;
        let connection = CaptureControlConnection {
            address,
            secret: create_ephemeral_secret(),
        };
        let shutdown = Arc::new(AtomicBool::new(false));
        let thread_shutdown = Arc::clone(&shutdown);
        let thread_connection = connection.clone();
        let connection_joins = Arc::new(Mutex::new(Vec::new()));
        let thread_connection_joins = Arc::clone(&connection_joins);
        let join = thread::Builder::new()
            .name("aiming-cookie-capture-control".to_string())
            .spawn(move || {
                while !thread_shutdown.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            // Each connection is handled on its own thread: export (up to 60s) no
                            // longer monopolizes the accept loop, so status / release always
                            // respond promptly.
                            crate::dlog!(
                                "[capture-export] accept: {}",
                                stream
                                    .peer_addr()
                                    .map(|address| address.to_string())
                                    .unwrap_or_else(|_| "?".to_string())
                            );
                            let secret = thread_connection.secret.clone();
                            let coordinator = coordinator.clone();
                            let connection_shutdown = Arc::clone(&thread_shutdown);
                            match thread::Builder::new()
                                .name("aiming-cookie-capture-connection".to_string())
                                .spawn(move || {
                                    let result = std::panic::catch_unwind(
                                        std::panic::AssertUnwindSafe(|| {
                                            handle_control_connection(
                                                stream,
                                                &secret,
                                                coordinator,
                                                connection_shutdown,
                                            );
                                        }),
                                    );
                                    if let Err(panic) = result {
                                        crate::dlog!(
                                            "[capture-export] connection thread panicked: {}",
                                            panic_message(panic)
                                        );
                                    }
                                }) {
                                Ok(join) => {
                                    track_control_connection_thread(&thread_connection_joins, join)
                                }
                                // On spawn failure the connection is dropped before the request
                                // is read: the peer's recv sees a 10053 disconnect, so this must
                                // be logged explicitly.
                                Err(error) => {
                                    crate::dlog!(
                                        "[capture-export] connection spawn failed: {error}"
                                    );
                                }
                            }
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(20));
                        }
                        Err(_) => break,
                    }
                }
            })
            .map_err(|error| format!("capture control startup failed: {error}"))?;
        Ok(Self {
            connection,
            shutdown,
            join: Some(join),
            connection_joins,
        })
    }

    fn connection(&self) -> CaptureControlConnection {
        self.connection.clone()
    }

    fn shutdown(mut self) {
        self.shutdown.store(true, Ordering::Release);
        if let Some(join) = self.join.take() {
            // The accept thread uses non-blocking accept + 20ms polling and normally exits immediately;
            // the deadline here is a defensive cap on the window-closing chain and does not change
            // normal timing.
            if !crate::join_thread_with_deadline(join, CONTROL_ACCEPT_JOIN_TIMEOUT) {
                crate::dlog!(
                    "[capture-control] accept thread did not exit within {CONTROL_ACCEPT_JOIN_TIMEOUT:?}; detached"
                );
            }
        }
        // Join the accept thread first to ensure no new connections, then wait for in-flight
        // connections to finish.
        join_control_connections(
            &self.connection_joins,
            Instant::now() + CONTROL_CONNECTION_JOIN_TIMEOUT,
        );
    }
}

fn handle_control_connection(
    mut stream: TcpStream,
    secret: &str,
    coordinator: Weak<CaptureCoordinatorState>,
    shutdown: Arc<AtomicBool>,
) {
    // 0930 proposal C: the control protocol uses persistent long-lived connections (industry
    // standard practice, same as gRPC/Redis/CDP) - on some users' machines, new local loopback TCP
    // connections get randomly RST by security software (measured 8%~39%), and the old
    // one-connection-per-request mode would lose an entire run's trajectory. The line protocol,
    // authentication and single-request/single-response semantics are all unchanged; after writing
    // a response the connection is not closed and the next line is read, so old clients (close
    // after one request) are naturally backward compatible: once they read the response and close
    // the connection, the server's next read gets a clean EOF and exits.
    //
    // The listener is set to non-blocking for accept, and on Windows accepted streams inherit that
    // mode - a read timeout has no effect on a non-blocking socket (read returns WouldBlock
    // directly). A persistent connection must truly block waiting for the next request, so we
    // explicitly switch back to blocking mode here.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(CONTROL_READ_TIMEOUT));
    // [fix 2026-10-07 W2] All per-request heartbeat lines (reading request / accepted / writing
    // response) removed: capture_exit polling status every 0.5s made these three lines spam at ~120
    // lines/minute, filling the tail of the diagnostics bundle's nativeLogTail (in the 10-07 bug
    // report bundle, 1784 of 1786 lines were conn), pushing all key camera/target logs out of the
    // window. Error paths and connection-level events are kept; health is carried by the status API.
    loop {
        let started = Instant::now();
        let line = match read_control_line(&mut stream) {
            Ok(Some(line)) => line,
            Ok(None) => {
                crate::dlog!("[capture-export] conn: peer closed, cleaning up");
                break;
            }
            // A read timeout is the idle heartbeat of a persistent connection, not an error: write
            // no bytes back (to avoid breaking the client's strict request/response pairing) and
            // keep waiting for the next request; only during process shutdown is the timeout used
            // as a wakeup to exit (worst-case exit latency = one read timeout).
            Err(ControlReadError::Idle) => {
                if shutdown.load(Ordering::Acquire) {
                    break;
                }
                continue;
            }
            Err(ControlReadError::Failed(code)) => {
                crate::dlog!("[capture-export] conn: request rejected: {code}");
                let response = control_error_response("controlError", &code);
                write_control_response(&mut stream, &response, started);
                // Read-side errors (IO error/truncation/over limit): the line protocol can no
                // longer be read reliably, so exit right after writing the error response, to
                // avoid a half-dead connection spinning idle.
                break;
            }
        };
        let request = match parse_control_request(&line, secret) {
            Ok(request) => request,
            Err(code) => {
                crate::dlog!("[capture-export] conn: request rejected: {code}");
                let response = control_error_response("controlError", &code);
                if !write_control_response(&mut stream, &response, started) {
                    break;
                }
                // Protocol-level rejections (auth/format/window) do not terminate the persistent
                // connection: the transport is healthy, old clients close after reading (the next
                // read gets a clean EOF and exits), and new clients can keep reusing the same
                // connection.
                continue;
            }
        };
        let response_type = response_type_for_request(&request);
        let result = match request {
            ControlRequest::Status => coordinator
                .upgrade()
                .map(|coordinator| {
                    serde_json::json!({
                        "type": "statusResult",
                        "ok": true,
                        "status": coordinator.status(),
                    })
                })
                .ok_or_else(|| "capture_unavailable".to_string()),
            ControlRequest::FlushRawSnapshot { capture_session_id } => coordinator
                .upgrade()
                .ok_or_else(|| "capture_unavailable".to_string())
                .and_then(|coordinator| {
                    coordinator
                        .flush_raw_snapshot(&capture_session_id)
                        .map(|snapshot| {
                            serde_json::json!({
                                "type": "flushRawSnapshotResult",
                                "ok": true,
                                "captureSessionId": capture_session_id,
                                "snapshot": snapshot,
                            })
                        })
                }),
            ControlRequest::ExportReplay(request) => coordinator
                .upgrade()
                .ok_or_else(|| "capture_unavailable".to_string())
                .and_then(|coordinator| {
                    coordinator.handle_export(request).map(|receipt| {
                        serde_json::json!({
                            "type": "exportReplayResult",
                            "ok": true,
                            "requestDigest": receipt.request_digest,
                            "captureSessionId": receipt.capture_session_id,
                            "requestedStartEpochMs": receipt.start_epoch_ms,
                            "requestedEndEpochMs": receipt.end_epoch_ms,
                            "replay": receipt.replay,
                            "file": receipt.file,
                        })
                    })
                }),
            ControlRequest::ReleaseCaptureSession { capture_session_id } => coordinator
                .upgrade()
                .ok_or_else(|| "capture_unavailable".to_string())
                .and_then(|coordinator| {
                    coordinator
                        .release_capture_session(&capture_session_id)
                        .map(|status| {
                            serde_json::json!({
                                "type": "releaseCaptureSessionResult",
                                "ok": true,
                                "status": status,
                            })
                        })
                }),
        };
        let response = result.unwrap_or_else(|code| {
            crate::dlog!("[capture-export] conn: request failed: {code}");
            control_error_response(response_type, &code)
        });
        if !write_control_response(&mut stream, &response, started) {
            break;
        }
    }
}

/// Write one complete response line (payload + '\n' + flush). Returns false if the response could
/// not be delivered (serialization failure or peer unreachable); the caller must terminate the
/// connection.
fn write_control_response(
    stream: &mut TcpStream,
    response: &serde_json::Value,
    started: Instant,
) -> bool {
    let payload = match serde_json::to_vec(response) {
        Ok(payload) => payload,
        Err(error) => {
            crate::dlog!("[capture-export] conn: response serialize failed: {error}");
            return false;
        }
    };
    // [fix 2026-10-07 W2] Per-request response lines reduced to a slow-request guard: log one line
    // only above 10s (only real hangs show up). Threshold is 10s rather than 1s - the 1.4.5
    // real-machine walkthrough found status polling responses are routinely 1-2s (queuing delay at a
    // 0.5s polling interval), so a 1s threshold would spam the log.
    let elapsed_ms = started.elapsed().as_millis();
    if elapsed_ms > 10000 {
        crate::dlog!(
            "[capture-export] conn: slow response type={} ok={} bytes={} elapsed_ms={}",
            response
                .get("type")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("?"),
            response
                .get("ok")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false),
            payload.len(),
            elapsed_ms
        );
    }
    let write = stream
        .write_all(&payload)
        .and_then(|()| stream.write_all(b"\n"))
        .and_then(|()| stream.flush());
    if let Err(error) = write {
        crate::dlog!("[capture-export] conn: response write failed: {error}");
        return false;
    }
    true
}

fn response_type_for_request(request: &ControlRequest) -> &'static str {
    match request {
        ControlRequest::Status => "statusResult",
        ControlRequest::FlushRawSnapshot { .. } => "flushRawSnapshotResult",
        ControlRequest::ExportReplay(_) => "exportReplayResult",
        ControlRequest::ReleaseCaptureSession { .. } => "releaseCaptureSessionResult",
    }
}

fn control_error_response(response_type: &'static str, code: &str) -> serde_json::Value {
    let code = if response_type == "statusResult" {
        "capture_unavailable"
    } else {
        sanitize_code(code)
    };
    serde_json::json!({
        "type": response_type,
        "ok": false,
        "code": code,
    })
}

/// Read-side failure classification for read_control_line: Idle is a read timeout (idle heartbeat
/// on a persistent connection; keep waiting for the next request); Failed is a genuine read-side
/// failure, with code preserving the wire error-code contract
/// (control_read_failed / control_message_invalid).
#[derive(Debug, PartialEq, Eq)]
enum ControlReadError {
    Idle,
    Failed(String),
}

/// Reads one request line. Ok(None) means the peer closed the connection cleanly before this
/// request began (the normal exit path for a persistent connection); Ok(Some(line)) is a complete
/// line; Err is idle timeout / truncation / size limit exceeded / IO error.
fn read_control_line(reader: &mut impl Read) -> Result<Option<Vec<u8>>, ControlReadError> {
    let mut line = Vec::new();
    let mut buffer = [0_u8; 1024];
    loop {
        let count = reader.read(&mut buffer).map_err(|error| {
            match error.kind() {
                // Read timeout on a blocking socket (TimedOut on Windows): idle, not a fault.
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut => {
                    ControlReadError::Idle
                }
                _ => {
                    // Wire error-code contract unchanged; only the log is enriched: kind + raw_os_error
                    // are key evidence for pinpointing random RSTs from security software (10054, etc.).
                    crate::dlog!(
                        "[capture-export] control read failed: kind={:?} raw_os_error={:?}",
                        error.kind(),
                        error.raw_os_error()
                    );
                    ControlReadError::Failed("control_read_failed".to_string())
                }
            }
        })?;
        if count == 0 {
            if line.is_empty() {
                return Ok(None);
            }
            return Err(ControlReadError::Failed(
                "control_message_invalid".to_string(),
            ));
        }
        for (index, byte) in buffer[..count].iter().copied().enumerate() {
            if line.len() == CONTROL_MAX_MESSAGE_BYTES {
                return Err(ControlReadError::Failed(
                    "control_message_invalid".to_string(),
                ));
            }
            line.push(byte);
            if byte == b'\n' {
                if index + 1 != count {
                    return Err(ControlReadError::Failed(
                        "control_message_invalid".to_string(),
                    ));
                }
                return Ok(Some(line));
            }
        }
    }
}

fn parse_control_request(line: &[u8], expected_secret: &str) -> Result<ControlRequest, String> {
    if line.len() > CONTROL_MAX_MESSAGE_BYTES || line.last() != Some(&b'\n') {
        return Err("control_message_invalid".to_string());
    }
    let request: ControlRequestWire =
        serde_json::from_slice(line).map_err(|_| "control_message_invalid".to_string())?;
    match request {
        ControlRequestWire::Status { secret } => {
            if secret != expected_secret {
                return Err("control_auth_failed".to_string());
            }
            Ok(ControlRequest::Status)
        }
        ControlRequestWire::FlushRawSnapshot {
            secret,
            capture_session_id,
        } => {
            if secret != expected_secret {
                return Err("control_auth_failed".to_string());
            }
            if !is_strict_identifier(&capture_session_id, 8, 128) {
                return Err("control_message_invalid".to_string());
            }
            Ok(ControlRequest::FlushRawSnapshot { capture_session_id })
        }
        ControlRequestWire::ExportReplay {
            secret,
            request_id,
            run_id,
            capture_session_id,
            start_epoch_ms,
            end_epoch_ms,
        } => {
            if secret != expected_secret {
                return Err("control_auth_failed".to_string());
            }
            if run_id == 0
                || !is_strict_identifier(&request_id, 1, 64)
                || !is_strict_identifier(&capture_session_id, 8, 128)
            {
                return Err("control_message_invalid".to_string());
            }
            if end_epoch_ms <= start_epoch_ms {
                return Err("control_window_invalid".to_string());
            }
            Ok(ControlRequest::ExportReplay(ExportReplayRequest {
                request_id,
                run_id,
                capture_session_id,
                start_epoch_ms,
                end_epoch_ms,
            }))
        }
        ControlRequestWire::ReleaseCaptureSession {
            secret,
            capture_session_id,
        } => {
            if secret != expected_secret {
                return Err("control_auth_failed".to_string());
            }
            if !is_strict_identifier(&capture_session_id, 8, 128) {
                return Err("control_message_invalid".to_string());
            }
            Ok(ControlRequest::ReleaseCaptureSession { capture_session_id })
        }
    }
}

fn is_strict_identifier(value: &str, minimum: usize, maximum: usize) -> bool {
    value.len() >= minimum
        && value.len() <= maximum
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn managed_export_paths(
    data_root: &Path,
    run_id: u64,
    request_id: &str,
) -> Result<ManagedExportPaths, String> {
    if !data_root.is_absolute() || run_id == 0 || !is_strict_identifier(request_id, 1, 64) {
        return Err("managed_path_invalid".to_string());
    }
    fs::create_dir_all(data_root)
        .map_err(|error| format!("managed data root creation failed: {error}"))?;
    let canonical_data_root = data_root
        .canonicalize()
        .map_err(|error| format!("managed data root resolution failed: {error}"))?;
    let runs_root = data_root.join("runs");
    let run_root = runs_root.join(run_id.to_string());
    fs::create_dir_all(&run_root)
        .map_err(|error| format!("managed run directory creation failed: {error}"))?;
    let canonical_runs = runs_root
        .canonicalize()
        .map_err(|error| format!("managed runs root resolution failed: {error}"))?;
    if !canonical_runs.starts_with(&canonical_data_root) {
        return Err("managed_path_invalid".to_string());
    }
    let canonical_run = run_root
        .canonicalize()
        .map_err(|error| format!("managed run root resolution failed: {error}"))?;
    if !canonical_run.starts_with(&canonical_runs)
        || !canonical_run.starts_with(&canonical_data_root)
    {
        return Err("managed_path_invalid".to_string());
    }
    let stem = format!("video-{request_id}");
    Ok(ManagedExportPaths {
        mp4: canonical_run.join(format!("{stem}.mp4")),
        receipt: canonical_run.join(format!("{stem}.receipt.json")),
    })
}

fn sanitize_code(code: &str) -> &'static str {
    match code {
        "capture_unavailable" => "capture_unavailable",
        "control_read_failed" => "capture_unavailable",
        "capture_session_mismatch" => "capture_session_mismatch",
        "control_auth_failed" => "control_auth_failed",
        "control_message_invalid" => "control_message_invalid",
        "control_window_invalid" => "control_window_invalid",
        "capture_window_invalid" => "capture_window_invalid",
        "capture_coverage_gap" => "capture_coverage_gap",
        "capture_video_invalid" => "capture_video_invalid",
        "capture_export_busy" => "capture_export_busy",
        "capture_export_cancelled" => "capture_export_cancelled",
        "capture_export_timed_out" => "capture_export_timed_out",
        "raw_snapshot_busy" => "raw_snapshot_busy",
        "raw_snapshot_timed_out" => "raw_snapshot_timed_out",
        "raw_snapshot_failed" => "raw_snapshot_failed",
        "raw_snapshot_unavailable" => "raw_snapshot_unavailable",
        "managed_path_invalid" => "managed_path_invalid",
        _ => "capture_export_failed",
    }
}

fn create_ephemeral_secret() -> String {
    let mut bytes = [0_u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(windows)]
fn find_kovaak_window() -> Result<(bool, Option<usize>), &'static str> {
    use std::collections::HashSet;
    use std::mem::{size_of, zeroed};
    use winapi::shared::minwindef::{BOOL, DWORD, LPARAM, MAX_PATH};
    use winapi::shared::windef::HWND;
    use winapi::um::handleapi::{CloseHandle, INVALID_HANDLE_VALUE};
    use winapi::um::tlhelp32::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use winapi::um::winuser::{
        EnumWindows, GetWindow, GetWindowThreadProcessId, IsWindowVisible, GW_OWNER,
    };

    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return Err("kovaak_process_probe_failed");
        }
        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut pids = HashSet::new();
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|value| *value == 0)
                    .unwrap_or(MAX_PATH);
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case("FPSAimTrainer-Win64-Shipping.exe")
                    || name.eq_ignore_ascii_case("FPSAimTrainer.exe")
                {
                    pids.insert(entry.th32ProcessID);
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
        if pids.is_empty() {
            return Ok((false, None));
        }
        struct WindowSearch {
            pids: HashSet<DWORD>,
            hwnd: Option<usize>,
        }
        unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let search = &mut *(lparam as *mut WindowSearch);
            if IsWindowVisible(hwnd) == 0 || !GetWindow(hwnd, GW_OWNER).is_null() {
                return 1;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if search.pids.contains(&pid) {
                search.hwnd = Some(hwnd as usize);
                return 0;
            }
            1
        }
        let mut search = WindowSearch { pids, hwnd: None };
        EnumWindows(Some(visit), &mut search as *mut WindowSearch as LPARAM);
        Ok((true, search.hwnd))
    }
}

#[cfg(windows)]
fn is_current_kovaak_window(hwnd: usize) -> bool {
    matches!(find_kovaak_window(), Ok((true, Some(current))) if current == hwnd)
}

#[cfg(not(windows))]
fn find_kovaak_window() -> Result<(bool, Option<usize>), &'static str> {
    Ok((false, None))
}

#[cfg(not(windows))]
fn is_current_kovaak_window(_hwnd: usize) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::{
        bounded_diagnostic_text, capture_clock_now_pts_100ns, capture_enabled_file_path,
        control_error_response, join_control_connections, load_capture_enabled_file,
        managed_export_paths, monitor_start_failure_status, parse_control_request,
        raw_health_restart_event, raw_health_restart_event_allowed, raw_snapshot_flush_allowed,
        read_control_line, replay_failure_code, resize_rebuild_block_reason,
        resized_video_degraded_status, response_type_for_request, sha256_hex,
        track_control_connection_thread, video_capture_failure_log_allowed,
        write_capture_enabled_file, CaptureCoordinatorState, CaptureCoordinatorStatus,
        CapturePhase, CaptureSourceState, CaptureSourceStatus, ControlRequest, ExportReplayRequest,
        FileFingerprint, ReceiptRecord, ResizeRebuildOutcome, StreamingSha256,
        CONTROL_MAX_MESSAGE_BYTES, RESIZE_REBUILD_MIN_INTERVAL, RESIZE_REBUILD_QUIET_DURATION,
    };
    use crate::window_capture::{
        CaptureClockMetadata, GeometryEvent, HardwareEncoderFailure, ReplayExportFailureKind,
        ReplayExportReceipt, WindowCaptureState, DEFAULT_FRAME_QUEUE_CAPACITY,
    };
    use std::fs;
    use std::io::{Cursor, Read, Write};
    use std::net::TcpStream;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    #[test]
    fn video_capture_failure_log_rate_limits_to_first_and_every_30s() {
        // The first one always fires; subsequent failures within 30s are swallowed; one more passes
        // after 30s.
        let now = Instant::now();
        assert!(video_capture_failure_log_allowed(None, now));
        assert!(!video_capture_failure_log_allowed(
            Some(now),
            now + std::time::Duration::from_secs(29)
        ));
        assert!(video_capture_failure_log_allowed(
            Some(now),
            now + std::time::Duration::from_secs(30)
        ));
        // A record from long ago also passes (Instant subtraction saturates, no panic).
        assert!(video_capture_failure_log_allowed(
            Some(now),
            now + std::time::Duration::from_secs(3_600)
        ));
    }

    #[test]
    fn raw_health_restart_event_rate_limits_to_first_and_every_30s() {
        // Same parameters as the failure dlog rate limit: a 6s-paced restart storm emits at most
        // one event per 30s.
        let now = Instant::now();
        assert!(raw_health_restart_event_allowed(None, now));
        assert!(!raw_health_restart_event_allowed(
            Some(now),
            now + std::time::Duration::from_secs(29)
        ));
        assert!(raw_health_restart_event_allowed(
            Some(now),
            now + std::time::Duration::from_secs(30)
        ));
        assert!(raw_health_restart_event_allowed(
            Some(now),
            now + std::time::Duration::from_secs(3_600)
        ));
    }

    #[test]
    fn raw_health_restart_event_carries_bare_reason_and_current_states() {
        // reason must be a bare code (control-plane contract ^[a-z][a-z0-9_]{0,63}$);
        // phase/sub-states are taken verbatim from the coordinator state at the moment of the
        // restart decision.
        let status = CaptureCoordinatorStatus {
            enabled: true,
            phase: CapturePhase::Capturing,
            capture_session_id: Some("session-1".to_string()),
            kovaak_process_present: true,
            window_handle: Some(0x1234),
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
        };
        let event = raw_health_restart_event(&status);
        assert_eq!(event.reason.as_deref(), Some("raw_health_restart"));
        assert!(event.timestamp_utc_ms > 0);
        assert_eq!(event.phase, CapturePhase::Capturing);
        assert!(event.kovaak_process_present);
        assert_eq!(event.raw_state, CaptureSourceState::Capturing);
        assert_eq!(event.video_state, CaptureSourceState::Capturing);
        // The session key must not leak via events (diagnostics bundle privacy boundary matches status).
        assert!(!serde_json::to_string(&event)
            .expect("event serializes")
            .contains("session-1"));
    }

    #[test]
    fn sha256_matches_known_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(&[0x61_u8; 1_000_000]),
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
        );
    }

    #[test]
    fn streaming_sha256_matches_one_shot() {
        let data: Vec<u8> = (0..=255_u8).cycle().take(100_003).collect();
        let mut streaming = StreamingSha256::new();
        for chunk in data.chunks(997) {
            streaming.update(chunk).expect("streaming update succeeds");
        }
        assert_eq!(
            streaming.finish().expect("streaming finish"),
            sha256_hex(&data)
        );
    }

    #[test]
    fn coordinator_defaults_disabled_and_waits_only_after_explicit_enable() {
        let disabled = CaptureCoordinatorStatus::disabled();
        assert_eq!(disabled.phase, CapturePhase::Disabled);
        assert!(!disabled.enabled);

        let waiting = disabled.after_enable(false, None);
        assert_eq!(waiting.phase, CapturePhase::WaitingForKovaak);
        assert!(waiting.enabled);
    }

    #[test]
    fn diagnostic_text_keeps_paths_and_is_bounded() {
        let value = r#"WGC startup failed at C:\Program Files\KovaaK\capture.dll"#;
        assert!(bounded_diagnostic_text(value).contains(r"C:\Program Files\KovaaK"));
        let long = "x".repeat(40 * 1024);
        assert!(bounded_diagnostic_text(&long).len() <= 32 * 1024 + 3);
        // 3-byte CJK characters put byte 32K mid-character; must back off to a boundary instead of
        // panicking.
        let long_cjk = "\u{889c}".repeat(20 * 1024) + "x";
        let bounded_cjk = bounded_diagnostic_text(&long_cjk);
        assert!(bounded_cjk.len() <= 32 * 1024 + 3);
        assert!(bounded_cjk.ends_with("..."));
    }

    #[test]
    fn monitor_start_failure_rolls_back_enabled_state_for_an_explicit_retry() {
        let failed = monitor_start_failure_status();
        assert!(!failed.enabled);
        assert_eq!(failed.phase, CapturePhase::Error);
        assert_eq!(
            failed.reason.as_deref(),
            Some("capture_monitor_unavailable")
        );
        assert_eq!(failed.raw.state, CaptureSourceState::Unavailable);

        let retry = failed.after_enable(false, None);
        assert!(retry.enabled);
        assert_eq!(retry.phase, CapturePhase::WaitingForKovaak);
    }

    #[test]
    fn resized_video_only_degrades_the_video_substate_for_explicit_codes() {
        let capturing = CaptureCoordinatorStatus {
            enabled: true,
            phase: CapturePhase::Capturing,
            capture_session_id: Some("session-1".to_string()),
            kovaak_process_present: true,
            window_handle: Some(1),
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
        };

        // F6: finalizing size drift only degrades video; phase/raw stay Capturing (no restart flow
        // triggered), and the next run's release → start chain recovers naturally.
        let degraded = resized_video_degraded_status(&capturing, true).unwrap();
        assert_eq!(degraded.phase, CapturePhase::Capturing);
        assert_eq!(degraded.raw.state, CaptureSourceState::Capturing);
        assert_eq!(degraded.capture_session_id, capturing.capture_session_id);
        assert_eq!(degraded.video.state, CaptureSourceState::Degraded);
        assert!(degraded
            .video
            .reason
            .as_deref()
            .is_some_and(|reason| reason.starts_with("capture_resized_unsupported")));

        // No replacement is produced when there is no finalization event.
        assert!(resized_video_degraded_status(&capturing, false).is_none());
        // Idempotent: already degraded means no repeated replacement, so tick does not flood the
        // event stream.
        assert!(resized_video_degraded_status(&degraded, true).is_none());
        // Non-Capturing phases (e.g. Finalizing after process exit) are not handled by this path.
        let waiting = CaptureCoordinatorStatus::after_release(true);
        assert!(resized_video_degraded_status(&waiting, true).is_none());
    }

    #[test]
    fn process_exit_finalization_release_allows_a_new_capture_session() {
        let capturing = CaptureCoordinatorStatus {
            enabled: true,
            phase: CapturePhase::Capturing,
            capture_session_id: Some("session-1".to_string()),
            kovaak_process_present: true,
            window_handle: Some(1),
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
        };

        let finalizing = capturing.after_process_exit();
        assert_eq!(finalizing.phase, CapturePhase::Finalizing);
        assert_eq!(finalizing.capture_session_id.as_deref(), Some("session-1"));

        let waiting = CaptureCoordinatorStatus::after_release(false);
        assert_eq!(waiting.phase, CapturePhase::WaitingForKovaak);
        assert!(waiting.capture_session_id.is_none());
        assert_eq!(waiting.raw.state, CaptureSourceState::Waiting);
        assert_eq!(waiting.video.state, CaptureSourceState::Waiting);
    }

    #[test]
    fn control_request_rejects_bad_secret_shape_and_oversized_messages() {
        assert!(parse_control_request(b"not-json\n", "expected").is_err());
        assert!(parse_control_request(
            br#"{"type":"exportReplay","secret":"wrong","requestId":"a","runId":1,"captureSessionId":"session-1","startEpochMs":1,"endEpochMs":2}
"#,
            "expected",
        )
        .is_err());
        assert!(parse_control_request(&vec![b'x'; 16 * 1024 + 1], "expected").is_err());
    }

    #[test]
    fn control_protocol_supports_status_export_and_release_with_strict_shapes() {
        assert!(matches!(
            parse_control_request(
                br#"{"type":"status","secret":"expected"}
"#,
                "expected"
            ),
            Ok(ControlRequest::Status)
        ));
        let request = parse_control_request(
            br#"{"type":"exportReplay","secret":"expected","requestId":"request-1","runId":7,"captureSessionId":"session-1","startEpochMs":1000,"endEpochMs":2000}
"#,
            "expected",
        )
        .expect("valid request");
        let ControlRequest::ExportReplay(request) = request else {
            panic!("expected export request");
        };
        assert_eq!(request.run_id, 7);
        assert_eq!(request.request_id, "request-1");
        assert!(matches!(
            parse_control_request(
                br#"{"type":"releaseCaptureSession","secret":"expected","captureSessionId":"session-1"}
"#,
                "expected",
            ),
            Ok(ControlRequest::ReleaseCaptureSession { .. })
        ));
        assert!(parse_control_request(
            br#"{"type":"exportReplay","secret":"expected","requestId":"request-1","runId":7,"captureSessionId":"session-1","startEpochMs":1000,"endEpochMs":2000,"path":"C:\\escape.mp4"}
"#,
            "expected",
        )
        .is_err());
        assert!(parse_control_request(
            br#"{"type":"status","secret":"expected","secret":"expected"}
"#,
            "expected",
        )
        .is_err());
    }

    #[test]
    fn control_protocol_accepts_only_session_bound_raw_snapshot_flushes() {
        let request = parse_control_request(
            br#"{"type":"flushRawSnapshot","secret":"expected","captureSessionId":"session-1"}
"#,
            "expected",
        )
        .expect("valid session-bound Raw snapshot flush");
        assert!(matches!(
            request,
            ControlRequest::FlushRawSnapshot { ref capture_session_id }
                if capture_session_id == "session-1"
        ));
        assert_eq!(
            response_type_for_request(&request),
            "flushRawSnapshotResult"
        );

        assert!(parse_control_request(
            br#"{"type":"flushRawSnapshot","secret":"expected","captureSessionId":"session-1","path":"C:\\escape.bin"}
"#,
            "expected",
        )
        .is_err());
        assert!(parse_control_request(
            br#"{"type":"flushRawSnapshot","secret":"expected","captureSessionId":"session-1","unknown":true}
"#,
            "expected",
        )
        .is_err());
        assert!(parse_control_request(
            br#"{"type":"flushRawSnapshot","secret":"expected"}
"#,
            "expected",
        )
        .is_err());
    }

    #[test]
    fn control_errors_keep_the_request_response_type_and_hide_internal_details() {
        let status = ControlRequest::Status;
        let release = ControlRequest::ReleaseCaptureSession {
            capture_session_id: "session-1".to_string(),
        };
        assert_eq!(response_type_for_request(&status), "statusResult");
        assert_eq!(
            response_type_for_request(&release),
            "releaseCaptureSessionResult"
        );

        let response = control_error_response(
            response_type_for_request(&release),
            "C:\\private\\capture path leaked",
        );
        assert_eq!(response["type"], "releaseCaptureSessionResult");
        assert_eq!(response["ok"], false);
        assert_eq!(response["code"], "capture_export_failed");
        assert!(!response.to_string().contains("private"));

        let status_response = control_error_response(
            response_type_for_request(&status),
            "C:\\private\\capture status unavailable",
        );
        assert_eq!(status_response["type"], "statusResult");
        assert_eq!(status_response["ok"], false);
        assert_eq!(status_response["code"], "capture_unavailable");
        assert!(!status_response.to_string().contains("private"));

        let read_failure = control_error_response("controlError", "control_read_failed");
        assert_eq!(read_failure["type"], "controlError");
        assert_eq!(read_failure["code"], "capture_unavailable");

        let malformed = control_error_response("controlError", "control_message_invalid");
        assert_eq!(malformed["type"], "controlError");
        assert_eq!(malformed["code"], "control_message_invalid");

        for raw_code in [
            "raw_snapshot_busy",
            "raw_snapshot_timed_out",
            "raw_snapshot_failed",
            "raw_snapshot_unavailable",
        ] {
            let response = control_error_response("flushRawSnapshotResult", raw_code);
            assert_eq!(response["type"], "flushRawSnapshotResult");
            assert_eq!(response["code"], raw_code);
        }
    }

    #[test]
    fn replay_failures_preserve_terminal_coverage_and_window_codes() {
        assert_eq!(
            replay_failure_code(ReplayExportFailureKind::CoverageGap),
            "capture_coverage_gap"
        );
        assert_eq!(
            replay_failure_code(ReplayExportFailureKind::MissingKeyframeCoverage),
            "capture_coverage_gap"
        );
        assert_eq!(
            replay_failure_code(ReplayExportFailureKind::WindowTooLong),
            "capture_window_invalid"
        );
        assert_eq!(
            replay_failure_code(ReplayExportFailureKind::UnsupportedCodecProfile),
            "capture_video_invalid"
        );
        assert_eq!(
            replay_failure_code(ReplayExportFailureKind::FinalizationFailure),
            "capture_export_failed"
        );
    }

    #[test]
    fn control_reader_bounds_before_allocating_and_requires_newline() {
        // Clean EOF (not a single byte read) = normal exit path of a persistent connection, no
        // longer an error.
        assert_eq!(
            read_control_line(&mut Cursor::new(Vec::new())).unwrap(),
            None
        );
        // An incomplete message without a newline is still an error (a connection killed midway
        // must not count as clean EOF).
        assert!(read_control_line(&mut Cursor::new(b"{}".to_vec())).is_err());
        assert!(
            read_control_line(&mut Cursor::new(vec![b'x'; CONTROL_MAX_MESSAGE_BYTES + 1])).is_err()
        );
        assert_eq!(
            read_control_line(&mut Cursor::new(b"{}\n".to_vec())).unwrap(),
            Some(b"{}\n".to_vec())
        );
        assert!(read_control_line(&mut Cursor::new(br#"{"type":"status"}"#.to_vec())).is_err());
    }

    #[test]
    fn control_reader_maps_read_timeouts_to_idle_not_fatal() {
        use super::ControlReadError;
        // A read timeout on a blocking socket (WouldBlock/TimedOut) is an idle heartbeat on a
        // persistent connection and must be classified as Idle, not a fatal read error; once the
        // timeout clears, the same reader stays readable.
        struct WouldBlockOnce {
            payload: Vec<u8>,
            blocked: bool,
        }
        impl Read for WouldBlockOnce {
            fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
                if self.blocked {
                    self.blocked = false;
                    return Err(std::io::Error::from(std::io::ErrorKind::WouldBlock));
                }
                let count = buffer.len().min(self.payload.len());
                buffer[..count].copy_from_slice(&self.payload[..count]);
                self.payload.drain(..count);
                Ok(count)
            }
        }
        let mut reader = WouldBlockOnce {
            payload: b"{}\n".to_vec(),
            blocked: true,
        };
        assert_eq!(read_control_line(&mut reader), Err(ControlReadError::Idle));
        assert_eq!(
            read_control_line(&mut reader).unwrap(),
            Some(b"{}\n".to_vec())
        );
    }

    #[test]
    fn managed_export_paths_are_contained_and_reject_traversal() {
        let root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-paths-{}",
            std::process::id()
        ));
        let paths = managed_export_paths(&root, 42, "request-1").expect("managed path");
        let canonical_run = root
            .join("runs")
            .join("42")
            .canonicalize()
            .expect("canonical run");
        assert!(paths.mp4.starts_with(&canonical_run));
        assert!(paths.receipt.starts_with(&canonical_run));
        assert!(managed_export_paths(&root, 42, "../escape").is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn matching_receipt_is_idempotent_but_conflicting_digest_fails_closed() {
        let root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-receipt-{}",
            std::process::id()
        ));
        let paths = managed_export_paths(&root, 42, "request-1").expect("managed path");
        fs::create_dir_all(paths.mp4.parent().expect("parent")).expect("run directory");
        fs::write(&paths.mp4, b"mp4").expect("fixture mp4");
        let receipt = ReceiptRecord::fixture(ExportReplayRequest {
            request_id: "request-1".to_string(),
            run_id: 42,
            capture_session_id: "session-1".to_string(),
            start_epoch_ms: 1_000,
            end_epoch_ms: 2_000,
        });
        receipt.write_atomic(&paths.receipt).expect("receipt");
        assert!(ReceiptRecord::read_matching(&paths, &receipt).expect("matching receipt"));

        fs::write(&paths.mp4, b"changed").expect("tamper fixture mp4");
        assert!(ReceiptRecord::read_matching(&paths, &receipt).is_err());
        fs::write(&paths.mp4, b"mp4").expect("restore fixture mp4");
        fs::remove_file(&paths.mp4).expect("remove fixture mp4");
        assert!(!ReceiptRecord::read_matching(&paths, &receipt).expect("missing is not complete"));
        fs::write(&paths.mp4, b"mp4").expect("restore missing fixture mp4");

        let conflicting = ReceiptRecord::fixture(ExportReplayRequest {
            request_id: "request-1".to_string(),
            run_id: 42,
            capture_session_id: "session-1".to_string(),
            start_epoch_ms: 1_001,
            end_epoch_ms: 2_000,
        });
        assert!(ReceiptRecord::read_matching(&paths, &conflicting).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn receipt_record_serializes_geometry_events_inside_replay() {
        // Root cause A: geometryEvents must land inside the replay object (the Python consumer's
        // replay allowlist already covers that location), not become a new top-level key needing a
        // new allowlist.
        let mut record = ReceiptRecord::fixture(ExportReplayRequest {
            request_id: "request-geometry".to_string(),
            run_id: 7,
            capture_session_id: "session-1".to_string(),
            start_epoch_ms: 1_000,
            end_epoch_ms: 2_000,
        });
        record.replay.geometry_events = vec![GeometryEvent {
            canonical_ms: 1_791_280_000_000,
            src_width: 1280,
            src_height: 800,
            dst_x: 0,
            dst_y: 0,
            dst_width: 2560,
            dst_height: 1600,
            scale: 2.0,
        }];
        let value: serde_json::Value = serde_json::to_value(&record).expect("serialize");
        let geometry = &value["replay"]["geometryEvents"];
        assert!(
            geometry.is_array(),
            "geometryEvents must live inside replay"
        );
        assert_eq!(
            geometry[0]["canonicalMs"].as_f64(),
            Some(1_791_280_000_000.0)
        );
        assert_eq!(geometry[0]["srcWidth"], 1280);
        assert_eq!(geometry[0]["dstX"], 0);
        assert_eq!(geometry[0]["dstHeight"], 1600);
        assert_eq!(geometry[0]["scale"].as_f64(), Some(2.0));
    }

    #[test]
    fn legacy_receipt_without_geometry_events_reads_back_as_empty() {
        // Historical persisted receipts (without the geometryEvents key) must remain readable:
        // serde(default) falls back to an empty array, and the consumer treats it as no transform.
        let record = ReceiptRecord::fixture(ExportReplayRequest {
            request_id: "request-legacy".to_string(),
            run_id: 8,
            capture_session_id: "session-1".to_string(),
            start_epoch_ms: 1_000,
            end_epoch_ms: 2_000,
        });
        let mut legacy = serde_json::to_value(&record).expect("serialize");
        legacy["replay"]
            .as_object_mut()
            .expect("replay object")
            .remove("geometryEvents");
        let read_back: ReceiptRecord =
            serde_json::from_value(legacy).expect("legacy receipt must deserialize");
        assert!(read_back.replay.geometry_events.is_empty());
    }

    #[test]
    fn from_export_forwards_geometry_events_from_the_export_receipt() {
        // Forwarding from the export return value → StoredReplayReceipt must carry the follow
        // events, otherwise the persisted receipt silently drops the field and the whole Python
        // letterbox consumer chain breaks.
        let request = ExportReplayRequest {
            request_id: "request-forward".to_string(),
            run_id: 9,
            capture_session_id: "session-1".to_string(),
            start_epoch_ms: 1_000,
            end_epoch_ms: 2_000,
        };
        let export_receipt = ReplayExportReceipt {
            requested_start_100ns: 250,
            requested_end_100ns: 450,
            decode_start_100ns: 200,
            visible_duration_100ns: 200,
            decode_preroll_100ns: 50,
            packet_count: 2,
            encoded_bytes: 17,
            reencoded_frames: 0,
            tolerated_coverage_gaps: 0,
            capture_clock: CaptureClockMetadata {
                utc_epoch_ms: 1_700_000_000_000,
                qpc_ns: 5_000_000_000,
                clock_source: "utc_epoch_ms+qpc+wgc_system_relative_time",
                timebase_version: "time_alignment.v2",
            },
            geometry_events: vec![GeometryEvent {
                canonical_ms: 1_791_280_000_000,
                src_width: 1280,
                src_height: 800,
                dst_x: 0,
                dst_y: 0,
                dst_width: 2560,
                dst_height: 1600,
                scale: 2.0,
            }],
        };
        let mp4 = std::env::temp_dir().join(format!(
            "aiming-cookie-receipt-forward-{}.mp4",
            std::process::id()
        ));
        fs::write(&mp4, b"mp4").expect("fixture mp4");
        let record = ReceiptRecord::from_export(&request, export_receipt, &mp4).expect("record");
        assert_eq!(record.replay.geometry_events.len(), 1);
        assert_eq!(
            record.replay.geometry_events[0].canonical_ms,
            1_791_280_000_000
        );
        assert_eq!((record.replay.geometry_events[0].src_width), 1280);
        let _ = fs::remove_file(mp4);
    }

    #[test]
    fn file_fingerprint_streams_large_files_without_changing_the_digest() {
        let path = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-fingerprint-{}",
            std::process::id()
        ));
        let bytes = vec![0x5a; 256 * 1024 + 17];
        fs::write(&path, &bytes).expect("write fixture");
        assert_eq!(
            FileFingerprint::from_file(&path).expect("stream fingerprint"),
            FileFingerprint::from_bytes(&bytes),
        );
        let _ = fs::remove_file(path);
    }

    #[test]
    fn control_shutdown_waits_for_inflight_connections_but_never_blocks_forever() {
        let joins = std::sync::Mutex::new(Vec::new());
        // track cleans up finished handles on every record, so the finished thread must
        // deterministically live past two track calls for the len assertion not to depend on thread
        // scheduling timing.
        let (release, released) = std::sync::mpsc::channel::<()>();
        let finished = std::thread::spawn(move || {
            let _ = released.recv();
        });
        track_control_connection_thread(&joins, finished);
        let stalled = std::thread::spawn(|| std::thread::sleep(std::time::Duration::from_secs(5)));
        track_control_connection_thread(&joins, stalled);
        assert_eq!(joins.lock().expect("tracked joins").len(), 2);

        let _ = release.send(());
        let started = std::time::Instant::now();
        join_control_connections(&joins, started + std::time::Duration::from_millis(200));
        // The stalled connection is abandoned after timeout; the wait is hard-capped by the deadline.
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        assert!(joins.lock().expect("drained joins").is_empty());
    }

    #[test]
    fn control_connection_tracking_drops_finished_handles_to_stay_bounded() {
        let joins = std::sync::Mutex::new(Vec::new());
        let short = std::thread::spawn(|| {});
        track_control_connection_thread(&joins, short);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while !joins
            .lock()
            .expect("tracked joins")
            .first()
            .expect("tracked handle")
            .is_finished()
        {
            assert!(
                std::time::Instant::now() < deadline,
                "tracked connection never finished"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        let stalled = std::thread::spawn(|| std::thread::sleep(std::time::Duration::from_secs(5)));
        track_control_connection_thread(&joins, stalled);
        // Finished handles are cleaned up on the next record, leaving only live connections.
        assert_eq!(joins.lock().expect("live joins").len(), 1);
    }

    #[test]
    fn raw_only_degradation_and_finalizing_release_preserve_session_boundaries() {
        let degraded = CaptureCoordinatorStatus::raw_only_degraded("session-1".to_string());
        assert_eq!(degraded.phase, CapturePhase::Degraded);
        assert_eq!(degraded.capture_session_id.as_deref(), Some("session-1"));
        assert_eq!(degraded.raw.state, CaptureSourceState::Capturing);
        assert_eq!(degraded.video.state, CaptureSourceState::Waiting);

        let finalizing = degraded.after_process_exit();
        assert_eq!(finalizing.phase, CapturePhase::Finalizing);
        assert_eq!(finalizing.capture_session_id.as_deref(), Some("session-1"));
        assert_eq!(finalizing.raw.state, CaptureSourceState::Finalizing);

        let released = CaptureCoordinatorStatus::after_release(false);
        assert_eq!(released.phase, CapturePhase::WaitingForKovaak);
        assert!(released.capture_session_id.is_none());
    }

    #[test]
    fn snapshot_flush_is_allowed_through_finalizing_but_not_after_release() {
        // Final run: the coverage receipt must still be retrievable when either phase or raw enters
        // finalizing.
        assert!(raw_snapshot_flush_allowed(
            CapturePhase::Finalizing,
            CaptureSourceState::Capturing,
        ));
        assert!(raw_snapshot_flush_allowed(
            CapturePhase::Finalizing,
            CaptureSourceState::Finalizing,
        ));
        assert!(raw_snapshot_flush_allowed(
            CapturePhase::Capturing,
            CaptureSourceState::Capturing,
        ));
        assert!(raw_snapshot_flush_allowed(
            CapturePhase::Degraded,
            CaptureSourceState::Capturing,
        ));
        // After release (waiting_for_kovaak / raw waiting) there is no session buffer left to retrieve.
        assert!(!raw_snapshot_flush_allowed(
            CapturePhase::WaitingForKovaak,
            CaptureSourceState::Waiting,
        ));
        assert!(!raw_snapshot_flush_allowed(
            CapturePhase::Finalizing,
            CaptureSourceState::Waiting,
        ));
        assert!(!raw_snapshot_flush_allowed(
            CapturePhase::Disabled,
            CaptureSourceState::Disabled,
        ));
    }

    #[test]
    fn capture_enabled_state_roundtrips_and_leaves_no_temp_artifacts() {
        let root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-capture-enabled-{}",
            std::process::id()
        ));
        // Default off: with no persisted file on first launch, stay disabled.
        assert_eq!(load_capture_enabled_file(&root), Ok(None));
        write_capture_enabled_file(&root, true).expect("persist enabled");
        assert_eq!(load_capture_enabled_file(&root), Ok(Some(true)));
        // An explicit user disable is also a state that must be remembered.
        write_capture_enabled_file(&root, false).expect("persist disabled");
        assert_eq!(load_capture_enabled_file(&root), Ok(Some(false)));
        // Atomic write leaves no temp file behind: the directory holds only capture-enabled.json.
        let entries: Vec<String> = fs::read_dir(&root)
            .expect("read root")
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            entries,
            vec![capture_enabled_file_path(&root)
                .file_name()
                .expect("name")
                .to_string_lossy()
                .into_owned()]
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn corrupted_capture_enabled_state_falls_back_to_disabled() {
        let root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-capture-corrupt-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).expect("mkdir");
        let path = capture_enabled_file_path(&root);
        for payload in [
            &b"{not json"[..],
            b"",
            // Valid JSON that lacks the enabled field is likewise unparseable.
            b"{}",
            // An enabled of the wrong type is also treated as corrupt, not a panic or misread as on.
            br#"{"enabled":"yes"}"#,
        ] {
            fs::write(&path, payload).expect("write corrupt fixture");
            assert!(
                load_capture_enabled_file(&root).is_err(),
                "corrupt payload must be rejected: {payload:?}"
            );
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn coordinator_reason_codes_stay_machine_readable() {
        // Regression lock for the 0929 contract-violation fix: the Python control-plane validator
        // requires reason to be a pure snake_case error code (^[a-z][a-z0-9_]{0,63}$). A reason
        // concatenated with message text once made the backend flag schema_invalid, cascading into
        // dead sessions never being released and the video trajectory of every later run being
        // lost (field report). These two codes must never again appear in format!-concatenated form.
        let source = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/src/capture_coordinator.rs"
        ))
        .expect("read own source");
        assert!(
            !source.contains("format!(\"raw_input_unavailable"),
            "raw_input_unavailable reason must stay a bare code (no message suffix)"
        );
        assert!(
            !source.contains("format!(\"video_capture_unavailable"),
            "video_capture_unavailable reason must stay a bare code (no message suffix)"
        );
        assert!(source.contains("\"raw_input_unavailable\".to_string()"));
        assert!(source.contains("\"video_capture_unavailable\".to_string()"));
    }

    // ---- Tests for resize rebuild (decided 0930) and the persistent control connection ----

    fn test_coordinator(label: &str) -> Arc<CaptureCoordinatorState> {
        let data_root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&data_root);
        let raw = crate::raw_input::RawInputState::new(data_root.join("raw-input.bin"));
        let window_capture =
            WindowCaptureState::new(DEFAULT_FRAME_QUEUE_CAPACITY).expect("window capture state");
        // [rb P1-7] Construction no longer returns Err (cleanup of residual setup main-thread panic
        // entry).
        CaptureCoordinatorState::new(
            data_root,
            Arc::new(raw),
            Arc::new(Mutex::new(window_capture)),
        )
    }

    #[test]
    fn coordinator_construction_survives_data_root_creation_failure() {
        // [rb P1-7] Failure to create the data-root directory (disk full / antivirus ransomware
        // protection family; here a same-named file squatting the path is the most controllable
        // repro) must not make construction fail: the old Err, via setup `?`, became the tauri
        // "Failed to setup app" panic (exit 101 crash on startup). Correct path = leave a dlog
        // trace and construct as usual; write-path failures surface explicitly at the point of use.
        let data_root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-root-file-{}",
            std::process::id()
        ));
        let _ = fs::remove_file(&data_root);
        fs::write(&data_root, b"occupied by a file, not a directory").expect("plant file");
        let raw = crate::raw_input::RawInputState::new(data_root.join("raw-input.bin"));
        let window_capture =
            WindowCaptureState::new(DEFAULT_FRAME_QUEUE_CAPACITY).expect("window capture state");
        let coordinator = CaptureCoordinatorState::new(
            data_root.clone(),
            Arc::new(raw),
            Arc::new(Mutex::new(window_capture)),
        );
        // Constructs as usual and stays disabled (no fake enable); the shutdown path still works.
        assert!(!coordinator.status().enabled);
        coordinator.shutdown();
        let _ = fs::remove_file(&data_root);
    }

    #[test]
    fn control_bind_failure_degrades_to_disabled_with_cause_code() {
        // Control-channel server setup failure (antivirus blocking sockets / Winsock corruption
        // family) must not block startup: the coordinator constructs as usual, capture is disabled
        // as a whole with a fixed cause code; an explicit enable is rejected with the same stable
        // code (a silent fake enable where the UI is on but the backend gets no trajectory must be
        // visible).
        let data_root = std::env::temp_dir().join(format!(
            "aiming-cookie-coordinator-bind-failure-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&data_root);
        let raw = crate::raw_input::RawInputState::new(data_root.join("raw-input.bin"));
        let window_capture =
            WindowCaptureState::new(DEFAULT_FRAME_QUEUE_CAPACITY).expect("window capture state");
        let coordinator = CaptureCoordinatorState::new_inner(
            data_root,
            Arc::new(raw),
            Arc::new(Mutex::new(window_capture)),
            |_| Err("simulated loopback bind failure".to_string()),
        );

        // Control plane absent: the connection handle is an explicit Err, never an unusable address.
        assert!(coordinator.control_connection().is_err());
        // Disabled state backfills a fixed cause code (stable bare code, meets the reason contract).
        let status = coordinator.status();
        assert!(!status.enabled);
        assert_eq!(
            status.reason.as_deref(),
            Some("capture_control_bind_failed")
        );
        // An explicit enable must be rejected with the stable code, no fake enable via start_monitor.
        assert_eq!(
            coordinator.set_enabled(true).unwrap_err(),
            "capture_control_bind_failed"
        );
        // The disable path still works; exit cleanup does not panic.
        coordinator.set_enabled(false).expect("disable succeeds");
        coordinator.shutdown();
    }

    fn capturing_status_fixture(session: &str) -> CaptureCoordinatorStatus {
        CaptureCoordinatorStatus {
            enabled: true,
            phase: CapturePhase::Capturing,
            capture_session_id: Some(session.to_string()),
            kovaak_process_present: true,
            window_handle: Some(0x1234),
            reason: None,
            raw: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
            video: CaptureSourceStatus {
                state: CaptureSourceState::Capturing,
                reason: None,
            },
        }
    }

    /// Seed both the F6 terminated flag and "the last packet 31s ago" into the queue probe,
    /// so that every rebuild gate except the rate limit is satisfied.
    fn seed_terminated_and_quiet(coordinator: &CaptureCoordinatorState) {
        let now_pts = capture_clock_now_pts_100ns().expect("capture clock");
        let quiet_pts = now_pts - 31 * 10_000_000;
        coordinator
            .window_capture
            .lock()
            .expect("window capture state")
            .set_resize_rebuild_probe_for_test(
                Some(HardwareEncoderFailure::CaptureResizedUnsupported),
                Some(quiet_pts),
            );
    }

    #[test]
    fn resize_rebuild_gate_blocks_until_every_condition_is_safe() {
        // Pure decision contract: all four gates must hold at once to pass; any single unmet gate
        // blocks with an explicit bare code (dlog only, not in the control-plane reason contract).
        let quiet_boundary =
            i64::try_from(RESIZE_REBUILD_QUIET_DURATION.as_nanos() / 100).expect("fits i64");
        let quiet = quiet_boundary + 1;
        assert_eq!(resize_rebuild_block_reason(false, Some(quiet), None), None);

        assert_eq!(
            resize_rebuild_block_reason(true, Some(quiet), None),
            Some("resize_rebuild_export_in_flight")
        );
        assert_eq!(
            resize_rebuild_block_reason(false, None, None),
            Some("resize_rebuild_buffer_unquiet")
        );
        // 100ns short of 30s: treated as not quiet (age counts as quiet when ≥).
        assert_eq!(
            resize_rebuild_block_reason(false, Some(quiet_boundary - 1), None),
            Some("resize_rebuild_buffer_unquiet")
        );
        // A negative age means a misaligned time base; likewise treated as not quiet.
        assert_eq!(
            resize_rebuild_block_reason(false, Some(-1), None),
            Some("resize_rebuild_buffer_unquiet")
        );
        assert_eq!(
            resize_rebuild_block_reason(
                false,
                Some(quiet),
                Some(RESIZE_REBUILD_MIN_INTERVAL - Duration::from_millis(1)),
            ),
            Some("resize_rebuild_rate_limited")
        );
        // Reaching exactly the ≥10s rate-limit threshold passes.
        assert_eq!(
            resize_rebuild_block_reason(false, Some(quiet), Some(RESIZE_REBUILD_MIN_INTERVAL)),
            None
        );
    }

    #[test]
    fn resize_rebuild_restarts_capture_and_preserves_the_session_identity() {
        let coordinator = test_coordinator("resize-rebuild");
        let current = capturing_status_fixture("session-1");
        seed_terminated_and_quiet(&coordinator);
        assert!(coordinator
            .window_capture
            .lock()
            .expect("window capture state")
            .recording_terminated_by_resize());

        coordinator.report_or_rebuild_resized_video(&current, Some(0x1234), |capture, _hwnd| {
            // Simulate the effect of the real start entry on the queue (start resets the queue, which
            // clears the F6 flag; see window_capture::start and
            // resize_termination_surfaces_explicit_code_until_queue_reset).
            capture.stop();
            capture.set_resize_rebuild_probe_for_test(None, None);
            Ok(capture.status())
        });

        // Rebuild succeeded: phase/raw/session untouched, video back to capturing.
        let status = coordinator.status();
        assert_eq!(status.phase, CapturePhase::Capturing);
        assert_eq!(status.capture_session_id.as_deref(), Some("session-1"));
        assert_eq!(status.raw.state, CaptureSourceState::Capturing);
        assert_eq!(status.video.state, CaptureSourceState::Capturing);
        assert_eq!(status.video.reason, None);
        // The F6 terminated flag is cleared by the rebuild (start's queue reset), not carried across.
        assert!(!coordinator
            .window_capture
            .lock()
            .expect("window capture state")
            .recording_terminated_by_resize());
        // The rate-limit anchor has been recorded per attempt.
        assert!(coordinator.resize_rebuild_rate_limit_elapsed().is_some());
    }

    #[test]
    fn resize_rebuild_defers_while_a_replay_export_is_in_flight() {
        let coordinator = test_coordinator("resize-rebuild-defer");
        {
            let capture = coordinator.window_capture.lock().expect("window capture");
            capture.replay_export_begin();
        }
        let outcome = coordinator.attempt_resize_rebuild(0x1234, |_capture, _hwnd| {
            panic!("restart must not run while a replay export is in flight");
        });
        assert_eq!(
            outcome,
            ResizeRebuildOutcome::Deferred("replay_export_in_flight")
        );
        // Deferral does not consume rate-limit quota: rebuild is possible on the next tick after export.
        assert!(coordinator.resize_rebuild_rate_limit_elapsed().is_none());
    }

    #[test]
    fn resize_rebuild_failure_falls_back_to_the_existing_degraded_path() {
        let coordinator = test_coordinator("resize-rebuild-fail");
        let current = capturing_status_fixture("session-1");
        seed_terminated_and_quiet(&coordinator);

        coordinator.report_or_rebuild_resized_video(&current, Some(0x1234), |_capture, _hwnd| {
            Err("window capture startup timed out".to_string())
        });

        // Reuse the existing video start failure semantics (phase degrades → main path retries
        // start on every tick; session id unchanged; reason keeps the existing bare code, no new
        // codes invented).
        let status = coordinator.status();
        assert_eq!(status.phase, CapturePhase::Degraded);
        assert_eq!(status.capture_session_id.as_deref(), Some("session-1"));
        assert_eq!(status.raw.state, CaptureSourceState::Capturing);
        assert_eq!(status.video.state, CaptureSourceState::Degraded);
        assert_eq!(
            status.video.reason.as_deref(),
            Some("video_capture_unavailable")
        );
        // Failed attempts also consume the rate-limit quota.
        assert!(coordinator.resize_rebuild_rate_limit_elapsed().is_some());
    }

    #[test]
    fn resize_rebuild_rate_limits_successive_attempts_within_ten_seconds() {
        let coordinator = test_coordinator("resize-rebuild-rate");
        let current = capturing_status_fixture("session-1");
        seed_terminated_and_quiet(&coordinator);
        let restarts = std::cell::Cell::new(0);

        coordinator.report_or_rebuild_resized_video(&current, Some(0x1234), |capture, _hwnd| {
            restarts.set(restarts.get() + 1);
            capture.set_resize_rebuild_probe_for_test(None, None);
            Ok(capture.status())
        });
        assert_eq!(restarts.get(), 1);

        // Another resize within 10s (re-seeding the F6 flag and the quiet packet anchor): the
        // rate-limit gate blocks it, so continuous resizes while dragging the window border must
        // not flood rebuilds.
        seed_terminated_and_quiet(&coordinator);
        coordinator.report_or_rebuild_resized_video(
            &coordinator.status(),
            Some(0x1234),
            |capture, _hwnd| {
                restarts.set(restarts.get() + 1);
                Ok(capture.status())
            },
        );
        assert_eq!(restarts.get(), 1, "rate limit must suppress the retry");
        // In a rate-limit-blocked round, video stays visibly degraded (waiting for the next tick to
        // re-evaluate).
        assert_eq!(
            coordinator.status().video.state,
            CaptureSourceState::Degraded
        );
    }

    #[test]
    fn resize_following_reports_video_reason_while_capturing() {
        let coordinator = test_coordinator("resize-follow-reason");
        let current = capturing_status_fixture("session-1");
        coordinator
            .window_capture
            .lock()
            .expect("window capture state")
            .set_resize_following_for_test(true);

        coordinator.report_following_resize(&current);
        let status = coordinator.status();
        assert_eq!(status.phase, CapturePhase::Capturing);
        assert_eq!(status.video.state, CaptureSourceState::Capturing);
        assert_eq!(
            status.video.reason.as_deref(),
            Some("capture_resized_following")
        );

        // Tick is idempotent: once following is already flagged, the event stream is not flooded again.
        let events_before = coordinator.diagnostic_events().len();
        coordinator.report_following_resize(&status);
        assert_eq!(coordinator.diagnostic_events().len(), events_before);
    }

    #[test]
    fn resize_following_clears_reason_when_window_returns_to_session_size() {
        let coordinator = test_coordinator("resize-follow-clear");
        let mut current = capturing_status_fixture("session-1");
        current.video.reason = Some("capture_resized_following".to_string());
        coordinator
            .window_capture
            .lock()
            .expect("window capture state")
            .set_resize_following_for_test(false);

        coordinator.report_following_resize(&current);
        let status = coordinator.status();
        assert_eq!(status.phase, CapturePhase::Capturing);
        assert_eq!(status.video.state, CaptureSourceState::Capturing);
        assert_eq!(status.video.reason, None);
    }

    #[test]
    fn resize_following_defers_to_terminated_resize_status() {
        // Terminal state present: the following report must not touch the video state (the
        // degraded/rebuild path is left completely alone; the two must not overwrite each other).
        let coordinator = test_coordinator("resize-follow-terminated");
        let current = capturing_status_fixture("session-1");
        coordinator.replace_status(current.clone());
        {
            let capture = coordinator.window_capture.lock().expect("window capture");
            capture.set_resize_following_for_test(true);
            capture.set_resize_rebuild_probe_for_test(
                Some(HardwareEncoderFailure::CaptureResizedUnsupported),
                None,
            );
        }
        assert!(coordinator
            .window_capture
            .lock()
            .expect("window capture state")
            .recording_terminated_by_resize());

        coordinator.report_following_resize(&current);
        let status = coordinator.status();
        assert_eq!(status.video.state, CaptureSourceState::Capturing);
        assert_eq!(status.video.reason, None);
    }

    fn read_tcp_line(stream: &mut TcpStream) -> Vec<u8> {
        let mut line = Vec::new();
        let mut buffer = [0_u8; 1024];
        loop {
            let count = stream.read(&mut buffer).expect("read response");
            assert!(count > 0, "peer closed before a full response line");
            for (index, byte) in buffer[..count].iter().copied().enumerate() {
                line.push(byte);
                if byte == b'\n' {
                    assert_eq!(index + 1, count, "unexpected bytes after the newline");
                    return line;
                }
            }
        }
    }

    #[test]
    fn control_connection_serves_multiple_requests_on_one_stream() {
        let coordinator = test_coordinator("control-persistent");
        let connection = coordinator.control_connection().expect("control server");
        let mut stream = TcpStream::connect(connection.address).expect("connect");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("read timeout");
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .expect("write timeout");
        let request = format!(
            "{{\"type\":\"status\",\"secret\":\"{}\"}}\n",
            connection.secret
        );

        // New persistent-connection behavior: two requests sent back to back on the same TcpStream
        // yield two independent responses (the old one-connection-per-request implementation would
        // close after the first response, so the second read would always be EOF).
        for _ in 0..2 {
            stream.write_all(request.as_bytes()).expect("write request");
            let response: serde_json::Value =
                serde_json::from_slice(&read_tcp_line(&mut stream)).expect("response json");
            assert_eq!(response["type"], "statusResult");
            assert_eq!(response["ok"], true);
        }

        // A protocol-level rejection (wrong secret) does not end the persistent connection: it
        // keeps serving the next request.
        stream
            .write_all(b"{\"type\":\"status\",\"secret\":\"wrong\"}\n")
            .expect("write rejected request");
        let rejected: serde_json::Value =
            serde_json::from_slice(&read_tcp_line(&mut stream)).expect("rejected json");
        assert_eq!(rejected["type"], "controlError");
        assert_eq!(rejected["code"], "control_auth_failed");

        stream.write_all(request.as_bytes()).expect("write request");
        let response: serde_json::Value =
            serde_json::from_slice(&read_tcp_line(&mut stream)).expect("response json");
        assert_eq!(response["type"], "statusResult");
        assert_eq!(response["ok"], true);

        drop(stream);
        coordinator.shutdown();
    }

    #[test]
    fn control_connection_cleans_up_after_legacy_single_request_client() {
        let coordinator = test_coordinator("control-legacy");
        let connection = coordinator.control_connection().expect("control server");
        {
            // Legacy client behavior: one connection per request, closed right after reading the
            // response. The server must silently clean up the connection thread after a clean EOF
            // without affecting later connections.
            let mut stream = TcpStream::connect(connection.address).expect("connect");
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .expect("read timeout");
            let request = format!(
                "{{\"type\":\"status\",\"secret\":\"{}\"}}\n",
                connection.secret
            );
            stream.write_all(request.as_bytes()).expect("write request");
            let response: serde_json::Value =
                serde_json::from_slice(&read_tcp_line(&mut stream)).expect("response json");
            assert_eq!(response["type"], "statusResult");
            assert_eq!(response["ok"], true);
        }
        // Closed connections must not hold up exit: shutdown completes as soon as the connection
        // thread exits on EOF.
        let started = Instant::now();
        coordinator.shutdown();
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "shutdown must not be wedged by a closed legacy connection"
        );
    }
}

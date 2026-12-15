//! Startup-time cleanup of orphaned WebView2 processes.
//!
//! After the app exits abnormally, the system is left with a lingering msedgewebview2 process
//! pool; on the next launch the new instance joins the old browser process, and
//! `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (e.g. `--remote-debugging-port` used for automated
//! acceptance) is silently ignored. Cleanup must happen before any WebView2 environment is
//! created: by the time tauri 2's setup hook runs, the config windows (including the WebView2
//! environment) are already built, so the only early-enough place is the very top of `run()`,
//! before the tauri builder starts.
//!
//! Only msedgewebview2 processes that satisfy all three conditions are killed:
//! ① The command line contains this app's WebView2 user data directory (tauri's Windows default
//!    `%LOCALAPPDATA%/{identifier}`; measured: the `--user-data-dir` of browser/gpu/utility/
//!    renderer/crashpad all carry that path, differing only in quoting and casing);
//! ② The parent process no longer exists in the current process table, or the parent is in this
//!    round's kill set (after the browser process is killed its children are orphans too; we do
//!    not rely on the WebView2 job object as a fallback);
//! ③ There is currently **no other live main instance of this app**: when a second instance
//!    starts, the main instance is running and may have merged the old browser pool left by a
//!    previously crashed instance into its own use (pools sharing the same user-data-dir cannot
//!    coexist; a new environment just joins the existing browser process). The parents of those
//!    adopted browser processes (the crashed instance) died long ago, so condition ② alone would
//!    misjudge the in-use pool as orphaned and kill the browser the main instance is using (main
//!    window instantly goes blank). Therefore, as long as the process table still contains any
//!    other pid with the same exe name as the current process, this round gives up cleanup;
//!    true orphans are cleaned on the next cold start (no other instance).
//!
//! Semantics: "parent no longer exists" is judged by the current process table from the Toolhelp
//! snapshot. Whether this app crashed or exited normally, the parent (app process) of the
//! leftover pool is gone, so both are cleanup targets. If the parent pid is reused by the
//! system, we may miss it as "parent still alive"; this round then lets it go rather than
//! killing wrongly, at the cost of the leftovers lingering one more round; erring conservative
//! is correct. For other apps (widgets, Outlook, etc.), the WebView2 parent is alive, so not
//! even the PowerShell query happens: zero startup overhead, and never a wrongful kill by name.
//!
//! Any failure (snapshot failure, PowerShell unavailable, directory resolution failure, unable
//! to identify our own process name) silently returns 0, never blocking or breaking startup.

use std::collections::{HashMap, HashSet};
#[cfg(windows)]
use std::path::PathBuf;

/// WebView2 candidate process (entry in the Toolhelp snapshot whose exe name is msedgewebview2.exe).
struct WebviewProcess {
    pid: u32,
    parent_pid: u32,
}

/// Path normalization: lowercase + forward slashes unified to backslashes + trailing separators
/// removed, for containment checks.
fn normalize_path_key(path: &str) -> String {
    let mut key = path.to_lowercase().replace('/', "\\");
    while key.ends_with('\\') {
        key.pop();
    }
    key
}

/// Whether the command line contains this app's WebView2 user data directory. On a match, the
/// next character after the matched string must also be a path separator/quote/space/end, so
/// that `…desktop` does not swallow sibling-app directories with similar prefixes like `…desktop-plus`.
fn command_line_uses_user_data_dir(command_line: &str, user_data_dir: &str) -> bool {
    let dir = normalize_path_key(user_data_dir);
    if dir.is_empty() {
        return false;
    }
    let line = normalize_path_key(command_line);
    let mut from = 0;
    while let Some(offset) = line[from..].find(&dir) {
        let after = from + offset + dir.len();
        match line[after..].chars().next() {
            None | Some('"') | Some(' ') | Some('\\') | Some('/') => return true,
            _ => {}
        }
        from = after;
    }
    false
}

/// Select the pids to terminate from the candidates: the command line matches this app's data
/// directory, and the parent process is dead or already in the kill set. Iterates idempotently
/// until the set stops growing; processes whose command line cannot be obtained are let go
/// (cleanup is just a nice-to-have; better to miss a kill than to kill wrongly).
fn select_kill_set(
    candidates: &[WebviewProcess],
    alive_pids: &HashSet<u32>,
    command_lines: &HashMap<u32, String>,
    user_data_dir: &str,
) -> Vec<u32> {
    let mut kill: HashSet<u32> = HashSet::new();
    loop {
        let mut grew = false;
        for candidate in candidates {
            if kill.contains(&candidate.pid) {
                continue;
            }
            let Some(command_line) = command_lines.get(&candidate.pid) else {
                continue;
            };
            if !command_line_uses_user_data_dir(command_line, user_data_dir) {
                continue;
            }
            let parent_gone =
                !alive_pids.contains(&candidate.parent_pid) || kill.contains(&candidate.parent_pid);
            if parent_gone {
                kill.insert(candidate.pid);
                grew = true;
            }
        }
        if !grew {
            break;
        }
    }
    let mut pids: Vec<u32> = kill.into_iter().collect();
    pids.sort_unstable();
    pids
}

/// The current process's executable name (lowercase). If it cannot be identified (extreme
/// environments), returns None → this round's cleanup is abandoned: if sibling-instance
/// detection is broken, better not to clean than to risk killing the pool the main instance uses.
#[cfg(windows)]
fn current_process_exe_name() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let name = exe.file_name()?.to_string_lossy().into_owned();
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.to_lowercase())
}

/// Whether another live main instance of this app exists (other pids in the process table with
/// the same exe name as the current process). Criterion for the RC3 invariant: when a second
/// instance starts, the main instance is necessarily running, and it may be using an old
/// "parent dead" browser pool via the shared user-data-dir; in that case no candidate can be
/// trusted.
#[cfg(windows)]
fn live_sibling_instance_present(own_exe_pids: &HashSet<u32>, current_pid: u32) -> bool {
    own_exe_pids.iter().any(|&pid| pid != current_pid)
}

/// Entry point: returns the number of orphan processes actually terminated. Runs synchronously:
/// termination must complete before this launch's WebView2 environment is created; moving it
/// into a background thread with a timeout would instead race with this launch.
#[cfg(windows)]
pub fn cleanup_orphans() -> usize {
    let Some(own_exe_name) = current_process_exe_name() else {
        return 0;
    };
    let Some((alive_pids, candidates, own_exe_pids)) = snapshot_processes(&own_exe_name) else {
        return 0;
    };
    // RC3: another main instance of this app is still alive → it may be using an old "parent dead"
    // pool (adopted from the previously crashed instance); abandon cleanup this round, never risk
    // killing the browser processes the main instance is using.
    if live_sibling_instance_present(&own_exe_pids, std::process::id()) {
        return 0;
    }
    // No candidates, or all candidates' parents are alive → orphans are impossible. Skip the
    // expensive PowerShell query: other apps' WebView2 running persistently is normal, and must
    // not slow down every launch.
    if candidates
        .iter()
        .all(|c| alive_pids.contains(&c.parent_pid))
    {
        return 0;
    }
    let Some(user_data_dir) = webview2_user_data_dir() else {
        return 0;
    };
    let command_lines = webview_command_lines();
    if command_lines.is_empty() {
        return 0;
    }
    select_kill_set(&candidates, &alive_pids, &command_lines, &user_data_dir)
        .into_iter()
        .filter(|pid| terminate_process(*pid))
        .count()
}

#[cfg(not(windows))]
pub fn cleanup_orphans() -> usize {
    0
}

/// Consistent with tauri's Windows default (tauri 2.11.5 manager/webview.rs: without an explicit
/// data_directory it forces `LocalData/{identifier}`). The identifier is kept consistent with
/// tauri.conf.json; the path is resolved from environment variables, with no hard-coded username.
/// Abnormal environments such as missing LOCALAPPDATA → None, cleanup silently skipped.
#[cfg(windows)]
fn webview2_user_data_dir() -> Option<String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")?;
    Some(
        PathBuf::from(local_app_data)
            .join("com.aimingcookie.desktop")
            .to_string_lossy()
            .into_owned(),
    )
}

/// Toolhelp snapshot: returns (all live pids, WebView2 candidates, set of pids of processes whose
/// exe name equals `own_exe_name`). Returns None on failure.
#[cfg(windows)]
fn snapshot_processes(
    own_exe_name: &str,
) -> Option<(HashSet<u32>, Vec<WebviewProcess>, HashSet<u32>)> {
    use winapi::um::handleapi::{CloseHandle, INVALID_HANDLE_VALUE};
    use winapi::um::processthreadsapi::GetCurrentProcessId;
    use winapi::um::tlhelp32::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut alive_pids = HashSet::new();
        let mut own_exe_pids = HashSet::new();
        let mut candidates = Vec::new();
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                alive_pids.insert(entry.th32ProcessID);
                let exe = String::from_utf16_lossy(&entry.szExeFile);
                let exe = exe.trim_end_matches('\0');
                if exe.eq_ignore_ascii_case(own_exe_name) {
                    own_exe_pids.insert(entry.th32ProcessID);
                }
                if exe.eq_ignore_ascii_case("msedgewebview2.exe") {
                    candidates.push(WebviewProcess {
                        pid: entry.th32ProcessID,
                        parent_pid: entry.th32ParentProcessID,
                    });
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
        // Fallback: treat this process as alive, so that a coincidental pid reuse does not cause
        // leftover processes with "parent = current pid" to be misjudged as orphans (though
        // extremely unlikely, the cost of wrongly killing the current startup chain is
        // unacceptable).
        alive_pids.insert(GetCurrentProcessId());
        // This process's exe name necessarily matches itself; in case the snapshot/path differs, add it
        // here to ensure sibling detection does not false-positive when "only this one instance" exists.
        own_exe_pids.insert(GetCurrentProcessId());
        Some((alive_pids, candidates, own_exe_pids))
    }
}

/// Use PowerShell WMI to query WebView2 candidates' command lines (Toolhelp cannot get them), one
/// `pid\tcommand line` per line. Only called when the snapshot finds "candidates whose parent is
/// dead" (see the gate in cleanup_orphans), so PowerShell's cold-start cost is paid only in a
/// dirty state. Malformed command lines containing newlines make that line fail to parse and the
/// process is let go (conservative direction); any failure returns an empty map → no cleanup this
/// round. Command-line shape measured: pid and command line are tab-separated, and the
/// `--user-data-dir` value may be quoted (browser/gpu/renderer) or unquoted (crashpad); the
/// matching logic holds for both.
#[cfg(windows)]
fn webview_command_lines() -> HashMap<u32, String> {
    use std::os::windows::process::CommandExt;

    let output = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Get-CimInstance Win32_Process -Filter \"Name = 'msedgewebview2.exe'\" \
             | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.CommandLine }",
        ])
        .creation_flags(crate::NO_CHILD_WINDOW)
        .output();
    let Ok(output) = output else {
        return HashMap::new();
    };
    let mut command_lines = HashMap::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let Some((pid, command_line)) = line.split_once('\t') else {
            continue;
        };
        if let Ok(pid) = pid.trim().parse::<u32>() {
            command_lines.insert(pid, command_line.to_string());
        }
    }
    command_lines
}

#[cfg(windows)]
fn terminate_process(pid: u32) -> bool {
    use winapi::um::handleapi::CloseHandle;
    use winapi::um::processthreadsapi::{OpenProcess, TerminateProcess};
    use winapi::um::winnt::PROCESS_TERMINATE;

    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if handle.is_null() {
            return false;
        }
        let terminated = TerminateProcess(handle, 1) != 0;
        CloseHandle(handle);
        terminated
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(pid: u32, parent_pid: u32) -> WebviewProcess {
        WebviewProcess { pid, parent_pid }
    }

    fn our_command_line() -> String {
        format!(
            "\"C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\153.0.4234.48\\\
             msedgewebview2.exe\" --user-data-dir=\"{dir}\\EBWebView\"",
            dir = "C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop",
        )
    }

    #[test]
    fn command_line_match_accepts_our_user_data_dir_forms() {
        let dir = "C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop";
        // Measured browser/gpu/renderer shape: quoted path + EBWebView suffix
        assert!(command_line_uses_user_data_dir(&our_command_line(), dir));
        // Measured crashpad shape: unquoted path, forward slashes, mixed case
        assert!(command_line_uses_user_data_dir(
            "msedgewebview2.exe --type=crashpad-handler \
             --user-data-dir=c:/users/tester/appdata/local/COM.AIMINGCOOKIE.DESKTOP/EBWebView \
             --database=c:/users/tester/appdata/local/com.aimingcookie.desktop/EBWebView/Crashpad",
            dir,
        ));
        // Command line ends exactly with the directory itself (no suffix, no quotes)
        assert!(command_line_uses_user_data_dir(
            "msedgewebview2.exe --user-data-dir=C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop",
            dir,
        ));
    }

    #[test]
    fn command_line_match_rejects_other_apps_and_prefix_lookalikes() {
        let dir = "C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop";
        // Another app's WebView2 data directory → false
        assert!(!command_line_uses_user_data_dir(
            "msedgewebview2.exe --user-data-dir=\"C:\\Users\\tester\\AppData\\Local\\com.othervendor.shell\\EBWebView\"",
            dir,
        ));
        // Similar prefix (extra -plus segment) → the boundary character check must reject it
        assert!(!command_line_uses_user_data_dir(
            "msedgewebview2.exe --user-data-dir=\"C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop-plus\\EBWebView\"",
            dir,
        ));
        assert!(!command_line_uses_user_data_dir("", dir));
        assert!(!command_line_uses_user_data_dir(
            "msedgewebview2.exe --type=renderer --noerrdialogs",
            dir,
        ));
    }

    #[test]
    fn kill_set_takes_matching_orphans_and_their_subtree() {
        // Topology: app (10, exited) → browser (20) → renderer (30)/utility (31)
        // → crashpad (40, parent is renderer). Live in snapshot: 20/30/31/40 (app process 10
        // is dead, WebView2 pool left over: exactly the orphan scenario to clean up).
        let alive: HashSet<u32> = [20, 30, 31, 40].into_iter().collect();
        let candidates = vec![entry(20, 10), entry(30, 20), entry(31, 20), entry(40, 30)];
        let dir = "C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop";
        let command_lines: HashMap<u32, String> = [20, 30, 31, 40]
            .into_iter()
            .map(|pid| (pid, our_command_line()))
            .collect();
        assert_eq!(
            select_kill_set(&candidates, &alive, &command_lines, dir),
            vec![20, 30, 31, 40]
        );
    }

    #[test]
    fn kill_set_skips_live_parents_other_apps_and_unknown_cmdlines() {
        let alive: HashSet<u32> = [7, 10, 20, 30].into_iter().collect();
        let dir = "C:\\Users\\tester\\AppData\\Local\\com.aimingcookie.desktop";
        let our = our_command_line();
        let other_app = our.replace("com.aimingcookie.desktop", "com.othervendor.shell");
        let candidates = vec![
            entry(20, 7),   // Cmdline matches but parent alive (running instance) → don't kill
            entry(30, 999), // Parent dead but cmdline unavailable (PowerShell gap) → don't kill
            entry(40, 999), // Parent dead but cmdline is another app's directory → don't kill
            entry(50, 999), // Parent dead + command line matches → kill
            entry(60, 50),  // Parent is in the kill set → killed along with it
        ];
        let command_lines: HashMap<u32, String> = [
            (20, our.clone()),
            (40, other_app),
            (50, our.clone()),
            (60, our),
        ]
        .into_iter()
        .collect();
        assert_eq!(
            select_kill_set(&candidates, &alive, &command_lines, dir),
            vec![50, 60]
        );
        // Empty candidates → empty set
        assert!(select_kill_set(&[], &alive, &command_lines, dir).is_empty());
    }

    #[test]
    fn sibling_instance_gate_blocks_cleanup_while_main_instance_is_alive() {
        // Only this instance (second-instance cold start / first launch) → no live sibling, cleanup
        // allowed.
        assert!(!live_sibling_instance_present(&HashSet::from([123]), 123));
        // Another main instance of this app is alive (main instance running when second one starts)
        // → must abort cleanup: it may be using an old pool whose "parent is dead" (adopted from a
        // previously crashed instance), and must never be killed by mistake.
        assert!(live_sibling_instance_present(
            &HashSet::from([123, 456]),
            123
        ));
        // Empty set (cannot occur after the snapshot-failure fallback, but semantically) → no sibling.
        assert!(!live_sibling_instance_present(&HashSet::new(), 123));
    }
}

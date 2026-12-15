//! Capture-pipeline threads yield: while AC runs in the background during KovaaK's play, capture
//! threads (WGC worker / MP4 mux / replay export) previously competed for CPU with the foreground
//! game at equal priority. Here we lower those threads to BELOW_NORMAL and attach the MMCSS
//! "Capture" task profile, so the scheduler explicitly favors the game over capture. Any failed
//! step only writes to dlog and never blocks thread startup -
//! yielding is an optimization; if unavailable we fall back to default scheduling, and recording
//! behavior is unchanged.

/// WGC worker / MP4 writer / replay export threads: lower priority + attach MMCSS.
pub fn apply_capture_thread_priority() {
    #[cfg(windows)]
    {
        use windows::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL,
        };
        unsafe {
            if SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL).is_err() {
                crate::dlog!("[thread-priority] SetThreadPriority(BELOW_NORMAL) failed");
            }
        }
        apply_mmcss_capture_characteristics();
    }
}

/// Raw input thread: only attach MMCSS, do not lower priority - its SyncSender drops when full, so
/// data integrity depends on pump speed; lowering priority would directly amplify packet loss
/// (scope narrowed, decision final).
pub fn apply_mmcss_capture_characteristics() {
    #[cfg(windows)]
    {
        use windows::Win32::System::Threading::AvSetMmThreadCharacteristicsW;
        let mut task_index: u32 = 0;
        unsafe {
            if AvSetMmThreadCharacteristicsW(windows::core::w!("Capture"), &mut task_index).is_err()
            {
                crate::dlog!(
                    "[thread-priority] MMCSS AvSetMmThreadCharacteristicsW(Capture) failed"
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    // Must not panic in test environments without a game/MMCSS: failure paths only write to dlog.
    #[test]
    fn apply_capture_thread_priority_does_not_panic() {
        super::apply_capture_thread_priority();
    }

    #[test]
    fn apply_mmcss_capture_characteristics_does_not_panic() {
        super::apply_mmcss_capture_characteristics();
    }
}

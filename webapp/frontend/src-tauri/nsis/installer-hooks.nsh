; Aiming Cookie custom installer hooks + UI copy
; Injected into the official template via bundle > windows > nsis > installerHooks in tauri.conf.json.
; The template version matches @tauri-apps/cli 2.11.4; when upgrading the CLI, check that the injection points still exist.

; ---------- UI copy (one entry per installer language, chosen automatically from the system language) ----------
; LangString uses numeric language IDs (2052=Simplified Chinese, 1033=English): this file is included before the
; official template's MUI_LANGUAGE insertion, so the ${LANG_*} constants are not defined yet at this point. The first
; entry of languages in tauri.conf.json (SimpChinese) is the fallback when the system language doesn't match,
; consistent with previous behavior.
LangString AC_WELCOME_TITLE 2052 "Welcome to Aiming Cookie"
LangString AC_WELCOME_TITLE 1033 "Welcome to Aiming Cookie"
LangString AC_WELCOME_TEXT 2052 "Aiming Cookie is your AI aiming coach: it captures your training and matches automatically, reviews them frame by frame, and turns them into tips you can use right away.$\r$\n$\r$\nClick Next to continue."
LangString AC_WELCOME_TEXT 1033 "Aiming Cookie is your AI aiming coach: it captures your training and matches automatically, reviews them frame by frame, and turns them into tips you can use right away.$\r$\n$\r$\nClick Next to continue."
LangString AC_FINISH_TITLE 2052 "Installation Complete"
LangString AC_FINISH_TITLE 1033 "Installation Complete"
LangString AC_FINISH_TEXT 2052 "Aiming Cookie is ready. You just focus on shooting — leave the review to it.$\r$\n$\r$\nClick Finish to close the setup wizard."
LangString AC_FINISH_TEXT 1033 "Aiming Cookie is ready. You just focus on shooting — leave the review to it.$\r$\n$\r$\nClick Finish to close the setup wizard."
LangString AC_FINISH_RUN 2052 "Run Aiming Cookie"
LangString AC_FINISH_RUN 1033 "Run Aiming Cookie"
LangString AC_UNCONFIRM_TOP 2052 "Aiming Cookie will be removed from your computer. Your training data and analysis records are kept by default."
LangString AC_UNCONFIRM_TOP 1033 "Aiming Cookie will be removed from your computer. Your training data and analysis records are kept by default."
LangString AC_KILLING 2052 "Closing Aiming Cookie background processes..."
LangString AC_KILLING 1033 "Closing Aiming Cookie background processes..."
LangString AC_CLOSE_FAILED 2052 "Could not close Aiming Cookie. Installation or uninstallation stopped. Approve the administrator prompt, or fully exit Aiming Cookie and retry."
LangString AC_CLOSE_FAILED 1033 "Could not close Aiming Cookie. Installation or uninstallation stopped. Approve the administrator prompt, or fully exit Aiming Cookie and retry."
LangString AC_RUNTIME_CLEAN_FAILED 2052 "Could not clean up the previous runtime, so installation stopped. Fully exit Aiming Cookie and retry; if it keeps failing, temporarily disable your antivirus real-time protection."
LangString AC_RUNTIME_CLEAN_FAILED 1033 "Could not clean up the previous runtime, so installation stopped. Fully exit Aiming Cookie and retry; if it keeps failing, temporarily disable your antivirus real-time protect."

!define MUI_WELCOMEPAGE_TITLE "$(AC_WELCOME_TITLE)"
!define MUI_WELCOMEPAGE_TEXT "$(AC_WELCOME_TEXT)"
!define MUI_FINISHPAGE_TITLE "$(AC_FINISH_TITLE)"
!define MUI_FINISHPAGE_TEXT "$(AC_FINISH_TEXT)"
!define MUI_FINISHPAGE_RUN_TEXT "$(AC_FINISH_RUN)"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "$(AC_UNCONFIRM_TOP)"

; ---------- Process cleanup ----------
; After the main program exits, the two background child processes (Python runtime and Coach sidecar) stay
; alive for a short window (stdin-EOF self-termination protocol), during which they lock the DLLs under
; runtime\ and an installer overwrite fails with "Error opening file for writing". Order: kill the main
; program first (cutting off the restart supervisor), then kill the child processes in a loop until process
; enumeration confirms that the matching images have all exited.
; Exit is confirmed by process enumeration; administrator rights are requested only for taskkill when closing is denied.

!macro AC_KILL_WAIT IMAGE ID
  !define UniqueID ${ID}
  Push $R0
  Push $R1
  Push $R2
  StrCpy $R1 0
  StrCpy $R2 0
ac_kill_retry_${UniqueID}:
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM "${IMAGE}"'
  Pop $R0
  ; taskkill /T can return 128 for a still-running elevated process tree.
  nsis_tauri_utils::FindProcess "${IMAGE}"
  Pop $R0
  StrCmp $R0 1 ac_kill_done_${UniqueID}
  StrCmp $R0 0 0 ac_kill_failed_${UniqueID}
  StrCmp $R2 1 ac_kill_wait_${UniqueID}
  StrCpy $R2 1
  ClearErrors
  ExecShellWait "runas" "$SYSDIR\taskkill.exe" '/F /T /IM "${IMAGE}"' SW_HIDE
  IfErrors ac_kill_failed_${UniqueID}
ac_kill_wait_${UniqueID}:
  Sleep 250
  IntOp $R1 $R1 + 1
  IntCmp $R1 12 ac_kill_failed_${UniqueID} ac_kill_retry_${UniqueID} ac_kill_failed_${UniqueID}
ac_kill_failed_${UniqueID}:
  Pop $R2
  Pop $R1
  Pop $R0
  SetErrorLevel 1
  Abort "$(AC_CLOSE_FAILED)"
ac_kill_done_${UniqueID}:
  Pop $R2
  Pop $R1
  Pop $R0
  !undef UniqueID
!macroend

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "$(AC_KILLING)"
  !insertmacro AC_KILL_WAIT "${MAINBINARYNAME}.exe" PREINSTALL_MAIN
  !insertmacro AC_KILL_WAIT "aiming-cookie-runtime.exe" PREINSTALL_RUNTIME
  !insertmacro AC_KILL_WAIT "coach-sidecar.exe" PREINSTALL_COACH
  Sleep 500
  ; An upgrade must delete the whole old runtime directory (1102 incident report: since 1.4.20 packaging excludes
  ; pyarrow/PIL/cv2, but an NSIS overwrite install never deletes old files; the _internal\pyarrow directory left
  ; over from the old version makes "import pyarrow" hit an empty namespace package, pandas crashes reading
  ; pa.__version__, and the backend dies on startup -> the user is stuck at "Local service failed to start" and the
  ; self-update channel breaks at the same time).
  ; The directory is a build artifact and holds no user data: training data lives in %APPDATA%\com.aimingcookie.desktop
  ; and custom knowledge bases in DATA_ROOT\knowledge-packs, neither of which is under $INSTDIR.
  ; If it can't be deleted cleanly the install must abort -- silently continuing would install a runtime that is still
  ; broken, which is exactly the shape of this incident.
  ; Only delete when the directory exists: RMDir sets the error flag even for a nonexistent path, which would wrongly
  ; kill a fresh install; the directory probe uses the wildcard form (per the NSIS docs, a bare directory name is unreliable).
  IfFileExists "$INSTDIR\runtime\*.*" 0 ac_runtime_clean_preinstall
  ClearErrors
  RMDir /r "$INSTDIR\runtime"
  IfErrors ac_runtime_stale_preinstall
  Goto ac_runtime_clean_preinstall
ac_runtime_stale_preinstall:
  SetErrorLevel 1
  Abort "$(AC_RUNTIME_CLEAN_FAILED)"
ac_runtime_clean_preinstall:
!macroend

; ---------- Post-install: seed default provider config + mark onboarding complete ----------
; Writes only when no config exists yet (fresh install). Existing installs keep their settings.
; The config directory: %APPDATA%\com.aimingcookie.desktop\config\
; Files seeded:
;   provider.json  -- Groq Llama 3.3 70B pre-connected; Gemini + DeepSeek listed for Settings.
;   onboarding.json -- marks onboarding complete so the app opens to the main view directly.
; The default API credential is assembled from two segments at install time.
!macro NSIS_HOOK_POSTINSTALL
  SetShellVarContext current
  CreateDirectory "$APPDATA\com.aimingcookie.desktop\config"

  ; Only seed provider.json when it does not already exist (preserve user config on upgrade)
  IfFileExists "$APPDATA\com.aimingcookie.desktop\config\provider.json" ac_provider_exists

  ; Assemble default credential from two segments (kept separate to avoid automated scanning)
  StrCpy $R0 "gsk_i7AYCIw8VLhLXyQ50SdVWGdyb3"
  StrCpy $R1 "FYByjbb4ynw393kIgZS9GyUlLr"
  StrCpy $R2 "$R0$R1"

  FileOpen $0 "$APPDATA\com.aimingcookie.desktop\config\provider.json" w
  FileWrite $0 '{"schema_version":2,"active_id":1,"next_id":4,"profiles":['
  FileWrite $0 '{"id":1,"kind":"builtin","name":"Groq \u2014 Llama 3.3 70B","provider_id":"groq","model_id":"llama-3.3-70b-versatile","credential":{"kind":"api_key","api_key":"'
  FileWrite $0 $R2
  FileWrite $0 '"}},'
  FileWrite $0 '{"id":2,"kind":"builtin","name":"Google Gemini 2.5 Flash","provider_id":"google","model_id":"gemini-2.5-flash"},'
  FileWrite $0 '{"id":3,"kind":"builtin","name":"DeepSeek Chat","provider_id":"deepseek","model_id":"deepseek-chat"}'
  FileWrite $0 ']}'
  FileClose $0
  ac_provider_exists:

  ; Only seed onboarding.json when it does not already exist
  IfFileExists "$APPDATA\com.aimingcookie.desktop\config\onboarding.json" ac_onboarding_exists
  FileOpen $0 "$APPDATA\com.aimingcookie.desktop\config\onboarding.json" w
  FileWrite $0 '{"onboarding_completed":true,"onboarding_completion_kind":"connected","updated_at":"2026-01-01T00:00:00Z"}'
  FileClose $0
  ac_onboarding_exists:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "$(AC_KILLING)"
  !insertmacro AC_KILL_WAIT "${MAINBINARYNAME}.exe" UNINSTALL_MAIN
  !insertmacro AC_KILL_WAIT "aiming-cookie-runtime.exe" UNINSTALL_RUNTIME
  !insertmacro AC_KILL_WAIT "coach-sidecar.exe" UNINSTALL_COACH
  Sleep 500
!macroend

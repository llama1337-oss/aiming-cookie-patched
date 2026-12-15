# Prompt for the patrol session (Diandian, copy this over)

> Background: Today (10-26) I fixed the "inflated member balance display" incident, and the full chain is now live. Starting today, the patrol should add the following three items to its watch list; if anything abnormal shows up, page me as P0.

## What went live today (patrol must-know)

1. **new-api side**: 459 ac- tokens had `unlimited_quota` changed 1→0 (backup at `/root/unlimited-backup-20261026.tsv`). The fulfillment script `/opt/new-api/ac-member.sh` has been updated to the standard unlimited=0 semantics (backup `ac-member.sh.bak-20261026-unlimited`), and the missing expired_time parameter for subscription tokens has been added (aligned with the repo version).
2. **accounts Worker** (version dc610acd): the `buildPools` remaining-quota display fallback was changed to "show 100% only for a genuine renewal window when the grant row is newer than the snapshot; otherwise show the stale snapshot as-is". User-visible change: after the App is closed or the heartbeat drops for a few minutes, the remaining quota shows the last synced value and no longer jumps to 100%.
3. **Verification done**: the standard billing endpoint `/v1/dashboard/billing/subscription` returns true values again (test account $25.12); production `/api/me` no longer shows a fake full quota during stale windows; live verification passed for gateway pool switching for users whose subscription pool is exhausted and who have a boost pack (real AI requests return 200, boost accounting is correct).

## New patrol watch points

- **Day-one watch on the pool-switching path**: users whose subscription pool is exhausted (sub token remain≤0) and who have boost used to burn boost via the merged wallet; they now go through the gateway's standard 403→pool switch. Check in `journalctl -u ac-gateway` whether `trying next pool` is followed by a 200 success; if 403/500 errors cluster after pool switching, page me as P0.
- **usage_pusher watermark**: Flipping the flag does not change the push criteria (it only reads remain/accessed_time), but on day one keep an eye on whether the `No change (N users online)` log looks normal and whether there are any push errors.
- **Top-up/renewal window display**: newly purchasing users should show 100% (genuine renewal window); if someone who just purchased does not show 100%, or keeps showing an old number for more than 10 minutes, page me as P0 (new boundary of the renewal-window detection logic).

## Rollback switches (in case something goes wrong)

- Token flag: `UPDATE tokens SET unlimited_quota=1 WHERE name LIKE "ac-%"` (the backup file contains the original state).
- Script: `cp /opt/new-api/ac-member.sh.bak-20261026-unlimited /opt/new-api/ac-member.sh`.
- Worker: just wrangler rollback to the previous version.

## One-line summary

The billing/display chain has returned to new-api standard semantics; the watch focus is day one of the pool-switching path and the renewal-window display boundary; backups are complete, and every step can be rolled back.

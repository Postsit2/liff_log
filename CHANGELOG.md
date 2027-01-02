# Changelog

## Unreleased

### Changed
- Moved "สิทธิ์ผู้ใช้งาน", "การแจ้งเตือนผ่าน Telegram", and "LINE Messaging API" menus from `/manager` to `/dashboard`.
- Cleaned up unused telegram/line state, handlers, and load calls from `ManagerApp`.

### Fixed
- Reverted a debug bypass in QR key check (`src/worker/app.ts`): restored `if (!saved || !key || key !== saved)` and removed the `debug` field from the response. Do not reintroduce a bypass that skips the saved key comparison.
- Removed leftover debug artifacts: `/api/debug` endpoint and the `debug` field in `/api/session`.

### Added
- Notification delivery health check: test-send results are now recorded to `audit_log` and exposed via `/api/settings/notifications/health`, with a result log in the dashboard.
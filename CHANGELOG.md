# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org).

## [Unreleased]

### Fixed
- Test suite on Windows: files checked out with CRLF line endings, and the
  graceful-shutdown checks that need POSIX signals. Line endings are now LF in
  every checkout (`.gitattributes`).

## [0.2.0] - 2026-12-02

### Added
- Native widgets: a Hammerspoon script for macOS and an AutoHotkey v2 script for
  Windows (`widget-native/`), with pulse, dimming and reconnection.
- Hardware adapters: WLED, OpenRGB (SDK server over TCP) and Home Assistant
  (webhook), plus disabled templates for Philips Hue, Govee and Luxafor. Each
  adapter has a timeout, retries with backoff, its own colours and an optional
  project filter. A failing adapter never stops the daemon.
- `--dry-run` and `--config` options for the daemon, and
  `scripts/fake-hardware.js` to try the adapters without devices.
- Start at login: `npm run install-autostart` and `uninstall-autostart`, with
  `launchd` agents on macOS and a scheduled task or Startup-folder launcher on
  Windows, and a `--dry-run` mode.
- README in English and Spanish, with pictures; MIT license file; changelog;
  CI and release workflows.

## [0.1.0] - 2026-12-02

### Added
- Local daemon on `127.0.0.1:7777` with built-in Node modules only: four states,
  several sessions at once with priority `waiting > working > done > idle`,
  cleanup of silent sessions, SSE stream, `/widget` page and `/health`.
- Origin, `Host` and `Sec-Fetch-Site` checks against cross-site requests.
- Hook installer and uninstaller that merge into `~/.claude/settings.json`
  without touching other hooks, with a backup and a dry-run mode. Hooks fail
  silently with a short timeout.
- `?project=` filter in `/state`, `/events` and `/widget`.
- Electron desktop widget: transparent, always on top, click-through, on every
  desktop, with a tray menu for corner, size, display and watched project, saved
  preferences and automatic reconnection.

[Unreleased]: https://github.com/rapabru/claude-light/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/rapabru/claude-light/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/rapabru/claude-light/releases/tag/v0.1.0

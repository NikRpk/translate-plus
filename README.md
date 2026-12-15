# Translate+

A lightweight Manifest V3 Chrome extension that translates webpage text **in place** without altering DOM structure, event listeners, buttons, forms, or scripts. Toggle translation on and off instantly with no page reload.

## Why Translate+?

Built-in browser translators often rewrite or replace DOM elements, which can break JavaScript event handlers, multi-step checkouts, and interactive forms.

**Translate+** updates only text nodes and a small set of readable attributes (`placeholder`, `title`, `aria-label`, `alt`, and button `value`). Original strings are stored in a `WeakMap` and restored cleanly when you toggle it off.

## Features

- **Non-destructive DOM updates**: Leaves element hierarchy, classes, scripts, and event handlers untouched.
- **Instant toggle (no reload)**: Turn translation on/off from the popup or with `Option+T` (`Alt+T`).
- **Dynamic content support**: Uses a `MutationObserver` to translate menus, modals, and lazily loaded text.
- **Session-scoped site memory**: Off by default when the browser opens. Once enabled on a page, newly opened pages sharing the same base URL (`origin`) also translate automatically—and reset to off when the browser closes.
- **Dual engine support**:
  - **Online**: Uses `translate.googleapis.com` via the background service worker with in-memory caching.
  - **On-device** (Chrome 138+ when enabled): Uses Chrome's built-in `Translator` and `LanguageDetector` APIs via a main-world bridge (`bridge.js`), with automatic fallback if unavailable.

## Installation (Load Unpacked)

1. Clone or keep this folder in a permanent location (e.g. `~/Documents/coding/safe-translate`).
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select this folder.
5. Pin **Translate+** from the extensions toolbar menu.

See [`INSTRUCTIONS.md`](INSTRUCTIONS.md) for a plain-language user guide and privacy notes.

## Project Structure

- `manifest.json` — Extension manifest (MV3)
- `content.js` — Text node & attribute walker, `MutationObserver`, and reversible replacement logic
- `bridge.js` — Main-world bridge for Chrome's built-in `Translator` and `LanguageDetector` APIs
- `background.js` — Translation fetch worker, cache, badge status, and keyboard shortcut handler
- `popup.html` / `popup.js` — Toolbar popup UI for toggling, language selection, and engine choice
- `icons/` — Extension icons

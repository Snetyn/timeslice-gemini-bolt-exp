# Faster activity entry — 3 October 2026

Branch: `feat/mobile-first-improvements`.

## Delivered

- Name-first dialog with automatic input focus and Android Done/Enter submission; composing text does not submit prematurely.
- Four saved templates visible immediately, with access to the full list. Saved template color/category/tags still use the existing selection and creation behavior.
- Category, tags, preset time, count-up, and Save to List remain available under More options. Closing that section or switching Single/Bulk preserves its controlled draft values.
- Add another creates the current activity, clears the entry/options, announces success, and focuses the next name without reopening the dialog. Available during planning and Daily entry; active Session retains the existing single-add/funding flow.
- Fixed header/footer with a scrollable form body, visual-viewport resizing, safe-area padding, 44px mobile targets, short button labels, and long-template truncation.
- Existing shared overlay focus entry/trap, Escape, and focus return are used.

## Safety boundary

No allocation, locking, count-up, preset-time rounding, tag creation, bulk parsing/deduplication, sub-activity, persistence, or timer handlers were changed. Repeat entry invokes the same single-add callback. Its regression test compares persisted planning values with closing and reopening the dialog between identical additions, including a locked row and a count-up row.

## Verification

- Typecheck, lint, and production build pass.
- Full unit suite: 57 files / 278 tests pass.
- Full browser suite: 177 tests pass across desktop, Android 360px, and Android 412px. Includes eight focused activity-entry scenarios per viewport, plus allocation, timer, PWA, reward, sub-activity, and existing bulk regressions.
- Before screenshots: `UI_REFRESH_SCREENSHOTS/activity-entry-before/` (12).
- After screenshots: `UI_REFRESH_SCREENSHOTS/activity-entry-after/` (15 standard captures plus 3 short-viewport captures).
- No horizontal overflow observed at either phone width. Name-entry panel height changed from 640px to 488px desktop, 694px to 569px at 360px, and 694px to 552px at 412px.
- Physical Samsung Galaxy A13 keyboard/PWA verification remains a user-device check; viewport emulation is not hardware testing.
- Existing large-entry-bundle build warning remains; no unrelated startup refactor was performed.

## Deployment

Ready, separate preview:
https://timeslice-gemini-bolt-exp-njwt-qigtvpg0k-snetyns-projects.vercel.app

Authenticated verification confirms tested assets `index-B9p7toho.js` and `index-DlFbaDYf.css`. Vercel authentication protection is retained. The preview has separate-origin local data.

Production was not promoted or redeployed. Its entry asset remains `index-DL7950Du.js` before and after deployment.

Rollback boundary: undo only this dialog's changes, its scoped `.ts-entry-*` / `.ts-add-activity` styles, and the new test/capture/review files. Do not revert the entire App file or other existing branch work.

# APP_SPEC.md

## 1. Product identity

- **Product name:** Check-in Desk / 受付・出欠チェック
- **One-sentence purpose:** Keep a reusable local roster and record repeated check-in or entry/exit sessions without accounts, a backend, or cloud synchronization.
- **Primary users:** Small classes, clubs, workshops, internal meetings, community groups, training sessions, and other recurring receptions managed on one device.
- **Release artifacts:** `dist/index.html` and `dist/index.self-extract.html`

## 2. Problem and outcome

Many small receptions only need a roster, a fast tap-based check-in screen, and a history. Full event-management platforms add accounts, ticketing, cloud synchronization, and recurring fees that are unnecessary for this workflow.

A successful session lets the user keep one roster, start a named check-in, record attendance quickly, review who is still missing, end the session, and reuse the same roster next time. Data remains on the device unless the user exports CSV or JSON.

## 3. Core user flow

1. Practice with the sample roster, or remove the sample and use Add member / Import roster CSV directly from the empty Check-in screen.
2. From Check-in or a non-empty roster, start a new check-in session, choose all members or one group, and choose Check-in or Entry / Exit mode.
3. Search / filter the roster and tap the primary action for each arriving person. A focused reception view can hide management navigation; if search leaves one actionable person, Enter records the action.
4. Add walk-ins for the current session, optionally adding them to the reusable roster.
5. End the session and review history / the attendance matrix.
6. Export CSV when needed and save a JSON backup before clearing browser storage or moving devices.

## 4. Functional requirements

- Persistent reusable roster with name, optional ID, group, and note.
- Manual add/edit/delete with deletion confirmation and Undo for roster deletion.
- CSV import and export for roster data. The Roster screen exposes the supported columns and a downloadable template. Import shows a preview with planned additions, possible duplicate names/IDs, and skipped rows before changing the roster.
- Multiple persistent reception sessions with immutable participant snapshots.
- Check-in mode: record one current attendance state, with explicit cancellation.
- Entry / Exit mode: record repeated enter/exit events chronologically.
- Active-session filters for Pending / Checked in / All, group filtering, and fast name/ID/group search. Starting or reopening a session clears search and group filters and selects Pending; ordinary rerenders within the same session preserve these controls. Visual selection and `aria-pressed` are rendered from the same filter state.
- Focused reception view for front-desk operation, with management tabs and mobile navigation hidden until the operator exits the view.
- Keyboard fast path: when exactly one actionable search result remains, Enter records the check-in / entry / exit and returns focus to the search field. Composition-confirmation Enter (`isComposing` or legacy key code 229) and auto-repeated Enter must not record, clear search, or prevent text composition. A later deliberate Enter remains available.
- Walk-in registration per session, optionally promoted into the reusable roster.
- End and reopen a session.
- Per-person active-session history from the reception list / Recent activity, including current status.
- Session detail view, recent activity, history list, and recent-session attendance matrix. Completed sessions can be deleted individually with confirmation and immediate Undo.
- Attendance-history CSV export.
- Export shown CSV (N) from the active reception: include only the intersection of the visible status, group and normalized search filters, in displayed snapshot order, including session-only walk-ins. Disable the action with no active reception or zero results.
- The shown-export dialog captures rows when opened, shows the count and lets the operator edit a sanitized `.csv` filename. Cancel, close, Escape and backdrop dismiss without downloading. Reopening uses fresh rows and keeps the edited filename within the same session. Ending, replacing, resetting or restoring a session invalidates its pending export, even when a restored session has the same ID.
- Shown CSV retains the existing 11 attendance columns, UTF-8 BOM, CRLF records and CSV quoting. It never mutates attendance or the roster. Existing all-history and per-session exports remain full-scope.
- Only Entry / Exit sessions show **Here now**. Its session-wide count and list use the latest effective entry/exit movement, including walk-ins, re-entry, Undo and audit corrections. Group/search narrow the list and shown CSV, not the count. Recompute from schema-v1 events without a migration. This list is not an emergency roll call.
- In Entry / Exit mode, Checked in / `present` means at least one effective entry, including a person who later exited; the new export preserves this meaning.
- Reception group selectors distinguish a literal `__ungrouped__` group (and any other actual name) from the synthetic No group option without changing stored group values or schema.
- JSON full backup/restore validates the complete v1 roster, session snapshots, event history and references before offering replacement. A canceled, invalid, unsupported or failed restore must not replace the current state; a full reset must also wait for a successful write before replacing the in-memory state. Existing valid v1 backups remain supported.
- Stage pending ordinary edits in tab-scoped sessionStorage for recovery after an immediate reload; clear the checkpoint after a successful commit. Only replay against its original stored revision.
- Do not silently overwrite another tab’s newer saved revision. If browser storage cannot save an edit, distinguish that from a successful write, show a persistent warning, and preserve ordinary pending edits for JSON backup before reload.
- Full-data reset with destructive confirmation.
- Japanese and English in the same HTML.
- Smartphone bottom navigation with four pages: Check-in, Roster, History, Data. Desktop uses the same four explicit tabs.

## 5. Data and privacy

- Roster, session snapshots, and attendance events are stored in browser `localStorage`.
- No account, server-side storage, analytics, telemetry, or runtime network request.
- CSV and JSON files are created only after an explicit user action.
- Browser site-data deletion may remove saved state, so the UI and help must explain JSON backup.

## 6. Non-goals

- Facial recognition or camera processing.
- Legal identity verification or security access control.
- Ticket sales, payment, invitations, or event registration websites.
- Cloud synchronization or simultaneous multi-device operation.
- QR-code self check-in in the current release.
- User accounts or organizations.

## 7. UX and accessibility

- Use the same type and size for the Japanese and English header title. It must fit at 320px with the language and Help controls; do not put a version badge in the header.
- Keep the local-processing badge at the upper right of Check-in setup on desktop. Hide it on other pages, during a session, and on phones. Help always explains local storage. On phones, hide the informational footer but preserve the functional bottom navigation, tap targets and safe-area clearance. The desktop footer includes the version, MIT License and repository link.
- Place version, MIT License and the actual standalone build time in UTC in the expandable final Help section. Close Help with its close control, Escape or a backdrop click.

- Header language control shows the target EN / JA, with matching localized aria-label and title (`英語に切り替え` / `Switch to Japanese`). Switching language preserves current data and useful UI state. Privacy remains `完全ローカル処理` / `Fully local processing`, and Help is localized.

- While any native modal is open, root and body scrolling are locked. Existing Help and form shells retain their layout. Confirmation dialogs use a non-shrinking header and an internally scrollable body so the message and actions remain reachable on short screens. Close, Cancel, Escape, backdrop dismissal, focus restoration, and action semantics stay unchanged.
- Mobile-first from 320px.
- Reception prioritizes the Pending list; the count drops as people are checked in. The unfiltered Pending list distinguishes everyone having checked in from a search or group filter that simply has no matches. In Entry / Exit mode completion means everyone has entered at least once, not that everyone is currently inside.
- Reception view removes management navigation from the visual workspace but is explicitly not a security lock.
- Primary check-in actions are at least 44px tall on smartphones.
- Names and long notes cannot force horizontal page scrolling.
- Destructive actions use `AppConfirm`; reversible roster/session deletion uses Undo toast after confirmation. Immediate toast Undo of a just-recorded reception action removes that action directly instead of creating an audit correction.
- In Data, keep summary copying with the counts, show JSON backup as the primary action next to restore and explain replacement before choosing a file. Separate permanent deletion from both actions; cancelling must preserve all data.
- Visible keyboard focus, accessible names for icon buttons, and reduced-motion behavior are required.
- Help explains the real workflow, local-only storage, backup risk, and non-identity-verification limitation.
- Empty and completion states always offer a sensible next step: add the first roster member, clear a zero-result roster filter, start/revisit reception, or view the just-completed history.

## 8. Performance expectations

- 1,000 roster members and 100 sessions should remain navigable on a typical desktop browser.
- Rendering filters should be synchronous but avoid unnecessary expensive processing.
- No large third-party runtime or model is needed.

## 9. Browser target

Current Chrome and Edge are the primary release targets. Firefox and Safari are intended to work with the standard APIs used by this app, but they are not part of the repository's automated release validation. Direct `file://` opening is required for `dist/index.html`; the self-extracting variant additionally requires `DecompressionStream`.

## 10. Acceptance criteria

- Both standalone variants build and repository verification passes. Reception regression tests execute the source, readable release, root download and decompressed self-extract release.
- Shown CSV matches combined filters, snapshot order, walk-in and Entry / Exit semantics; filename editing, CSV escaping, dismissal, stale-session cancellation, repeated submit and legacy full-scope exports are covered.
- CSP retains `connect-src 'none'`; there are no runtime external dependencies.
- Roster persists after reload and can be backed up / restored.
- Starting, recording, ending, and reopening sessions works.
- Deleting or editing current roster entries does not modify participant names stored in past session snapshots.
- Check-in cancellation and Entry / Exit history behave consistently.
- Walk-ins can remain session-only or be added to the roster.
- CSV roster import accepts a header row (`name,id,group,note` or common Japanese equivalents) and a simple first-column-name file. The supported format is visible in-app and a template can be downloaded. Before import, duplicates / skipped rows are shown and duplicate candidates are excluded by default.
- Roster CSV has a separate **Update or add by ID** mode. A string ID must match exactly and uniquely across the roster and CSV. Case, width, and whitespace lookalikes are not matches. Blank cells or missing optional columns leave saved values intact. Unambiguous new IDs require a name. Files with an ID header but no name header permit updates only. Missing IDs, ambiguous names/IDs, repeated supported headers and overlong fields must not change a participant. Omitted people are not deleted.
- Diff preview counts additions, changes, unchanged rows and skips, and makes every row, old/new field value and skip reason accessible before applying. Cancel changes nothing. Apply/Undo affects only roster members, not session snapshots, walk-ins or events; pending edits use the existing journal, lock and conflict handling.
- Japanese and English fit at 320px without horizontal page scrolling, including the full title in normal and focused reception views.
- Clearing all sample/user data leaves a usable first-run path; roster search/group filters never leave a blank unexplained panel.
- No camera, face model, ONNX runtime, or biometric data remains in the application.

## 11. Explicit decisions

- No practical roster count hard cap is imposed; browser storage is the limiting factor.
- CSV and JSON exports use UTF-8; CSV includes BOM for spreadsheet compatibility.
- Session snapshots preserve history if the reusable roster is later edited or deleted.
- There is no automated multi-device merge. Backup restore replaces current data after confirmation.
- Smartphone navigation uses fixed bottom page tabs; focused reception view temporarily hides them for desk operation.
- No third-party runtime libraries are required.

## Audit trail

Reception history distinguishes two kinds of correction. Immediate **toast Undo** is treated as a mistaken tap and removes the just-created event without adding an audit row. A later explicit correction from **Recent activity** appends a reversal event so the original action and the correction both remain visible in session history.

## Offline application information

- Keep the app title, language switch and Help in the header. Use the desktop footer for the version, the app license and the configured GitHub link. At 820 CSS pixels or less hide the informational footer, preserving controls and operational notices.
- Finish Help with a collapsed **アプリ情報 / About this app** section. Show the same release version, a UTC build timestamp and the original license. Keep the source address readable offline. A repository link opens only at the user's request.
- Copy only the public app name, version, build time, variant and source revision when available. If clipboard access fails, offer the same text for manual copying. Never read the clipboard or include file paths or user input in this operation.
- Test both languages with a keyboard, a narrow viewport and a clean offline browser. Verify the last line of the license is reachable, Escape closes Help and keyboard focus returns to the trigger.
- Keep `src/app-info.json` aligned with `LICENSE`, the repository configuration and the actual distributed components. The builder reads these files locally through `scripts/expand-app-info.ps1`. Review the original attribution, license, notice, applicable source and distribution terms before changing a component or its recorded digest. Bundled text hashes use UTF-8 without BOM, trimmed and with LF line endings.

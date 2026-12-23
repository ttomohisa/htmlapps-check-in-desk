# Offline / Release Verification

Use this checklist before publishing Check-in Desk.

## Build and standalone files

1. Run `build-standalone.bat`.
2. Run `scripts\check-repository.ps1`.
3. Open `dist/index.html` directly with `file://`.
4. Open `dist/index.self-extract.html` directly and confirm it expands to the same app without console errors.
5. In DevTools, clear the Network panel, enable Offline, reload, and confirm the full app remains usable with no external runtime request.
6. Confirm CSP still contains `connect-src 'none'`.

## Core workflow

1. On first use, distinguish the sample roster from your own. Clear the built-in sample. In Check-in, open member registration; cancel. Open the CSV picker from the same screen and cancel. Neither operation should add anyone. Import a synthetic file and start a session directly from Roster.
2. Add, edit, and delete a member; verify destructive confirmation and Undo.
3. Use the CSV info icon, save the CSV template, and import `test-data/check-in-roster-test.csv`.
4. Import `check-in-roster-edge-cases.csv` and confirm duplicate/conflict/skipped-row review behaves correctly.
5. Import `check-in-roster-1000.csv` and confirm roster search/group filtering remains responsive.
6. Search for a value with zero roster matches and confirm a visible no-results state plus “Clear filters” action appears.
7. Start a Check-in session, record attendance, use the immediate toast Undo, then record again and perform a later explicit correction from Recent activity. Confirm the immediate Undo disappears without an audit row while the later correction remains in activity history.
8. Add a walk-in both session-only and with “also add to roster”.
9. End the session. Confirm the completion toast offers a direct History action.
10. Open session details, export the single-session CSV, rename the session with Undo, delete the completed session with Undo, and inspect the attendance matrix.
11. Repeat the key flow in Entry / Exit mode, including entry, exit, re-entry, and Undo.
12. Save an all-history CSV. Record the last pending person with no search or group filter: verify the completion message. Filter to a name that does not exist and verify the no-matches message instead.

## Backup and recovery

1. Save a JSON backup.
2. Make visible changes, then restore the backup and confirm replace confirmation appears and the previous state returns.
3. Try malformed JSON, an unsupported version, duplicate IDs, and an event that points to a missing participant. None may replace the roster. Confirm that a valid v1 backup still restores after explicit confirmation.
   In isolated synthetic storage, simulate a failed write during a normal edit, restore and full reset. A normal edit must warn and allow a JSON rescue; restore and reset must not replace current data. Try competing edits from two tabs and check that newer stored records are not silently lost.
   Hold the write lock in a separate tab, check in a person, immediately reload before releasing the lock, and confirm that the record is saved exactly once and the tab-local checkpoint is removed.
4. Confirm Data → Add sample data restores only the sample content without replacing user data, and that sample restore can be undone.
5. Delete all data and verify the first-use flow still has a clear next action.

## UI / accessibility

1. Check Japanese and English at desktop width, tablet width, 390px, 360px, and 320px, including focused reception. The header title must remain fully visible at the same type size in both languages; it has no version badge.
   On desktop, check the local badge at the upper right in reception setup only; confirm that it disappears on other pages and once the session begins. On phones, confirm that the badge and informational footer are hidden while functional navigation remains available outside reception view.
2. Confirm no horizontal page scrolling, overlapping fixed UI, clipped dialogs, or hidden bottom content.
3. Scroll Help on short desktop and phone viewports. Expand the final app information and compare the version and UTC timestamp with the built HTML. Confirm MIT License is listed; verify the desktop version/license/footer link. Close Help via ×, Escape, and backdrop, checking focus return each time.
4. Navigate interactive controls with the keyboard and confirm visible focus on buttons, inputs, selects, and dialog actions.
5. Confirm Escape closes dialogs; in Reception view, Escape clears search first and then exits focused reception when appropriate.
6. Test long names, IDs, group names, and notes for layout wrapping/truncation.

## Modal layout regression

- In Japanese and English, test desktop 1180 × 757 and short 393 × 252 CSS-pixel viewports. These sizes are browser viewport checks, not physical-device or virtual-keyboard coverage.
- Scroll the page, open Help, and wheel outside the card and at both ends of its body. The background must stay in place, the body must reach the final note, and normal page scrolling must return after dismissal.
- Open a confirmation for a long synthetic name. Its Close control must remain visible; scroll the body to reach both actions. Repeat Close, Cancel, Escape, and backdrop dismissal, checking opener focus and unchanged roster/session records. Do not accept a destructive action merely to test layout.
- Recheck the existing member, session, session-name, walk-in, session-detail, person-history, CSV-preview, CSV-format, and shown-export dialogs. Keep their existing internal scrolling and submit/cancel behavior.
- The dependency-free Node tests check CSS source contracts and confirmation handlers in a minimal DOM. They do not prove rendered geometry, scroll locking, native focus trapping, touch behavior, or browser downloads. Complete the native-browser checks separately.

## Release assets and documentation

- `assets/favicon.svg` matches the app header icon and embedded favicon.
- Review all five screenshots and both language walkthroughs in `assets/` against the current desk. Check the count, active filters and full header in reception, and the hierarchy of backup, restore and erase actions in Data. They use synthetic data, not a real roster.
- After a version-bump merge, compare the tag target with the exact merge commit. Download the two HTML files, ZIP and checksum list from the Release; verify checksums and archive contents. Compare the GitHub Pages HTML with the regular Release HTML. Check Browser Kitty separately; its catalog is not deployed by this repository.
- README / README.ja / APP_SPEC / CHANGELOG / SECURITY / THIRD_PARTY_NOTICES describe the current behavior.
- `test-data/` fixtures are present and documented.

### Data controls

At 320px and desktop width in both languages, open Data. Check that Copy summary is beside the counts; save a JSON backup, cancel the file picker, then choose the file and cancel the replacement. Confirm the counts are unchanged after reloading. Open Delete all data, press Escape, and verify the data remains. Confirm an actual reset only with disposable fixtures.

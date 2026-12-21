# Authoring checks, 21 December 2026

The offline suite at 3ec76c56 passed 3,228 tests with no skips. The additional logic check at 564a04f4 ran independently. No production files changed between these two commits. Node checks use the built server and disposable workspaces.

```sh
npm run build
node scripts/check-map-reads.mjs --create-text
node scripts/check-map-reads.mjs --create-logic
node scripts/check-map-reads.mjs --create-mission
```

The mission fixture needs installed Core and Liberty data. Text checks cover two locales, an explicit glossary override, draft discard and a second read after restart. Logic checks cover a discarded Galaxy rename, connection to InitMap, two GUI actions with distinct IDs, and both action bodies in generated source. Runtime generation here does not certify native compilation.

## Original Editor 98745

The Relay Ridge test input SHA-256 was `5c11004ce354a66c1a5ee01ea5aba51c2962884090880489342c004892d51d34`. The table lists separate private outputs. Each completed native validation and reopen. The input digest remained unchanged.

| Operation | Evidence | Output SHA-256 |
| --- | --- | --- |
| Height field | Height and synchronized height changed | `3cef5881a29ba0f807c5628d833a7917e949a750bedca298f162e2d5bbd1fdaa` |
| Cliff delta +1 | Cliff levels changed, zero ramps in source | `1c6b4e8320aa74d86cab4ee5d9fce7316572c38a3913932e9cbbdbfe86433c3f` |
| Static shadows | Vertex color changed | `c153407a1d7c48b6f4a61f5023049a874200cf9119f0554e106b91bf5217f3c6` |

The first two reports also flagged Objects differences. These results do not establish preservation of every unrelated component.

Separate Live sessions used the same saved input. All unsaved test edits were discarded.

- The original clean-document region test produced one new row and an unknown result after the dirty caption changed. On fresh input the fixed flow produced one diamond at (48,48), width 6 and height 8. Reading it after rename confirmed identical geometry. A subsequent circle at (60,40) had radius 3.
- Creating the same named point twice returned applied then unchanged. Cancelling a two-object placement job completed before any addition. A separate group added two units. A deletion attempt stopped before native Clear on a stale row. After reselection and verification of all three property fingerprints, a fresh deletion removed only the test target. Two survivor fingerprints matched.
- Trigger library import and re-export passed. Reading the GUI confirmed Wait 1.5 to 2.5 seconds, a periodic event 7 to 9 seconds, action reordering, a state toggle and reversal, and a variable renamed with value 7. The test removed the variable after a zero-usage check. Native compile and gameplay remain independent gates.
- UI layout buffer SHA-256 matched the edited candidate. Native model and visual verification remain open.

## Live placement timing

The campaign copy SHA-256 was `a813ac5ecb278d9c0cc7f39ad4eaceab0afa9a6362a094ef5c23ddb91f316e5f`. Each pair moved one Barracks from (69.5,21.5) to (69.5,22.5) and back. The final property fingerprint and archive digest matched. No Save was requested.

The guarded build recorded individual move receipts in milliseconds of 3554, 3501, 3665, 3477, 3613 and 3190. The server reported p50 3501 ms and p95 3665 ms. Pair apply times were 7217, 7294 and 6966 ms. An earlier six-move sample reached p50 2866 ms, but another series stopped during planning when the Terrain context changed. Load varied. The 2–3 second target is unconfirmed.

This is a scoped engineering report. It does not certify the full command catalog or authorize a release.

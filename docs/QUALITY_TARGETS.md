# Release candidate verification

See [engineering, client examples and setup](ALPHA22_VALIDATION.md).

The Windows baseline is 7cdddc50, Node 24, seven fresh processes per profile and 30 warm calls each. Collect emitted tool definitions with SC2_BENCH_CONTRACTS=1 and compare all 23 profiles with the same benchmark script. Preserve the existing 646 all-profile commands. A new measurement cannot replace a failed test on a different revision.

| Profile | First response baseline / target (ms) | Baseline p95 (ms) | Peak target (MiB) |
| --- | --- | --- | --- |
| minimal | 814 / 700 | 12.534 | report |
| focused-data | 1352 / 1000 | 21.421 | report |
| workflow | 5389 / 2500 | 21.558 | 280 |
| all | 5227 / 3500 | 19.694 | 360 |

Compare p95 with a paired baseline on the same host, up to 5% slower. For quiet-spillway seed 49073, use one cold and five repeat runs. Target repeat medians of 20 s for planning, 7 s for building and 3 s for a single lighting revision. Check the three stage chain, unchanged components, route and hashes separately. Use the same control corpus of 60 archives, 806400 cells and twelve game runs. The installation tests and all eleven Editor scenarios require separate evidence on the candidate build.

The public release requires affirmative component review and full quality evidence. Treat an unresolved dependency, missing permission or missing acceptance run as a release blocker. The source inventory, the Windows artifact and externally installed components each need their own review. Keep private maps, reports and captures outside Git.

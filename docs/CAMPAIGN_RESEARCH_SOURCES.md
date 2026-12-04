# Campaign generator research sources

Use the source for the specific technique listed below. Installed catalog and
archive readback establish what SC2 exposes on the local game build. An example
from an outside engine describes a design method, not support in Galaxy Editor.

| Source | Application | Local verification |
| --- | --- | --- |
| [Blizzard, Mastering Mapmaking I](https://news.blizzard.com/en-us/article/20097658/mastering-mapmaking-part-one) and [II](https://news.blizzard.com/en-us/article/20521249/mastering-mapmaking-part-two) | Place readable large silhouettes, use supporting detail and consider performance from the player's viewport. | Capture the same camera type in both maps. Review intended landmarks and repeated clutter. |
| [Galaxy Editor tutorials, Terrain Layer](https://s2editor-guides.readthedocs.io/New_Tutorials/02_Terrain_Editor/020_Terrain_Layer/) and [Texture Sets](https://s2editor-guides.readthedocs.io/New_Tutorials/02_Terrain_Editor/030_Texture_Sets/) | Separate native cliff and ramp geometry from terrain objects, mask coverage and lighting. | Reopen the archive, inspect masks and review each transition in the native editor. |
| [Joris Dormans, generating missions and spaces](https://www.pcgworkshop.com/archive/dormans2010adventures.pdf) | Give scenario phases and traversable routes separate representations with explicit bindings. | Validate that each ordered actor event maps to a waypoint on the authored journey. |
| [The Level Design Book, Wayfinding](https://book.leveldesignbook.com/process/blockout/wayfinding) and [David Shaver, blockmesh and lighting](https://media.gdcvault.com/gdc2018/presentations/DShaver_Invisible_Intuition_GDC2018.pdf) | Test whether the approach, entry and objective are readable from the gameplay camera. | Capture native frames without route overlays. Record what a reviewer can identify. |
| [Harvey Smith and Matthias Worch, environmental storytelling](https://www.gdcvault.com/play/1012647/What-Happened-Here-Environmental) | Give workers, surfaces and prop groups a shared purpose within each space. | Tie the approach, working floor and staging stations to the court plan. Review the corresponding native view. |
| [Smith and Whitehead, expressive range](https://expressiveintelligence.github.io/publications/) | Compare variation across seeds using physical layout and route measurements. | Compare packed components on same-seed replay. Inspect metrics and gameplay across new seeds. |
| [Blizzard, SC2 Client Protocol](https://github.com/blizzard/s2client-proto) | Separate static path estimates and actual movement observations. | Run the private game suite when configured and retain the result for the exact archive revision. |
| [W3C, Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color) | Use shapes and labels alongside color in tactical sheets. | Review the export at reduced size and with color cues removed. |

When adding an entry, record its author, the page, the specific technique, and
the evidence that would confirm its applicability in SC2. Keep fixed reference
observations and working camera files in local evidence tied to the archive
hash. The compiler runs against the local catalogs and does not fetch web
pages during planning, building or rendering.

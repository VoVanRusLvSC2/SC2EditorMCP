# Terrain lighting and landscape

## Designing a playable look

Call `lighting.design` with a fresh project ID, an available parent and
unused accent slots. Example for a cool night scene with a warm objective

```json
{
  "id": "DepotNight",
  "parent": "DefaultLight",
  "look": "moonlight",
  "azimuth": 135,
  "elevation": 32,
  "accents": [
    { "region": 1, "tone": "warm", "area": { "type": "circle", "center": { "x": 32, "y": 32 }, "radius": 6 }, "blend": 3 }
  ]
}
```

Pass the returned `operations` to `terrain.plan`. Review the affected tileset,
light ID and painted mask before staging with `terrain.apply`. Existing IDs
and occupied regional slots may affect other areas. Preview before saving.
Choose daylight, overcast, sunset or moonlight. Azimuth runs from +X toward
+Y in degrees. Increase `fillScale` to soften shadows. Accents use warm,
cool or shadow in slots 1–3. The contrast diagnostic compares a flat neutral
surface with and without key light. Check both player colors at gameplay zoom,
especially in shadow. Inherited HDR, fog and cube maps can change the result.

See the [SC2 Lighting Window](https://s2editor-guides.readthedocs.io/New_Tutorials/02_Terrain_Editor/028_Lighting_Window/)
and [Level Design Book on lighting](https://book.leveldesignbook.com/process/lighting).

- `terrain.lighting.inspect`: active tileset, local CTerrain/Lighting, CLight and its states. These dependencies are shown separately: localBinding is not the complete result of inheritance.
- `terrain.lighting.plan`: preset assignment and lighting settings with one plan.
- `terrain.landscape.plan`: Relief/texture generation and optional lighting in one plane on an existing map. Without area automatically selects the physical boundaries of the map; protected cliffs/ramps/holes remain protected.
- `terrain.assets` with `kind:"lighting"`: Search for available CLight through Browse and declared dependencies.

## Example

```json
{"operations":[
  {"op":"lighting.preset","id":"CodexNight","parent":"Agria","ambientColor":[0.12,0.18,0.3],"exposure":1.2,"whitePoint":1.85,"directional":[{"index":"Key","color":[0.65,0.75,1],"direction":[0.4,-0.5,-0.7],"intensity":0.45}]},
  {"op":"lighting.assign","id":"CodexNight"}
]}
```

Parent Agria should be allowed in your card/dependencies. Preset names are not made up. New id with parent isolates changes; editing an existing id affects all of its links. `stateIndex`00 by default 0; supported explicit index and native no index for zero state. AmbientColor and DirectionalLight retain representation as attribute or daughter.

First, `terrain.apply(planId, dryRun:false, stage:true)`, then `terrain.save(transactionId, dryRun:false)`. LightData.xml, TerrainData.xml, GameData Includes, and ComponentList are stored by one group. Source files and dependencies are protected from stale plans, including post-staging changes. The common dependency verification code is still called STALE_WATER_DEPENDENCIES, and is also used by lighting.

XML DSL:

```xml
<TerrainRecipe version="1">
  <LightingPreset id="CodexNight" parent="Agria" ambientColor="0.12,0.18,0.3" exposure="1.2" whitePoint="1.85"/>
  <Lighting id="CodexNight"/>
</TerrainRecipe>
```

Directional settings are available through JSON. The XML recipe supports background and HDR settings. In the GUI, assign an existing preset or specify it for Generate style.

## Regional lighting

Original campaign maps including Lab01, Lab02, Zerus03 and Nova02 store
`LightingMap.tga` alongside the terrain components. The local CASC build
5.0.17.98745 provided 17 examples. Their mask is a top-left-origin BGRA TGA
with four samples per terrain cell on each axis. Coverage uses RGBA weights
for slots 0–3. A fresh mask starts on slot 0. Existing samples outside the
painted selection are preserved. The separate `CLight.LightingRegionMap`
asset reference can point to a shared DDS, as in the stock Space02 and Zerus03
presets.

Use the normal terrain transaction to change the preset and paint a region
in one plan:

```json
{
  "operations": [
    {
      "op": "lighting.preset",
      "id": "CodexNight",
      "parent": "Agria",
      "regions": [{
        "index": 1,
        "useDefault": false,
        "ambientColor": [0.16, 0.28, 0.42],
        "directional": [{"index": "Key", "color": [0.45, 0.64, 0.95], "intensity": 0.75}]
      }]
    },
    {"op": "lighting.assign", "id": "CodexNight"},
    {
      "op": "lighting.region_paint",
      "region": 1,
      "area": {"type": "circle", "center": {"x": 40, "y": 52}, "radius": 18},
      "blend": 4
    }
  ]
}
```

`blend` is the inward feather width in world cells. `strength` defaults to
1 and can be reduced for partial weight. Paint slot 0 to restore base
coverage. Set slot 0 to `useDefault: true` if it should inherit the map-wide
light. Use the actual `CLight` ID as the preset parent. For example,
`CTerrain BelShirEx1` references `CLight BelShir`. Rectangles, polygons and
corridors use the same area geometry as
terrain. `terrain.lighting.inspect` lists the mask dimensions, count of
samples with nonzero weight per slot and local region settings. Counts may
overlap along feathered transitions. Painting a stock-format mask does not
edit referenced DDS assets. Regional paint and regional preset settings
are currently authored through JSON.

Editor 5.0.17.98745 preserved the mask and lighting catalogs through a native
save and disk reopen. A Vulkan viewport comparison with a valid inherited
`BelShir` preset rendered all four color slots on a control texture. A
separate MCP-generated mask rendered feathered circle, rectangle and corridor
boundaries from the same camera as its global-light control. The first
comparison used the tileset ID as the light parent and returned identical
frames. Correcting the parent resolved the difference with the same render
backend and view settings. Game runtime and additional render profiles remain
outside this qualification.

## Confirmation and boundaries

Native map City of Tempest: heightMap tileSet=Citytile, CTerrain Citytile contains Lighting=Agria, LightData.xml contains Agria/AgriaNight/ArcadeCityLight. Fixtures of two directories are included in src/tests/fixtures/lighting-native; the original map is saved without modifications.

Verified Core LightData.xml SC2Mapster/SC2GameData, commit 6dd323aae4209a01f110719a00b4e8f7a88389bc, path mods/core.sc2mod/base.sc2data/GameData/LightData.xml. Confirmed ToDInfoArray, AmbientColor, Param HDRExposure/HDRWhitePoint, DirectionalLight Key/Fill/Back and Color/Direction/ColorMiplier.

Do not change the tileSet in t3Terrain.xml for the sake of lighting: only the corresponding CTerrain/Lighting connection, the remaining fields/unknown elements are saved. A clean map from scratch is not yet supported: you need an extracted map kit or a proven blueprint. Existing commands generate, mountain, valley, plateau, roadter, road, coast, transition, river/lake, create_location allow you to build a landscape in it. River/lake without water-operation form only the relief.

**Terrain does not yet cover the entire editor:** structural creation of cliffs/ramps/pathing, complex body/wave water, full day/night tuning, full fog/sky/postprocess and engine preview remain unsupported. Native unknown data is saved. GUI triggers are excluded; Galaxy scripts remain the next step. SC2Editor launch and game not executed.

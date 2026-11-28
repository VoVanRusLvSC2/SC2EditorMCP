import assert from "node:assert/strict";
import test from "node:test";
import { PlacementDocument } from "../modules/placement/document.js";
import { doodadTintSchema } from "../modules/placement/decorationSchemas.js";

const source = `<PlacedObjects Version="27">
  <ObjectDoodad Id="10" Position="52,60,8" Type="BelShirTree" TintColor='NULL 2.000000'><Flag Index="HeightAbsolute" Value="1"/></ObjectDoodad>
  <ObjectDoodad Id="11" Position="76,60,8" Type="BelShirTree"/>
  <ObjectUnit Id="12" Position="68,20,0" UnitType="Marine" Player="1"/>
</PlacedObjects>`;
const amber = doodadTintSchema.parse({rgb: [240, 75, 35], hdrMultiplier: 1.5});

test("instance tint edits preserve position, existing attribute quotes and other objects", () => {
  const document = new PlacementDocument(source);
  document.apply([{op: "tint", objectId: 10, tint: amber}]);
  assert.equal(document.source, source.replace("NULL 2.000000", "240,75,35 1.500000"));
  document.setTints([{objectId: 10, tint: null}, {objectId: 11, tint: {rgb: null, hdrMultiplier: 2}}]);
  assert.equal(document.source, source.replace(" TintColor='NULL 2.000000'", "")
    .replace('Type="BelShirTree"/>', 'Type="BelShirTree" TintColor="NULL 2.000000"/>'));
});

test("a tint batch validates all targets and channels before modifying source", () => {
  const doc = new PlacementDocument(source);
  for (const assignment of [
    {objectId: 12, tint: amber},
    {objectId: 99, tint: amber},
    {objectId: 11, tint: amber},
    {objectId: 10, tint: {...amber, hdrMultiplier: -1}},
  ]) {
    assert.throws(() => doc.setTints([{objectId: 11, tint: amber}, assignment]));
    assert.equal(doc.source, source);
  }
  assert.throws(() => doodadTintSchema.parse({rgb: [256,0,0]}));
  assert.throws(() => doodadTintSchema.parse({rgb: [1.5,0,0]}));
  assert.throws(() => doodadTintSchema.parse({rgb: null, hdrMultiplier: Infinity}));
});

test("new doodads can carry tint at creation while units retain their own color model", () => {
  const doc = PlacementDocument.create();
  const options = {catalogId: "BelShirTree", position: {x: 76, y: 60, z: 8}, tint: amber};
  const id = doc.add({...options, kind: "Doodad"});
  assert.equal(doc.list().find(object => object.id === id)?.attributes.TintColor, "240,75,35 1.500000");
  assert.throws(() => doc.add({...options, kind: "Unit"}), /DOODAD_TINT_REQUIRES_DOODAD/);
});

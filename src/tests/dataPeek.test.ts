import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../core/workspace.js";
import test from 'node:test';import assert from 'node:assert/strict';import {compactDataContext} from '../modules/data/peek.js';import {DataWorkspace} from '../modules/data/workspace.js';
test('cheap Data view removes source spans but preserves unknown values and provenance',()=>{const context={objects:[{id:'A',ctype:'CUnit',domain:'Unit',file:'Units.xml',layer:'workspace',raw:'expensive',effective:{fields:{LifeMax:{value:'600',declaredBy:'A',file:'Units.xml',status:'resolved'},Long:{value:'x'.repeat(2000),status:'resolved'},Speed:{status:'unknown',reason:'LAYER_CONFLICT'}},fieldPagination:{truncated:false},unresolvedParents:['Base'],issues:[]}}],pagination:{total:1},coverageIssues:[]} as unknown as Awaited<ReturnType<DataWorkspace['context']>>;const out=compactDataContext(context,true);assert.ok(!JSON.stringify(out).includes('expensive'));assert.ok(JSON.stringify(out).includes('LAYER_CONFLICT'));assert.ok(JSON.stringify(out).includes('600'));assert.ok(!JSON.stringify(out).includes('x'.repeat(513)));assert.ok(JSON.stringify(out).includes('valueTruncated')); const list=compactDataContext(context,false);assert.ok(!JSON.stringify(list).includes('LifeMax'));});

test("peek preserves pagination and inherited field evidence for a scoped catalog", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "data-peek-parity-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "Base.SC2Data/GameData");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "UnitData.xml"), '<Catalog><CUnit id="Parent"><LifeMax value="600"/></CUnit><CUnit id="Child" parent="Parent"><Speed value="2"/></CUnit></Catalog>');
  await fs.writeFile(path.join(root, "Base.SC2Data/GameData.xml"), '<Includes><Catalog path="GameData/UnitData.xml"/></Includes>');
  const workspace = new Workspace(root);
  const read = workspace.readRaw.bind(workspace);
  let unitReads = 0;
  workspace.readRaw = async (file, includeDraft) => {
    if (file === "Base.SC2Data/GameData/UnitData.xml") unitReads++;
    return read(file, includeDraft);
  };
  const data = new DataWorkspace(workspace);
  const query = { text: "Child", domains: ["Unit"], includeDependencies: false, limit: 1 };
  for (const fields of [[], ["LifeMax", "Speed"]]) {
    const full = await data.context({ ...query, fields, includeInherited: !!fields.length, includeReferences: false });
    const compact = compactDataContext(full, !!fields.length);
    unitReads = 0;
    assert.deepEqual(await data.peek({ ...query, fields }), compact);
    assert.equal(unitReads, 1, "activation reuses the already-read catalog");
    if (fields.length) {
      assert.match(JSON.stringify(compact), /"value":"600","declaredBy":"Parent"/);
      assert.match(JSON.stringify(compact), /"value":"2"/);
    }
  }
});

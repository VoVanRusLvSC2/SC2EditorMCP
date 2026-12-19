import { strict as assert } from "node:assert";
import test from "node:test";
import { CatalogSession } from "../modules/data/catalogSession.js";
import { dependencyFile } from "../integrations/encounter.js";

test("Sparse card requests verify the configured catalog or report unavailable private input", async (t) => {
  const session = new CatalogSession();
  t.after(() => session.close());
  const xml =
    '<Catalog><CUnit id="Warden"><CardLayouts index="0"><LayoutButtons index="13" Face="Pulse" Type="AbilCmd" AbilCmd="Pulse,Execute" Row="2" Column="3"/></CardLayouts></CUnit><CButton id="Pulse"/></Catalog>';
  const input = {
    documents: [{ file: "UnitData.xml", layer: "workspace", xml }],
    domain: "Unit",
    id: "Warden",
    mode: "card" as const,
    complete: false,
    locale: "enUS",
  };
  const result = await session.request("one", input);
  const dependency = dependencyFile("modkit.cjs").state;
  if (
    dependency === "missing" &&
    process.env.SC2_MCP_PUBLIC_OFFLINE === "1" &&
    process.env.SC2_MCP_REQUIRE_ALL !== "1"
  ) {
    assert.equal(result.state, "missing");
    assert.equal(result.card, undefined);
    const retry = await session.request("one", input);
    assert.equal(retry.state, "missing");
    assert.equal(retry.cache, "cold");
    return;
  }
  assert.equal(dependency, "ready");
  assert.equal(result.state, "ready");
  const { commandCards } = result.card as {
    commandCards: { buttons: { id: string; row: number; col: number }[] }[];
  };
  assert.deepEqual(
    commandCards.flatMap((c) => c.buttons.map((b) => [b.id, b.row, b.col])),
    [["Pulse", 2, 3]],
  );
  assert.equal((await session.request("one", input)).cache, "result");
  const graph = await session.request("one", {
    ...input,
    mode: "graph",
    domain: "Button",
    id: "Pulse",
  });
  assert.equal(graph.state, "ready");
  assert.equal(graph.cache, "catalog");
  assert.equal(input.documents[0].xml, xml);
});

import assert from "node:assert/strict";
import test from "node:test";
import { matchesResultDialog } from "../modules/testing/visualVictory.js";

test("the native result must appear with the controls for its dialog", () => {
  const playing = ["Menu"];
  const defeat = ["DEFEAT!", "Load", "Rewind"];
  const victory = ["VICTORY!", "Score Screen", "Return to Game"];
  assert.ok(matchesResultDialog("Defeat", playing, defeat));
  assert.ok(matchesResultDialog("Victory", playing, victory));
  assert.equal(matchesResultDialog("Victory", playing, ["Victory", "Load", "Rewind"]), false);
  assert.equal(matchesResultDialog("Defeat", playing, ["Defeat", "Load"]), false);
  assert.equal(matchesResultDialog("Defeat", defeat, defeat), false);
  assert.equal(matchesResultDialog("Defeat", [], defeat), false);
  assert.equal(matchesResultDialog("Victory", ["  ", "..."], victory), false);
  assert.equal(matchesResultDialog("Victory", ["Main Objectives", "Menu"], victory), true);
  assert.equal(matchesResultDialog("Victory", ["Main Objectives", "VICTORY!"], victory), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readSc2Fxa } from "../modules/cutscenePreview/fxa.js";

// Small compiled graph with a single named group and no animation payload.
function fixture(version: number) {
  function word(value: number) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  }
  function text(value: string) {
    return Buffer.concat([word(value.length), Buffer.from(value)]);
  }
  return Buffer.concat([
    Buffer.from("FACE"),
    word(version),
    word(222),
    Buffer.from("SC2\0"),
    text("test"),
    text("probe"),
    word(0),
    Buffer.alloc(2),
    word(1),
    word(0),
    word(1),
    text("FxCompiledFaceGraph"),
    Buffer.alloc(2),
    word(1),
    text("Default"),
    word(0),
    word(0),
    word(0),
    word(0),
    word(0),
    word(0),
    word(0),
    word(0),
    word(0),
    word(0),
  ]);
}

test("compiled SC2 FACE graphs consume complete archives for each supported revision", () => {
  for (const version of [1730, 1731, 1740]) {
    const bytes = fixture(version);
    const result = readSc2Fxa(bytes);
    assert.equal(result.version, version);
    assert.equal(result.decodedBytes, bytes.length);
    assert.equal(result.project, "probe");
    assert.equal(result.parity, false);
    assert.throws(() => readSc2Fxa(bytes.subarray(0, -1)), /FXA_TRUNCATED/);
    assert.throws(() => readSc2Fxa(Buffer.concat([bytes, Buffer.alloc(1)])), /FXA_TRAILING_BYTES/);
  }
  assert.throws(() => readSc2Fxa(fixture(1729)), /FXA_VERSION_UNSUPPORTED/);
  const wrongProduct = fixture(1730);
  wrongProduct.write("BAD", 12);
  assert.throws(() => readSc2Fxa(wrongProduct), /FXA_PRODUCT_UNSUPPORTED/);
});

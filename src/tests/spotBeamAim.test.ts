import assert from "node:assert/strict";
import test from "node:test";
import { readM3SpotBeams } from "../modules/assets/spotBeams.js";
import { aimedLightPoses } from "../modules/placement/aimDecorLight.js";

function fixture() {
  const light = 32,
    bind = 256,
    index = 320;
  const m3 = Buffer.alloc(index + 2 * 16);
  m3.write("43DM");
  m3.writeUInt32LE(index, 4);
  m3.writeUInt32LE(2, 8);
  for (const [i, tag, offset, version] of [
    [0, "ETIL", light, 7],
    [1, "FERI", bind, 0],
  ] as const) {
    const entry = index + i * 16;
    m3.write(tag, entry);
    m3.writeUInt32LE(offset, entry + 4);
    m3.writeUInt32LE(1, entry + 8);
    m3.writeUInt32LE(version, entry + 12);
  }
  const q = Math.SQRT1_2;
  [1, 0, 0, 0, 0, q, q, 0, 0, -q, q, 0, 0, 2 * q, -2 * q, 1].forEach((v, i) =>
    m3.writeFloatLE(v, bind + i * 4),
  );
  m3.writeUInt16LE(2, light);
  m3.writeUInt32LE(8, light + 4);
  return m3;
}

test("spots use their bind bone ray and require an opaque spotlight record", () => {
  const m3 = fixture();
  const [beam] = readM3SpotBeams(m3);
  assert.ok(Math.abs(beam.origin[2] - 2) < 0.00001);
  assert.ok(Math.abs(beam.direction[1] / beam.direction[2] - 1) < 0.00001);
  m3.writeUInt16LE(1, 32); // point light
  assert.deepEqual(readM3SpotBeams(m3), []);
});

test("aiming rotates authored -Y light forward and moves the pivot back by the beam throw", () => {
  const surface = {
    waterCoverageKnown: true,
    sampleGround: () => ({ height: 5, slope: 0, mask: 1 }),
  };
  const beams = readM3SpotBeams(fixture());
  const target = { x: 10, y: 10 },
    near = { x: 9.5, y: 10 };
  const [pose] = aimedLightPoses({ target, maxShift: 3 }, near, beams, 1, surface);
  assert.ok(Math.abs(pose.rotation - Math.PI / 2) < 0.00001);
  assert.ok(Math.abs(pose.position.x - 8) < 0.00001);
  assert.ok(Math.abs(pose.position.y - 10) < 0.00001);
  assert.throws(
    () => aimedLightPoses({ target, maxShift: 1 }, near, beams, 1, surface),
    /OUT_OF_REACH/,
  );
});

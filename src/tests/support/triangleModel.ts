// Minimal three-vertex fixture with no stock game content.
export function m3() {
  const b = Buffer.alloc(600),
    sections = [
      ["MODL", 24, 1, 23],
      ["U8__", 160, 96, 0],
      ["DIV_", 256, 1, 2],
      ["U16_", 308, 3, 0],
      ["REGN", 320, 1, 3],
    ] as const;
  const tag = (s: string, at: number) => b.write(s.split("").reverse().join(""), at);
  tag("MD34", 0);
  b.writeUInt32LE(512, 4);
  b.writeUInt32LE(sections.length, 8);
  const ref = (at: number, n: number, index: number) => {
    b.writeUInt32LE(n, at);
    b.writeUInt32LE(index, at + 4);
  };
  ref(12, 1, 0);
  b.writeUInt32LE(0x182007d, 120);
  ref(124, 96, 1);
  ref(136, 1, 2);
  ref(256, 3, 3);
  ref(268, 1, 4);
  b.writeFloatLE(1, 160 + 32);
  b.writeFloatLE(1, 160 + 64 + 4);
  b.writeUInt16LE(1, 310);
  b.writeUInt16LE(2, 312);
  b.writeUInt32LE(3, 332);
  b.writeUInt32LE(3, 340);
  sections.forEach(([s, off, n, v], i) => {
    const at = 512 + i * 16;
    tag(s, at);
    b.writeUInt32LE(off, at + 4);
    b.writeUInt32LE(n, at + 8);
    b.writeUInt32LE(v, at + 12);
  });
  return b;
}

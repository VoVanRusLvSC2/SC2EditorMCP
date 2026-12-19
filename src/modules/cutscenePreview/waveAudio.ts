/** Decode standard IMA/DVI ADPCM WAVE into PCM16 for browser WebAudio.
 * Native CASC bytes are retained; only the embedded preview copy is transcoded. */
export function prepareWaveAudio(bytes: Buffer) {
  if (
    bytes.length < 12 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WAVE"
  )
    throw new Error("WAVE_HEADER");
  let fmt: Buffer | undefined, data: Buffer | undefined, fact: number | undefined;
  for (let at = 12; at + 8 <= bytes.length;) {
    const n = bytes.readUInt32LE(at + 4),
      tag = bytes.toString("ascii", at, at + 4);
    if (at + 8 + n > bytes.length) throw new Error("WAVE_CHUNK_BOUNDS");
    if (tag === "fmt ") fmt = bytes.subarray(at + 8, at + 8 + n);
    if (tag === "data") data = bytes.subarray(at + 8, at + 8 + n);
    if (tag === "fact" && n >= 4) fact = bytes.readUInt32LE(at + 8);
    at += 8 + n + (n & 1);
  }
  if (!fmt || fmt.length < 16 || !data) throw new Error("WAVE_FORMAT");
  const format = fmt.readUInt16LE(0),
    channels = fmt.readUInt16LE(2),
    sampleRate = fmt.readUInt32LE(4),
    block = fmt.readUInt16LE(12);
  if (format !== 17) return { bytes, sourceFormat: "wave-" + format };
  if (
    fmt.length < 20 ||
    channels < 1 ||
    channels > 2 ||
    sampleRate < 8000 ||
    sampleRate > 192000 ||
    fmt.readUInt16LE(14) !== 4 ||
    block < 4 * channels ||
    block > 65536
  )
    throw new Error("IMA_WAVE_FORMAT");
  const samples = fmt.readUInt16LE(18);
  if (samples !== 1 + ((block - 4 * channels) * 2) / channels) throw new Error("IMA_WAVE_BLOCK_SIZE");
  const maxFrames = Math.ceil(data.length / block) * samples;
  if (maxFrames * channels > 16 * 1024 * 1024) throw new Error("IMA_WAVE_DECODE_BUDGET");
  const steps = [
      7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88,
      97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
      724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660,
      4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
      18500, 20350, 22385, 24623, 27086, 29794, 32767,
    ],
    adjust = [-1, -1, -1, -1, 2, 4, 6, 8];
  const pcm = Buffer.alloc(maxFrames * channels * 2);
  let frames = 0;
  for (let at = 0; at < data.length; at += block) {
    const end = Math.min(data.length, at + block);
    if (end - at < channels * 4) throw new Error("IMA_WAVE_BLOCK_TRUNCATED");
    const values: number[][] = [],
      predicted: number[] = [],
      indices: number[] = [];
    for (let c = 0; c < channels; c++) {
      predicted[c] = data.readInt16LE(at + c * 4);
      indices[c] = data[at + c * 4 + 2];
      if (indices[c] > 88) throw new Error("IMA_WAVE_INDEX");
      values[c] = [predicted[c]];
    }
    const decode = (n: number, c: number) => {
      const step = steps[indices[c]];
      let delta = step >> 3;
      if (n & 1) delta += step >> 2;
      if (n & 2) delta += step >> 1;
      if (n & 4) delta += step;
      predicted[c] = Math.max(-32768, Math.min(32767, predicted[c] + (n & 8 ? -delta : delta)));
      indices[c] = Math.max(0, Math.min(88, indices[c] + adjust[n & 7]));
      values[c].push(predicted[c]);
    };
    for (let pos = at + channels * 4; pos < end;) {
      for (let c = 0; c < channels; c++)
        for (let i = 0; i < 4 && pos < end; i++) {
          const v = data[pos++];
          decode(v & 15, c);
          decode(v >> 4, c);
        }
    }
    const n = Math.min(...values.map((v) => v.length));
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < channels; c++) pcm.writeInt16LE(values[c][i], (frames * channels + c) * 2);
      frames++;
    }
  }
  if (fact !== undefined) {
    if (fact > frames) throw new Error("IMA_WAVE_FACT");
    frames = fact;
  }
  const length = frames * channels * 2,
    out = Buffer.alloc(44 + length);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + length, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * channels * 2, 28);
  out.writeUInt16LE(channels * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(length, 40);
  pcm.copy(out, 44, 0, length);
  return { bytes: out, sourceFormat: "wave-ima-adpcm", duration: frames / sampleRate };
}

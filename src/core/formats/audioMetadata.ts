export interface AudioMetadata {
  channels: number;
  sampleRate: number;
  frames: number;
  duration: number;
}
/** Header/granule preflight: bounds decoded memory before WebAudio allocates it. */
export function readAudioMetadata(bytes: Buffer): AudioMetadata | undefined {
  if (bytes.toString("ascii", 0, 4) === "OggS") {
    let at = 0,
      serial: number | undefined,
      channels = 0,
      sampleRate = 0,
      frames = 0,
      first: Buffer | undefined;
    while (at + 27 <= bytes.length) {
      if (bytes.toString("ascii", at, at + 4) !== "OggS" || bytes[at + 4] !== 0)
        throw new Error("OGG_PAGE_HEADER");
      const count = bytes[at + 26];
      if (at + 27 + count > bytes.length) throw new Error("OGG_PAGE_BOUNDS");
      let n = 0;
      for (let i = 0; i < count; i++) n += bytes[at + 27 + i];
      const begin = at + 27 + count,
        end = begin + n;
      if (end > bytes.length) throw new Error("OGG_PAGE_BOUNDS");
      const stream = bytes.readUInt32LE(at + 14);
      serial ??= stream;
      if (stream !== serial) throw new Error("OGG_CHAINED_STREAM_UNSUPPORTED");
      first ??= bytes.subarray(begin, end);
      const granule = bytes.readBigUInt64LE(at + 6);
      if (granule !== 0xffffffffffffffffn) {
        if (granule > 1000000000n) throw new Error("AUDIO_FRAME_BUDGET");
        frames = Math.max(frames, Number(granule));
      }
      at = end;
    }
    if (at !== bytes.length) throw new Error("OGG_TRAILING_BYTES");
    if (first?.toString("ascii", 1, 7) === "vorbis" && first.length >= 16) {
      channels = first[11];
      sampleRate = first.readUInt32LE(12);
    } else if (first?.toString("ascii", 0, 8) === "OpusHead" && first.length >= 19) {
      channels = first[9];
      sampleRate = 48000;
      frames = Math.max(0, frames - first.readUInt16LE(10));
    }
    if (!channels || channels > 8 || sampleRate < 8000 || sampleRate > 192000) return undefined;
    return { channels, sampleRate, frames, duration: frames / sampleRate };
  }
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") {
    let fmt: Buffer | undefined,
      size = 0;
    for (let at = 12; at + 8 <= bytes.length;) {
      const n = bytes.readUInt32LE(at + 4);
      if (at + 8 + n > bytes.length) throw new Error("WAVE_CHUNK_BOUNDS");
      const tag = bytes.toString("ascii", at, at + 4);
      if (tag === "fmt ") fmt = bytes.subarray(at + 8, at + 8 + n);
      if (tag === "data") size = n;
      at += 8 + n + (n & 1);
    }
    if (!fmt || fmt.length < 16 || ![1, 3].includes(fmt.readUInt16LE(0))) return undefined;
    const channels = fmt.readUInt16LE(2),
      sampleRate = fmt.readUInt32LE(4),
      block = fmt.readUInt16LE(12);
    if (!block || !channels || channels > 8 || sampleRate < 8000 || sampleRate > 192000)
      return undefined;
    const frames = Math.floor(size / block);
    return { channels, sampleRate, frames, duration: frames / sampleRate };
  }
  return undefined;
}

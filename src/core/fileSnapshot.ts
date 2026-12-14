/** Bytes and existence must be captured together. A missing file differs from an empty file. */
export interface FileSnapshot {
  bytes: Buffer;
  exists: boolean;
}

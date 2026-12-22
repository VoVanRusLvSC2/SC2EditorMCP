/** MPQ component identity ignores path casing and separator spelling. */
export function componentHashes(entries: Record<string, string>) {
  const values = new Map<string, string>();
  const key = (name: string) => name.replaceAll("\\", "/").toLowerCase();
  for (const [name, hash] of Object.entries(entries)) {
    const id = key(name);
    if (values.has(id)) throw Error("AMBIGUOUS_ARCHIVE_COMPONENT: " + name);
    values.set(id, hash);
  }
  return { size: values.size, get: (name: string) => values.get(key(name)) };
}

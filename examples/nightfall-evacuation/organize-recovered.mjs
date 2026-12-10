import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const item = (type, id) => '<Item Type="' + type + '" Id="' + id + '"/>';
const keyOf = (node) => node.attrs.Type + ':' + node.attrs.Id;

export function organizeRecovered(xml, parsed, assignments, rootOrder) {
  const { nodes } = parsed;
  assert(!parsed.diagnostics.some((row) => row.severity === 'error'));
  const scope = nodes.find((node) => node.tag === 'TriggerData' && node.parentId === null);
  const top = scope.childIds.map((id) => nodes[id]);
  const root = top.find((node) => node.tag === 'Root');
  assert(root && !root.selfClosing, 'Recovered map has no GUI root.');
  const elements = top.filter((node) => node.tag === 'Element');
  const byKey = new Map(elements.map((node) => [keyOf(node), node]));
  const used = new Set(elements.map((node) => node.attrs.Id));
  assert.equal(byKey.size, elements.length, 'Duplicate recovered GUI element.');

  const categories = new Map();
  for (const { type, id, folder } of assignments) {
    let path = '';
    let parent;
    for (const name of folder.split('/')) {
      assert(/^[A-Z][A-Z0-9_]*(?:[ -][A-Z0-9_]+)*$/i.test(name), 'Invalid folder name ' + name);
      path = path ? path + '/' + name : name;
      if (!categories.has(path)) {
        let salt = 0;
        let categoryId;
        do {
          categoryId = createHash('sha256').update(':' + path + ':' + salt++)
            .digest('hex').slice(0, 8).toUpperCase();
        } while (used.has(categoryId));
        used.add(categoryId);
        const category = { path, id: categoryId, name, folders: [], members: [] };
        categories.set(path, category);
        if (parent) parent.folders.push(item('Category', categoryId));
      }
      parent = categories.get(path);
    }
    assert(byKey.has(type + ':' + id), 'Missing GUI element ' + type + ':' + id);
    parent.members.push(item(type, id));
  }

  // Recovery creates flat or empty buckets before this map supplies its hierarchy.
  // Verify that all their executable items have an assigned destination before replacing them.
  const pending = new Set(assignments.map(({ type, id }) => type + ':' + id));
  assert.equal(pending.size, assignments.length);
  const rootSlots = [];
  const edits = [];
  for (const ref of root.childIds.map((id) => nodes[id])) {
    if (ref.tag !== 'Item') continue;
    if (ref.attrs.Type !== 'Category') {
      assert(!pending.has(keyOf(ref)), 'An assigned element was recovered outside the category buckets.');
      continue;
    }
    const category = byKey.get(keyOf(ref));
    assert(category, 'Missing category on the recovered root.');
    const members = category.childIds.map((id) => nodes[id]).filter((node) => node.tag === 'Item');
    for (const member of members) {
      assert(pending.delete(keyOf(member)), 'Unmapped or duplicated item in a recovered bucket: ' + keyOf(member));
    }
    rootSlots.push(ref);
    edits.push({ start: category.start, end: category.end, text: '' });
  }
  assert.equal(pending.size, 0, 'Recovered GUI has unowned assignments.');

  const roots = rootOrder.map((folder) => {
    assert(categories.has(folder), 'Folder is missing from the root order: ' + folder);
    return item('Category', categories.get(folder).id);
  });
  const all = [...categories.values()];
  assert.equal(all.filter(({ path }) => !path.includes('/')).length, roots.length, 'Unexpected root folder.');
  for (const [index, slot] of rootSlots.entries()) {
    edits.push({ start: slot.start, end: slot.end, text: roots[index] ?? '' });
  }
  edits.push({ start: root.endTagStart, end: root.endTagStart, text: roots.slice(rootSlots.length).join('') });
  const definitions = all.map(({ name, id, folders, members }) =>
    '<Element Type="Category" Id="' + id + '"><Identifier>' + name + '</Identifier>'
    + folders.join('') + members.join('') + '</Element>');
  edits.push({ start: scope.endTagStart, end: scope.endTagStart, text: definitions.join('') });
  let edited = '';
  let cursor = 0;
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    assert(start >= cursor, 'Overlapping category edits.');
    edited += xml.slice(cursor, start) + text;
    cursor = end;
  }
  const folders = all.map(({ path, id }) => ({ path, id }));
  const names = all.map(({ id, name }) => ({ key: 'Category/Name/' + id, value: name }));
  return { xml: edited + xml.slice(cursor), folders, names };
}

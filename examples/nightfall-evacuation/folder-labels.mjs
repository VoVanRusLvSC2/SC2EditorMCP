import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const folderPalette = [
  { section: 'MAIN', name: 'Mission Setup', color: [24, 91, 169] },
  { section: 'GAMEPLAY', name: 'Stage Mechanics', color: [22, 120, 77] },
  { section: 'OBJECTIVE', name: 'Mission Objectives', color: [170, 75, 0] },
  { section: 'CINEMATIC', name: 'Camera and Story', color: [118, 60, 147] },
  { section: 'FUNCTIONS', name: 'Reusable Functions', color: [170, 36, 71] },
];

export function labelRootFolders(xml, parsed) {
  const { nodes } = parsed;
  assert(!parsed.diagnostics.some((entry) => entry.severity === 'error'));
  const scope = nodes.find((node) => node.tag === 'TriggerData' && node.parentId === null);
  const elements = scope.childIds.map((id) => nodes[id]);
  const root = elements.find((node) => node.tag === 'Root');
  assert(root && !root.selfClosing, 'A populated map trigger root is required.');
  const categoryIds = new Set(root.childIds.map((id) => nodes[id])
    .filter((node) => node.tag === 'Item' && node.attrs.Type === 'Category')
    .map((node) => node.attrs.Id));
  const categories = new Map();
  for (const element of elements) {
    if (element.tag !== 'Element' || element.attrs.Type !== 'Category' || !categoryIds.has(element.attrs.Id)) continue;
    const children = element.childIds.map((id) => nodes[id]);
    const identifier = children.find((node) => node.tag === 'Identifier');
    if (identifier) {
      const name = xml.slice(identifier.startTagEnd, identifier.endTagStart);
      categories.set(name, { element, children });
    }
  }
  const used = new Set(elements.filter((node) => node.tag === 'Element').map((node) => node.attrs.Id));
  const edits = [];
  const items = [];
  const definitions = [];
  const names = [];
  const metadata = [];
  for (const { section, name, color } of folderPalette) {
    const folder = categories.get(section);
    assert(folder, 'Missing category for label ' + section);
    assert(!folder.children.some((node) => node.tag === 'Label'), 'Category already has a label: ' + section);
    let counter = 0;
    let id;
    do {
      id = createHash('sha256').update('NightfallEvacuation:category:' + section + ':' + counter++)
        .digest('hex').slice(0, 8).toUpperCase();
    } while (used.has(id));
    used.add(id);
    const anchor = folder.children.find((node) => node.tag === 'Item')?.start ?? folder.element.endTagStart;
    edits.push({ anchor, text: '<Label Type="Label" Id="' + id + '"/>' });
    items.push('<Item Type="Label" Id="' + id + '"/>');
    definitions.push('<Element Type="Label" Id="' + id + '"><Color>' + [255, ...color].join(',')
      + '</Color></Element>');
    names.push({ key: 'Label/Name/' + id, value: name });
    metadata.push({ section, name, id, rgb: color });
  }
  edits.push({ anchor: root.endTagStart, text: items.join('') });
  edits.push({ anchor: scope.endTagStart, text: definitions.join('') });
  const labeled = edits.sort((a, b) => b.anchor - a.anchor)
    .reduce((text, edit) => text.slice(0, edit.anchor) + edit.text + text.slice(edit.anchor), xml);
  return { xml: labeled, names, metadata };
}

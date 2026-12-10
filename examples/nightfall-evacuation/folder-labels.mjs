import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const stockIcon = (name) => 'Assets\\Textures\\ui-editoricon-triggercategories_' + name + '.dds';

export const folderPalette = [
  { section: 'MAIN', name: 'Mission Setup', color: [24, 91, 169], icon: stockIcon('general') },
  { section: 'GAMEPLAY', name: 'Stage Mechanics', color: [22, 120, 77], icon: stockIcon('melee') },
  { section: 'OBJECTIVE', name: 'Mission Objectives', color: [170, 75, 0], icon: stockIcon('objective') },
  { section: 'CINEMATIC', name: 'Camera and Story', color: [163, 112, 0], icon: stockIcon('cinematics') },
  { section: 'FUNCTIONS', name: 'Reusable Functions', color: [170, 36, 71], icon: stockIcon('function') },
];

export function labelFolders(xml, parsed) {
  const { nodes } = parsed;
  assert(!parsed.diagnostics.some((entry) => entry.severity === 'error'));
  const scope = nodes.find((node) => node.tag === 'TriggerData' && node.parentId === null);
  const elements = scope.childIds.map((id) => nodes[id]);
  const root = elements.find((node) => node.tag === 'Root');
  assert(root && !root.selfClosing, 'A populated map trigger root is required.');
  const categoryIds = new Set(root.childIds.map((id) => nodes[id])
    .filter((node) => node.tag === 'Item' && node.attrs.Type === 'Category')
    .map((node) => node.attrs.Id));
  const categoriesById = new Map();
  const rootCategories = new Map();
  for (const element of elements) {
    if (element.tag !== 'Element' || element.attrs.Type !== 'Category') continue;
    const children = element.childIds.map((id) => nodes[id]);
    const folder = { element, children };
    categoriesById.set(element.attrs.Id, folder);
    if (!categoryIds.has(element.attrs.Id)) continue;
    const identifier = children.find((node) => node.tag === 'Identifier');
    if (identifier) {
      const name = xml.slice(identifier.startTagEnd, identifier.endTagStart);
      rootCategories.set(name, folder);
    }
  }
  const used = new Set(elements.filter((node) => node.tag === 'Element').map((node) => node.attrs.Id));
  const edits = [];
  const items = [];
  const definitions = [];
  const names = [];
  const metadata = [];
  const inherited = [];
  const visited = new Set();

  function makeLabel(key, name, color, icon) {
    let counter = 0;
    let id;
    do {
      id = createHash('sha256').update('NightfallEvacuation:category:' + key + ':' + counter++)
        .digest('hex').slice(0, 8).toUpperCase();
    } while (used.has(id));
    used.add(id);
    items.push('<Item Type="Label" Id="' + id + '"/>');
    definitions.push('<Element Type="Label" Id="' + id + '"><Color>' + [255, ...color].join(',')
      + '</Color><Icon>' + icon + '</Icon></Element>');
    names.push({ key: 'Label/Name/' + id, value: name });
    return { name, id, rgb: color, icon };
  }

  function applyLabel(folder, id) {
    assert(!folder.children.some((node) => node.tag === 'Label'), 'Category already has a label: ' + folder.element.attrs.Id);
    const anchor = folder.children.find((node) => node.tag === 'Item')?.start ?? folder.element.endTagStart;
    edits.push({ anchor, text: '<Label Type="Label" Id="' + id + '"/>' });
  }

  function collectDescendants(folder) {
    const id = folder.element.attrs.Id;
    assert(!visited.has(id), 'Category is referenced more than once: ' + id);
    visited.add(id);
    const descendants = [];
    for (const node of folder.children) {
      if (node.tag !== 'Item' || node.attrs.Type !== 'Category' || node.attrs.Library) continue;
      const child = categoriesById.get(node.attrs.Id);
      assert(child, 'Missing nested category ' + node.attrs.Id);
      descendants.push(child, ...collectDescendants(child));
    }
    return descendants;
  }

  for (const { section, name, color, icon } of folderPalette) {
    const folder = rootCategories.get(section);
    assert(folder, 'Missing category for label ' + section);
    const label = makeLabel(section, name, color, icon);
    metadata.push({ section, ...label });
    applyLabel(folder, label.id);

    const descendants = collectDescendants(folder);
    if (!descendants.length) continue;
    const neutral = [58, 65, 75];
    const muted = color.map((channel, index) => Math.round(channel * 0.75 + neutral[index] * 0.25));
    const childLabel = makeLabel(section + ':folders', name + ' Folders', muted, stockIcon('folder'));
    for (const child of descendants) applyLabel(child, childLabel.id);
    inherited.push({ section, ...childLabel, count: descendants.length });
  }
  edits.push({ anchor: root.endTagStart, text: items.join('') });
  edits.push({ anchor: scope.endTagStart, text: definitions.join('') });
  const labeled = edits.sort((a, b) => b.anchor - a.anchor)
    .reduce((text, edit) => text.slice(0, edit.anchor) + edit.text + text.slice(edit.anchor), xml);
  return { xml: labeled, names, metadata, inherited };
}

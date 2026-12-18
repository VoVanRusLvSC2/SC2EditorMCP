// Bounded original module views. Tree handles are UI snapshot identities only.
struct ModuleTreeView {
  std::wstring json, hash;
  bool selectionChanged = false;
};
// One bounded, forward-only read per UI thread. No row survives into a new
// read operation. Non-paged callers never allocate the continuation.
struct TreeContinuation {
  HWND root{}, tree{};
  ULONGLONG started = 0;
  std::wstring token, hash;
  int id = 0, count = 0, next = 0;
  size_t characters = 0;
  std::vector<std::wstring> rows;
  // Selection is not part of the public graph fingerprint. Compare it
  // separately so callers can still use the graph hash across selection edits.
  std::vector<unsigned char> selected;

  void append(std::wstring row) {
    characters += row.size();
    if (characters <= 6 * 1024 * 1024)
      rows.push_back(std::move(row));
  }

  ModuleTreeView page(int offset) {
    std::wstring items = L"[";
    while (next < count && next - offset < 128) {
      const auto &row = rows[next];
      if (items.size() + row.size() > 24000) break;
      if (next != offset) items += L",";
      items += row;
      ++next;
    }
    return {L"{\"id\":" + std::to_wstring(id) + L",\"count\":" + std::to_wstring(count) +
            L",\"total\":" + std::to_wstring(count) + L",\"offset\":" + std::to_wstring(offset) +
            L",\"fingerprint\":" + Quote(hash) + L",\"truncated\":false,\"items\":" + items + L"]}", hash};
  }
};

static ModuleTreeView ModuleTree(HWND tree, bool rootsOnly = false, int offset = 0,
                                 bool paged = false, size_t pageCharacters = 24000,
                                 TreeContinuation *capture = nullptr, bool hashOnly = false,
                                 const TreeContinuation *verify = nullptr) {
  struct Node {
    HTREEITEM item, parent;
    int depth;
  };
  int count = int(SendMessageW(tree, TVM_GETCOUNT, 0, 0));
  if (count < 0 || count > 100000)
    return {};
  std::vector<Node> pending;
  std::unordered_set<HTREEITEM> seen;
  auto first = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  if (first)
    pending.push_back({first, nullptr, 0});
  std::wstring items = L"[",
               source = (rootsOnly ? L"roots:" : L"tree:") + std::to_wstring(GetDlgCtrlID(tree));
  bool incomplete = false, pageFull = false;
  int emitted = 0;
  while (!pending.empty() && seen.size() < 8192) {
    auto node = pending.back();
    pending.pop_back();
    if (!seen.insert(node.item).second)
      return {};
    wchar_t text[512]{};
    TVITEMW item{};
    item.mask = TVIF_TEXT | TVIF_STATE;
    item.hItem = node.item;
    item.pszText = text;
    item.cchTextMax = 512;
    item.stateMask = TVIS_SELECTED | TVIS_STATEIMAGEMASK;
    if (!SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)))
      return {};
    const bool selected = (item.state & TVIS_SELECTED) != 0;
    if (capture) capture->selected.push_back(selected);
    if (verify && (seen.size() > verify->selected.size() ||
                   selected != (verify->selected[seen.size() - 1] != 0)))
      return {L"", L"", true};
    if (wcslen(text) >= 511)
      incomplete = true;
    auto key = std::to_wstring(reinterpret_cast<uintptr_t>(node.item)),
         parent = std::to_wstring(reinterpret_cast<uintptr_t>(node.parent));
    auto check = (item.state & TVIS_STATEIMAGEMASK) >> 12;
    if (!hashOnly && (capture || (!pageFull && int(seen.size()) > offset))) {
      auto row = L"{\"handle\":" + Quote(key) + L",\"parent\":" + Quote(parent) + L",\"depth\":" +
                 std::to_wstring(node.depth) + L",\"text\":" + Quote(text) + L",\"selected\":" +
                 std::wstring(selected ? L"true" : L"false") + L",\"stateImage\":" +
                 std::to_wstring(check) + L"}";
      if (int(seen.size()) > offset && !pageFull) {
        if (emitted >= 128 || (paged && items.size() + row.size() > pageCharacters))
          pageFull = true;
        else {
          if (emitted)
            items += L",";
          items += row;
          emitted++;
        }
      }
      if (capture) capture->append(std::move(row));
    }
    // Hash the whole traversal even for a page. Otherwise a change outside this
    // page could go unnoticed when the client assembles the complete tree.
    source += L"\x1e" + key + L":" + parent + L":" + text + L":" + std::to_wstring(check);
    auto next = reinterpret_cast<HTREEITEM>(
        SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(node.item)));
    auto child = reinterpret_cast<HTREEITEM>(
        SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(node.item)));
    if (next)
      pending.push_back({next, node.parent, node.depth});
    if (child && !rootsOnly) {
      if (node.depth < 16)
        pending.push_back({child, node.item, node.depth + 1});
      else
        incomplete = true;
    }
  }
  incomplete = incomplete || !pending.empty() || (!rootsOnly && int(seen.size()) != count);
  if (incomplete)
    return {};
  auto hash = PlacementHash(source);
  if (hashOnly) return {L"", hash};
  if (capture) {
    capture->count = count;
    capture->next = emitted;
    capture->hash = hash;
  }
  bool truncated = !paged && offset + emitted < int(seen.size());
  return {L"{\"id\":" + std::to_wstring(GetDlgCtrlID(tree)) + L",\"count\":" +
              std::to_wstring(count) + L",\"total\":" + std::to_wstring(seen.size()) +
              L",\"offset\":" + std::to_wstring(offset) + L",\"fingerprint\":" + Quote(hash) +
              L",\"truncated\":" + std::wstring(truncated ? L"true" : L"false") + L",\"items\":" +
              items + L"]}",
          hash};
}

static ModuleTreeView ReadModuleTreePage(HWND root, HWND tree, int offset,
                                         const std::wstring &expected, const std::wstring &token) {
  // A UUID identifies one read, never a document or an editable object.
  if (token.size() != 36) return ModuleTree(tree, false, offset, true);
  static thread_local TreeContinuation pending;
  TreeContinuation current = std::move(pending);
  pending = {};
  const auto id = GetDlgCtrlID(tree);
  if (!offset) {
    current = {};
    current.root = root;
    current.tree = tree;
    current.id = id;
    current.token = token;
    current.started = GetTickCount64();
    auto first = ModuleTree(tree, false, 0, true, 24000, &current);
    if (!first.hash.empty() && (expected.empty() || expected == first.hash) &&
        current.next < current.count && current.rows.size() == size_t(current.count))
      pending = std::move(current);
    return first;
  }
  // Old clients, eviction, long pauses and oversized snapshots retain full live validation.
  if (current.root != root || current.tree != tree || current.id != id || token != current.token ||
      current.next != offset || expected != current.hash)
    return ModuleTree(tree, false, offset, true);
  if (GetTickCount64() - current.started > 10000)
    return ModuleTree(tree, false, offset, true, 24000, nullptr, false, &current);
  if (SendMessageW(tree, TVM_GETCOUNT, 0, 0) != current.count) return {};
  auto page = current.page(offset);
  if (current.next < current.count) {
    pending = std::move(current);
  } else {
    // Never let the client finish a read against a stale fingerprint, even
    // when the edit was outside the requested page. Recheck without JSON.
    const auto fresh = ModuleTree(tree, false, 0, true, 24000, nullptr, true, &current);
    if (fresh.hash != expected) return fresh;
  }
  return page;
}

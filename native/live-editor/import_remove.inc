// On 98745 the alternate Import menu uses 188 for Import Files, 191 for removal.
// Never dispatch by number alone. Command() already requires one exact caption.
static bool ImportRemoveCommand(HWND root, const MenuCommand &command) {
  if (!command.menu || command.position < 0 ||
      GetMenuItemID(command.menu, command.position) != command.id) return false;
  if (command.id == 188) return true;
  if (command.id != 191 || command.position != 4 ||
      ModuleNamedSubmenu(GetMenu(root), L"Data") != command.menu) return false;
  const int positions[] = {0, 1, 3, 4, 6};
  const wchar_t *names[] = {L"Import Files...", L"Export Files...", L"Move Files...", L"Remove Files", L"Revert Files"};
  for (size_t i = 0; i < std::size(positions); ++i) {
    wchar_t caption[128]{};
    if (GetMenuItemID(command.menu, positions[i]) != 188u + i ||
        !GetMenuStringW(command.menu, positions[i], caption, std::size(caption), MF_BYPOSITION) ||
        Clean(caption) != names[i]) return false;
  }
  return true;
}

static void RemoveImportResource(LiveDataRequest *request, HWND root) {
  const auto stop = [&](const wchar_t *reason) {
    Result(request, L"{\"status\":\"stopped\",\"reason\":" + Quote(reason) + L"}");
  };
  if (Text(root).rfind(L"Import - [", 0) != 0) {
    stop(L"LIVE_IMPORT_REMOVE_CONTEXT_REQUIRED"); return;
  }
  const std::wstring path = request->value;
  if (path.rfind(L"Assets/", 0) != 0 || path.find(L"..") != std::wstring::npos ||
      !std::all_of(path.begin(), path.end(), [](wchar_t c) {
        return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') ||
               (c >= L'0' && c <= L'9') || c == L'/' || c == L'_' || c == L'-' || c == L'.';
      })) {
    stop(L"LIVE_IMPORT_REMOVE_PATH_INVALID"); return;
  }
  const auto tree = TriggerControlTree(root, 15);
  if (!tree || !IsWindowVisible(tree) || SendMessageW(tree, TVM_GETCOUNT, 0, 0) > 128 ||
      ModuleTree(tree).hash != request->expected || !request->expected[0]) {
    stop(L"LIVE_IMPORT_TREE_CHANGED"); return;
  }
  auto item = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  for (size_t offset = 0; ; ) {
    const auto slash = path.find(L'/', offset);
    const auto segment = path.substr(offset, slash == path.npos ? slash : slash - offset);
    HTREEITEM match = nullptr;
    for (unsigned seen = 0; item && seen < 128; ++seen) {
      wchar_t text[128]{};
      TVITEMW row{};
      row.mask = TVIF_TEXT;
      row.hItem = item;
      row.pszText = text;
      row.cchTextMax = _countof(text);
      if (SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&row)) && segment == text) {
        if (match || segment.empty()) { stop(L"LIVE_IMPORT_REMOVE_PATH_AMBIGUOUS"); return; }
        match = item;
      }
      item = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(item)));
    }
    if (!match || item) { stop(L"LIVE_IMPORT_REMOVE_PATH_MISSING"); return; }
    const auto child = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(match)));
    if (slash == path.npos) {
      if (child) { stop(L"LIVE_IMPORT_REMOVE_FILE_REQUIRED"); return; }
      item = match;
      break;
    }
    item = child;
    offset = slash + 1;
  }
  const auto key = reinterpret_cast<LPARAM>(item);
  if (!SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, key)) {
    stop(L"LIVE_IMPORT_REMOVE_SELECTION_CHANGED"); return;
  }
  SendMessageW(tree, TVM_ENSUREVISIBLE, 0, key);
  RECT rect{}, bounds{};
  std::memcpy(&rect, &item, sizeof(item));  // TVM_GETITEMRECT takes the handle in its output buffer.
  if (!SendMessageW(tree, TVM_GETITEMRECT, TRUE, reinterpret_cast<LPARAM>(&rect)) || !GetClientRect(tree, &bounds)) {
    stop(L"LIVE_IMPORT_REMOVE_TREE_CELL_UNAVAILABLE"); return;
  }
  RECT visible{};
  if (!IntersectRect(&visible, &rect, &bounds)) { stop(L"LIVE_IMPORT_REMOVE_TREE_CELL_UNAVAILABLE"); return; }
  const int x = visible.left + (visible.right - visible.left) / 2;
  const int y = visible.top + (visible.bottom - visible.top) / 2;
  TVHITTESTINFO hit{{x, y}};
  if (reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_HITTEST, 0, reinterpret_cast<LPARAM>(&hit))) != item ||
      !(hit.flags & TVHT_ONITEMLABEL)) {
    stop(L"LIVE_IMPORT_REMOVE_TREE_CELL_CHANGED"); return;
  }
  const auto point = MAKELPARAM(x, y);
  SendMessageW(tree, WM_LBUTTONDOWN, MK_LBUTTON, point);
  SendMessageW(tree, WM_LBUTTONUP, 0, point);
  if (SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0) != key ||
      ModuleTree(tree).hash != request->expected || !IsWindowEnabled(root)) {
    stop(L"LIVE_IMPORT_REMOVE_SELECTION_CHANGED"); return;
  }
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto command = Command(root, menu, L"Remove Files");
  if (SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0) != key ||
      ModuleTree(tree).hash != request->expected || !IsWindowEnabled(root)) {
    stop(L"LIVE_IMPORT_REMOVE_SELECTION_CHANGED"); return;
  }
  const auto state = ImportRemoveCommand(root, command) ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
  if (state == UINT(-1) || (state & (MF_DISABLED | MF_GRAYED)) ||
      !PostMessageW(root, WM_COMMAND, MAKEWPARAM(command.id, 0), 0)) {
    stop(L"LIVE_IMPORT_REMOVE_COMMAND_UNAVAILABLE"); return;
  }
  Result(request, L"{\"submitted\":true,\"retryMutation\":false}");
}

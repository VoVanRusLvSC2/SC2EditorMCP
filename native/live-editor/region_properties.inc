// Original Terrain Regions palette and single positive shape controls.
static constexpr int kRegionFields[]{497, 499, 501, 503};

static HWND CurrentTerrainList(HWND root, int id) {
  HWND list = nullptr;
  for (HWND child : Children(root)) if (IsWindowVisible(child) && IsWindowEnabled(child) &&
      Class(child) == L"SysListView32" && GetDlgCtrlID(child) == id) {
    if (list) return nullptr;
    list = child;
  }
  return list;
}

static std::wstring CurrentRegionListHash(HWND list) {
  if (!list) return L"";
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  if (count < 0 || count > 128) return L"";
  std::wstring source = std::to_wstring(count);
  for (int row = 0; row < count; ++row)
    source += L"\x1e" + Quote(Cell(list, row, 0)) + L":" + Quote(Cell(list, row, 1));
  return PlacementHash(source);
}

static bool RegionRowSelected(HWND list, int row) {
  return SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) == 1 &&
      SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED) == row;
}

static bool SelectRegionRow(HWND list, int row) {
  return RegionRowSelected(list, row) || PlacementSelectListRow(list, row);
}

static const wchar_t* SelectCurrentRegion(HWND root, const std::wstring &name, bool select) {
  HWND list = CurrentTerrainList(root, 1142);
  if (!list || name.empty()) return L"LIVE_SETTINGS_REGION_LIST_UNAVAILABLE";
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  if (count < 1 || count > 128) return L"LIVE_SETTINGS_REGION_LIST_BOUND";
  int row = -1;
  for (int i = 0; i < count; ++i) if (Cell(list, i, 0) == name) {
    if (row >= 0) return L"LIVE_SETTINGS_REGION_NAME_AMBIGUOUS";
    row = i;
  }
  if (row < 0) return L"LIVE_SETTINGS_REGION_NOT_FOUND";
  if (select) {
    SetActiveWindow(root);
    if (!SelectRegionRow(list, row))
      return L"LIVE_SETTINGS_REGION_SELECTION_UNCONFIRMED";
  }
  if (Cell(list, row, 0) != name || !RegionRowSelected(list, row))
    return L"LIVE_SETTINGS_REGION_SELECTION_UNCONFIRMED";
  return nullptr;
}

static bool SelectCurrentRegionShape(HWND root, bool select, bool multiple = false) {
  auto shapes = CurrentTerrainList(root, 1143);
  const auto count = shapes ? SendMessageW(shapes, LVM_GETITEMCOUNT, 0, 0) : 0;
  return count >= 1 && count <= (multiple ? 64 : 1) &&
      (select ? SelectRegionRow(shapes, 0) : RegionRowSelected(shapes, 0));
}

static bool TerrainPropertiesCommand(HWND root, bool open) {
  auto main = GetMenu(root);
  if (!main) return false;
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(main), 0);
  int edit = -1;
  for (int i = 0; i < GetMenuItemCount(main); ++i) {
    wchar_t text[64]{};
    GetMenuStringW(main, i, text, _countof(text), MF_BYPOSITION);
    if (Clean(text) != L"Edit") continue;
    if (edit >= 0) return false;
    edit = i;
  }
  auto menu = edit >= 0 ? GetSubMenu(main, edit) : nullptr;
  if (!menu) return false;
  SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(menu), MAKELPARAM(edit, FALSE));
  auto command = Command(root, menu, L"Modify Properties...");
  if (!command.id) return false;
  const auto state = GetMenuState(command.menu, command.position, MF_BYPOSITION);
  if (state == UINT(-1) || (state & (MF_DISABLED | MF_GRAYED))) return false;
  if (open) SendMessageW(root, WM_COMMAND, command.id, 0);
  return true;
}

static bool RegionPropertiesDialog(HWND dialog, const std::wstring& name) {
  if (Text(dialog) != L"Region Properties" || name.empty() || !Control(dialog, 496, L"SysListView32") ||
      !Control(dialog, 13, L"SysTabControl32")) return false;
  int labels = 0;
  for (HWND child : Children(dialog))
    if (IsWindowVisible(child) && Class(child) == L"Static" && Text(child) == name) ++labels;
  return labels == 1;
}

static HWND CurrentRegionShape(HWND dialog, const std::wstring &name) {
  const auto list = Control(dialog, 496, L"SysListView32");
  return list && RegionPropertiesDialog(dialog, name) && IsWindowVisible(list) && IsWindowEnabled(list) ? list : nullptr;
}

static bool SelectRegionPropertyTab(HWND dialog, int target) {
  const auto tab = Control(dialog, 13, L"SysTabControl32");
  if (!tab || GetParent(tab) != dialog || !IsWindowVisible(tab) || !IsWindowEnabled(tab) ||
      SendMessageW(tab, TCM_GETITEMCOUNT, 0, 0) != 2) return false;
  const wchar_t* labels[] = {L"General", L"Shapes"};
  for (int index = 0; index < 2; ++index) {
    wchar_t text[32]{};
    TCITEMW item{};
    item.mask = TCIF_TEXT;
    item.pszText = text;
    item.cchTextMax = _countof(text);
    if (!SendMessageW(tab, TCM_GETITEMW, index, reinterpret_cast<LPARAM>(&item)) || Clean(text) != labels[index])
      return false;
  }
  if (SendMessageW(tab, TCM_GETCURSEL, 0, 0) == target) return true;
  if (SendMessageW(tab, TCM_SETCURSEL, target, 0) < 0) return false;
  NMHDR changed{tab, 13, TCN_SELCHANGE};
  SendMessageW(dialog, WM_NOTIFY, 13, reinterpret_cast<LPARAM>(&changed));
  return SendMessageW(tab, TCM_GETCURSEL, 0, 0) == target;
}

static HWND RegionNameEdit(HWND dialog) {
  const auto edit = Control(dialog, 14, L"RichEdit20W");
  const auto tab = Control(dialog, 13, L"SysTabControl32");
  return edit && tab && SendMessageW(tab, TCM_GETCURSEL, 0, 0) == 0 &&
      GetParent(edit) == dialog && IsWindowVisible(edit) && IsWindowEnabled(edit) &&
      !(GetWindowLongPtrW(edit, GWL_STYLE) & ES_READONLY) ? edit : nullptr;
}

static bool RegionRenameAvailable(HWND root, const std::wstring& name, const std::wstring& fingerprint) {
  const auto list = CurrentTerrainList(root, 1142);
  if (CurrentRegionListHash(list) != fingerprint || name.empty() || name.size() > 80 ||
      std::any_of(name.begin(), name.end(), [](wchar_t c) { return c < L' '; })) return false;
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  for (int row = 0; row < count; ++row) if (Cell(list, row, 0) == name) return false;
  return true;
}

static int CurrentRegionFieldCount(HWND shapes) {
  if (!shapes || SendMessageW(shapes, LVM_GETITEMCOUNT, 0, 0) != 1 ||
      Cell(shapes, 0, 3) != L"Positive") return 0;
  const auto kind = Cell(shapes, 0, 0);
  if (kind == L"Rectangle" || kind == L"Diamond") return 4;
  if (kind == L"Circle") return 3;
  return 0;
}

static std::vector<HWND> RegionGeometryEdits(HWND dialog, int count) {
  std::vector<HWND> edits;
  for (int index = 0; index < count; ++index) {
    auto edit = Control(dialog, kRegionFields[index], L"Edit");
    if (!edit || GetParent(edit) != dialog || !IsWindowVisible(edit) || !IsWindowEnabled(edit) ||
        (GetWindowLongPtrW(edit, GWL_STYLE) & ES_READONLY)) return {};
    edits.push_back(edit);
  }
  return edits;
}

static std::vector<HWND> CurrentRegionEdits(HWND dialog, const std::wstring &name) {
  auto shapes = CurrentRegionShape(dialog, name);
  const int count = CurrentRegionFieldCount(shapes);
  if (!count || !RegionRowSelected(shapes, 0)) return {};
  auto negative = Control(dialog, 505, L"Button");
  if (!negative || Clean(Text(negative)) != L"Negative" || !IsWindowEnabled(negative) ||
      SendMessageW(negative, BM_GETCHECK, 0, 0) != BST_UNCHECKED) return {};
  return RegionGeometryEdits(dialog, count);
}

static bool ConfigureRegionGeometry(HWND dialog, const std::vector<HWND>& edits, const std::wstring &value) {
  if (edits.empty()) return false;
  const int count = static_cast<int>(edits.size());
  double numbers[4]{};
  std::wstring fields[4];
  const auto *cursor = value.c_str();
  for (int index = 0; index < count; ++index) {
    wchar_t *end = nullptr;
    numbers[index] = wcstod(cursor, &end);
    if (!end || end == cursor || *end != (index == count - 1 ? 0 : L'|') ||
        !std::isfinite(numbers[index]) || numbers[index] < 0 || numbers[index] > 256 ||
        std::floor(numbers[index] * 4) != numbers[index] * 4) return false;
    fields[index].assign(cursor, static_cast<size_t>(end - cursor));
    cursor = end + 1;
  }
  for (int axis = 0; axis < 2; ++axis) {
    const double extent = numbers[count == 3 ? 2 : axis + 2];
    if (extent < 0.5 || numbers[axis] < extent / 2 || numbers[axis] + extent / 2 > 256) return false;
  }
  for (int index = 0; index < count; ++index) {
    auto edit = edits[index];
    if (wcstod(Text(edit).c_str(), nullptr) == numbers[index]) continue;
    if (!SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(fields[index].c_str()))) return false;
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(kRegionFields[index], EN_CHANGE), reinterpret_cast<LPARAM>(edit));
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(kRegionFields[index], EN_KILLFOCUS), reinterpret_cast<LPARAM>(edit));
  }
  if (RegionGeometryEdits(dialog, count) != edits) return false;
  for (int index = 0; index < count; ++index) {
    auto text = Text(edits[index]);
    wchar_t *end = nullptr;
    if (wcstod(text.c_str(), &end) != numbers[index] || !end || end == text.c_str() || *end)
      return false;
  }
  return true;
}

static bool ConfigureCurrentRegion(HWND dialog, const std::wstring &name, const std::wstring &value) {
  const auto edits = CurrentRegionEdits(dialog, name);
  return ConfigureRegionGeometry(dialog, edits, value) && CurrentRegionEdits(dialog, name) == edits;
}

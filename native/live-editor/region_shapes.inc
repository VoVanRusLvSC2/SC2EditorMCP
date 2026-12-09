// Native Region Properties draft edits. Only the original OK publishes them.
template <typename T> static T TerrainRead(uintptr_t object, size_t offset);
template <size_t Size> static bool TerrainEntry(uintptr_t base, uintptr_t rva, const char (&bytes)[Size]);
static bool TerrainRegionBuild();

static constexpr int kMaxRegionShapes = 64;
using RegionShapeRows = std::vector<std::vector<std::wstring>>;

static RegionShapeRows ReadRegionShapeRows(HWND list) {
  const auto count = list ? SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) : 0;
  const auto header = list ? ListView_GetHeader(list) : nullptr;
  if (count < 1 || count > kMaxRegionShapes || !header || SendMessageW(header, HDM_GETITEMCOUNT, 0, 0) != 4) return {};
  RegionShapeRows rows;
  for (int row = 0; row < count; ++row) {
    std::vector<std::wstring> cells;
    for (int column = 0; column < 4; ++column) cells.push_back(Cell(list, row, column));
    if ((cells[0] != L"Circle" && cells[0] != L"Rectangle" && cells[0] != L"Diamond") ||
        cells[1].empty() || cells[2].empty() || (cells[3] != L"Positive" && cells[3] != L"Negative")) return {};
    rows.push_back(std::move(cells));
  }
  return rows;
}

static std::wstring RegionShapeFingerprint(const RegionShapeRows& rows) {
  if (rows.empty()) return L"";
  std::wstring text;
  for (const auto& row : rows) for (const auto& value : row) text += L"\x1e" + Quote(value);
  return PlacementHash(text);
}

static std::wstring RegionShapesDialogFingerprint(HWND dialog, const std::wstring& name) {
  const auto list = CurrentRegionShape(dialog, name);
  const auto rows = ReadRegionShapeRows(list);
  if (rows.empty()) return L"";
  auto selected = SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED);
  auto text = RegionShapeFingerprint(rows) + L":" + std::to_wstring(selected);
  if (selected >= 0 && selected < static_cast<LRESULT>(rows.size())) {
    const auto edits = RegionGeometryEdits(dialog, rows[selected][0] == L"Circle" ? 3 : 4);
    for (const auto edit : edits) {
      const auto raw = Text(edit);
      wchar_t* end = nullptr;
      const auto number = wcstod(raw.c_str(), &end);
      // Canonicalize native numeric formatting. A circle's derived second size
      // control refreshes separately and is not one of its editable dimensions.
      text += L"\x1e" + (end && end != raw.c_str() && !*end && std::isfinite(number) ? std::to_wstring(number) : Quote(raw));
    }
  }
  return PlacementHash(text);
}

static HWND RegionPolarityControl(HWND dialog) {
  const auto control = Control(dialog, 505, L"Button");
  return control && Clean(Text(control)) == L"Negative" && IsWindowVisible(control) && IsWindowEnabled(control)
      ? control : nullptr;
}

static bool RunRegionShapeCommand(HWND list, const std::wstring& label) {
  const auto image = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  constexpr uintptr_t lookup = 0x1f297d0, resolveMenuCommand = 0x1f278c0, dispatchControlEvent = 0x1f3f1c0;
  if (!TerrainRegionBuild() ||
      !TerrainEntry(image, resolveMenuCommand, "\x0f\xb7\xc2\x4c\x8b\xc9\x3b\x41\x28\x72\x03\x32\xc0\xc3") ||
      !TerrainEntry(image, dispatchControlEvent, "\x48\x89\x5c\x24\x08\x48\x89\x6c\x24\x10\x48\x89\x74\x24\x18\x57\x48\x83\xec\x30")) return false;
  const auto control = reinterpret_cast<uintptr_t (__fastcall *)(HWND)>(image + lookup)(list);
  if (TerrainRead<HWND>(control, 0x98) != list || TerrainRead<unsigned>(control, 0x18) != 496) return false;
  const auto menu = TerrainRead<HMENU>(TerrainRead<uintptr_t>(control, 0x38), 8);
  if (!menu || !IsMenu(menu) || GetMenuItemCount(menu) != 6) return false;
  int index = -1;
  for (int item = 0; item < GetMenuItemCount(menu); ++item) {
    wchar_t text[64]{};
    GetMenuStringW(menu, item, text, _countof(text), MF_BYPOSITION);
    const wchar_t* expected[] = { L"Add Rectangle", L"Add Circle", L"Add Diamond" };
    const auto itemLabel = Clean(text);
    if (item < 3 && itemLabel != expected[item]) return false;
    if (itemLabel == label) {
      if (index >= 0) return false;
      index = item;
    }
  }
  if (index < 0 || (GetMenuState(menu, index, MF_BYPOSITION) & (MF_DISABLED | MF_GRAYED))) return false;
  const auto command = GetMenuItemID(menu, index);
  unsigned value = 0xffffffff;
  // The original popup maps its returned Win32 command to control event 29.
  // Submit that same event on the original shape list without opening a popup.
  const auto resolve = reinterpret_cast<bool (__fastcall *)(uintptr_t, unsigned short, unsigned*)>(image + resolveMenuCommand);
  if (!command || command >= 0xffff || !resolve(image + 0x80d8700, static_cast<unsigned short>(command), &value) ||
      value == 0xffffffff) return false;
  const auto dispatch = reinterpret_cast<bool (__fastcall *)(uintptr_t, unsigned, uintptr_t, uintptr_t)>(image + dispatchControlEvent);
  return dispatch(control, 29, HIWORD(value), LOWORD(value));
}

static const wchar_t* ConfigureRegionShapes(HWND dialog, const std::wstring& name, const std::wstring& value) {
  auto list = CurrentRegionShape(dialog, name);
  const auto before = ReadRegionShapeRows(list);
  std::vector<std::wstring> arguments;
  size_t start = 0;
  for (int field = 0; field < 4; ++field) {
    const auto split = value.find(L'|', start);
    if (split == value.npos || split == start) return L"LIVE_REGION_SHAPES_INVALID_REQUEST";
    arguments.push_back(value.substr(start, split - start));
    start = split + 1;
  }
  const auto& kind = arguments[2];
  const auto& polarity = arguments[3];
  if (before.empty() || RegionShapeFingerprint(before) != arguments[0]) return L"LIVE_REGION_SHAPES_STALE";
  wchar_t* end = nullptr;
  const auto index = wcstol(arguments[1].c_str(), &end, 10);
  if (!end || *end || index < 0 || index > static_cast<long>(before.size())) return L"LIVE_REGION_SHAPES_INVALID_INDEX";
  const auto count = static_cast<int>(before.size());
  int row = static_cast<int>(index - 1);
  if (kind == L"Remove") {
    if (row < 0 || count == 1 || start != value.size() || before[row][3] != polarity)
      return L"LIVE_REGION_SHAPES_INVALID_REQUEST";
    if (!SelectRegionRow(list, row) || !RegionRowSelected(list, row) || ReadRegionShapeRows(list) != before)
      return L"LIVE_REGION_SHAPES_SELECTION_CHANGED";
    if (SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 || !RunRegionShapeCommand(list, L"Delete Shapes"))
      return L"LIVE_REGION_SHAPES_REMOVE_UNAVAILABLE";
    auto survivors = before;
    survivors.erase(survivors.begin() + row);
    return ReadRegionShapeRows(list) == survivors ? nullptr : L"LIVE_REGION_SHAPES_REMOVE_UNCONFIRMED";
  }
  if ((kind != L"Circle" && kind != L"Rectangle" && kind != L"Diamond") ||
      (polarity != L"Positive" && polarity != L"Negative")) return L"LIVE_REGION_SHAPES_INVALID_REQUEST";
  if (index == 0) {
    if (count == kMaxRegionShapes || !RunRegionShapeCommand(list, L"Add " + kind)) return L"LIVE_REGION_SHAPES_ADD_UNAVAILABLE";
    auto added = ReadRegionShapeRows(list);
    row = static_cast<int>(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED));
    if (added.size() != before.size() + 1 || row < 0 || row > count || !RegionRowSelected(list, row) || added[row][0] != kind)
      return L"LIVE_REGION_SHAPES_ADD_UNCONFIRMED";
    added.erase(added.begin() + row);
    if (added != before) return L"LIVE_REGION_SHAPES_NEIGHBORS_CHANGED";
  }
  if (Cell(list, row, 0) != kind || !SelectRegionRow(list, row)) return L"LIVE_REGION_SHAPES_SELECTION_CHANGED";
  if (index == 0 || start < value.size()) {
    const auto edits = RegionGeometryEdits(dialog, kind == L"Circle" ? 3 : 4);
    if (!ConfigureRegionGeometry(dialog, edits, value.substr(start))) return L"LIVE_REGION_SHAPES_GEOMETRY_UNCONFIRMED";
  }
  row = static_cast<int>(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED));
  if (row < 0 || !RegionRowSelected(list, row) || Cell(list, row, 0) != kind)
    return L"LIVE_REGION_SHAPES_SELECTION_CHANGED";
  const auto negative = RegionPolarityControl(dialog);
  if (!negative) return L"LIVE_REGION_SHAPES_POLARITY_UNAVAILABLE";
  const auto flag = polarity == L"Negative" ? BST_CHECKED : BST_UNCHECKED;
  if (SendMessageW(negative, BM_GETCHECK, 0, 0) != flag) {
    SendMessageW(negative, BM_SETCHECK, flag, 0);
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(505, BN_CLICKED), reinterpret_cast<LPARAM>(negative));
  }
  auto after = ReadRegionShapeRows(list);
  row = static_cast<int>(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED));
  if (after.size() != before.size() + (index == 0 ? 1 : 0) || row < 0 ||
      row >= static_cast<int>(after.size()) || !RegionRowSelected(list, row) ||
      after[row][0] != kind || after[row][3] != polarity || SendMessageW(negative, BM_GETCHECK, 0, 0) != flag)
    return L"LIVE_REGION_SHAPES_POLARITY_UNCONFIRMED";
  after.erase(after.begin() + row);
  auto neighbors = before;
  if (index != 0) neighbors.erase(neighbors.begin() + index - 1);
  return after == neighbors ? nullptr : L"LIVE_REGION_SHAPES_NEIGHBORS_CHANGED";
}

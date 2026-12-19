static uintptr_t CurrentDialogContext(uintptr_t image, HWND dialog, uintptr_t table) {
  if (GetWindowThreadProcessId(dialog, nullptr) != GetCurrentThreadId() ||
      static_cast<uintptr_t>(GetWindowLongPtrW(dialog, DWLP_DLGPROC)) != image + 0x1f25f20 || !TerrainRegionBuild())
    return 0;
  const auto find = reinterpret_cast<TerrainLookup>(image + kViewportLookup);
  const auto widget = reinterpret_cast<uintptr_t>(find(dialog));
  const auto context = TerrainRead<uintptr_t>(widget, 0x20);
  return TerrainRead<uintptr_t>(widget, 0) == image + 0x37d0738 &&
         TerrainRead<uintptr_t>(widget, 0x18) == image + 0x2eecc0 &&
         TerrainRead<uintptr_t>(context, 0) == image + table &&
         TerrainRead<uintptr_t>(context, 8) == widget ? context : 0;
}

struct CurrentCheckItem { HTREEITEM handle; unsigned checked; bool desired; };

static bool CurrentChecklistConfigure(uintptr_t image, HWND tree, uintptr_t list,
                                      const std::vector<CurrentCheckItem>& requested) {
  if (!tree || !IsWindowVisible(tree) || !list || requested.empty() || requested.size() > 32 ||
      !TerrainEntry(image, 0x8b2650, "\x48\x89\x5c\x24\x08\x48\x89\x74\x24\x10\x57\x48\x83\xec\x20\x41\x0f\xb6\xf0\x8b\xfa\x48\x8b\xd9\xe8\x43\xf6\xff\xff") ||
      !TerrainEntry(image, 0x8b1c20, "\x48\x89\x5c\x24\x08\x44\x8b\x49\x70\x33\xdb\x4c\x8b\xd9\x44\x8b\xc3\x45\x85\xc9\x7e\x22"))
    return false;
  const auto lookup = reinterpret_cast<TerrainLookup>(image + kViewportLookup);
  const auto treeWidget = reinterpret_cast<uintptr_t>(lookup(tree));
  const auto rows = TerrainRead<uintptr_t>(list, 0x80);
  if (!treeWidget || TerrainRead<uintptr_t>(list, 0) != image + 0x35c81b0 ||
      TerrainRead<uintptr_t>(list, 0x20) != treeWidget || !rows ||
      TerrainRead<unsigned>(list, 0x70) != requested.size())
    return false;

  std::map<int, bool> desired;
  const auto checked = reinterpret_cast<bool (__fastcall *)(uintptr_t, int)>(image + 0x8b1c20);
  for (size_t index = 0; index < requested.size(); ++index) {
    const auto row = rows + index * 0xc8;
    const auto handle = TerrainRead<HTREEITEM>(row, 8);
    const auto id = TerrainRead<int>(row, 0);
    const auto item = std::find_if(requested.begin(), requested.end(), [&](const CurrentCheckItem& entry) {
      return entry.handle == handle;
    });
    if (item == requested.end() || !handle || id < 0 || id >= 32 || TerrainRead<int>(row, 4) != -1 ||
        (item->checked != 1 && item->checked != 2) || checked(list, id) != (item->checked == 2) ||
        !desired.emplace(id, item->desired).second)
      return false;
  }
  const auto setChecked = reinterpret_cast<void (__fastcall *)(uintptr_t, int, bool)>(image + 0x8b2650);
  for (const auto& entry : desired)
    if (checked(list, entry.first) != entry.second)
      setChecked(list, entry.first, entry.second);
  return std::all_of(desired.begin(), desired.end(), [&](const auto& entry) {
    return checked(list, entry.first) == entry.second;
  });
}

static bool CurrentLocaleConfigure(HWND dialog, HWND tree, const std::vector<ComponentLocale>& locales,
                                   const std::wstring& requested) {
  const auto image = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  const auto context = CurrentDialogContext(image, dialog, 0x35b17e8);
  const auto accept = GetDlgItem(dialog, 11);
  if (!context || !accept || !TerrainRead<uintptr_t>(context, 0x140) ||
      !TerrainEntry(image, 0x79acc0, "\x40\x57\x48\x83\xec\x20\x48\x83\xb9\xd0\x00\x00\x00\x00\x48\x8b\xf9\x74\x6d\x48\x8b\x89\x40\x01\x00\x00"))
    return false;
  const auto lookup = reinterpret_cast<TerrainLookup>(image + kViewportLookup);
  const auto acceptWidget = reinterpret_cast<uintptr_t>(lookup(accept));
  if (!acceptWidget || TerrainRead<uintptr_t>(context, 0xd0) != acceptWidget) return false;
  std::vector<CurrentCheckItem> checks;
  for (const auto& locale : locales)
    checks.push_back({locale.item, locale.checked, locale.code == requested});
  if (!CurrentChecklistConfigure(image, tree, TerrainRead<uintptr_t>(context, 0x148), checks)) return false;
  // The original locale dialog recomputes OK from its own checkbox model.
  reinterpret_cast<void (__fastcall *)(uintptr_t)>(image + 0x79acc0)(context);
  return IsWindowEnabled(accept);
}

static bool CurrentMapOptionsConfigure(HWND dialog, const std::wstring& requested) {
  static const wchar_t* labels[] = {
    L"All Units Use Base Height", L"Disable Observers", L"Disable Recover Game", L"Disable Replay Recording",
    L"Disable Take Command", L"Disable Trigger Preloading", L"Disable View Everyone",
    L"Hide Errors During Online Games", L"Hide Errors During Test Document", L"Show Game Start Countdown",
    L"Stagger Periodic Trigger Events", L"Use Horizontal Field Of View",
  };
  const auto tree = Control(dialog, 36, L"SysTreeView32");
  const auto tabs = Control(dialog, 13, L"SysTabControl32");
  if (!tree || !tabs || !IsWindowVisible(tree) || SendMessageW(tabs, TCM_GETCURSEL, 0, 0) != 1 ||
      requested.size() != std::size(labels) || SendMessageW(tree, TVM_GETCOUNT, 0, 0) != std::size(labels) ||
      std::any_of(requested.begin(), requested.end(), [](wchar_t c) { return c != L'-' && c != L'0' && c != L'1'; }))
    return false;
  const auto image = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  const auto context = CurrentDialogContext(image, dialog, 0x35aa5d8);
  const auto page = TerrainRead<uintptr_t>(context, 0x168);
  const auto pageTable = TerrainRead<uintptr_t>(page, 0);
  if (pageTable != image + 0x35e5ac8 || TerrainRead<uintptr_t>(pageTable, 0x1a8) != image + 0x9d7720)
    return false;
  std::vector<CurrentCheckItem> checks;
  auto row = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  for (size_t index = 0; index < std::size(labels); ++index) {
    wchar_t text[96]{};
    TVITEMW item{};
    item.mask = TVIF_TEXT | TVIF_STATE | TVIF_PARAM;
    item.hItem = row;
    item.stateMask = TVIS_STATEIMAGEMASK;
    item.pszText = text;
    item.cchTextMax = std::size(text);
    if (!row || !SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)) ||
        wcscmp(text, labels[index]) || item.lParam != static_cast<LPARAM>(index))
      return false;
    const auto checked = (item.state & TVIS_STATEIMAGEMASK) >> 12;
    const auto desired = requested[index] == L'-' ? checked == 2 : requested[index] == L'1';
    checks.push_back({row, checked, desired});
    row = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(row)));
  }
  return !row && CurrentChecklistConfigure(image, tree, TerrainRead<uintptr_t>(page, 0xf8), checks);
}

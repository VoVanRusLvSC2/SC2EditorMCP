// Read exact catalog identities through the original Data lists, including
// unsaved committed local objects. No catalog XML or map content is changed.
struct LiveCatalogView {
  HWND root = nullptr;
  std::wstring title, token, domain, id, originalSearch, expectedType, originalTypeText,
      originalSourceText;
  ULONGLONG deadline = 0;
  bool originalTable = false, originalRaw = false;
  bool lookupTable = false, lookupRaw = false, lookupModesKnown = false;
};
static LiveCatalogView catalogView;
static constexpr ULONGLONG kCatalogIdleMs = 30000;

static void DropCatalogView(HWND root) {
  if (catalogView.root == root) catalogView = {};
}
// Both switches are direct children of View. Refresh that popup once per
// observation without initializing unrelated catalog and dependency menus.
static HMENU CatalogViewMenu(HWND root) {
  auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto parent = CutsceneDirectMenuItem(menu, L"View");
  const auto view = parent.menu ? GetSubMenu(menu, parent.position) : nullptr;
  if (!view) return nullptr;
  SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(view), MAKELPARAM(parent.position, FALSE));
  return GetSubMenu(menu, parent.position) == view ? view : nullptr;
}
static std::optional<bool> CatalogChecked(HMENU menu, const wchar_t *label) {
  const auto command = CutsceneDirectMenuItem(menu, label);
  if (!command.id) return std::nullopt;
  const auto state = GetMenuState(menu, command.position, MF_BYPOSITION);
  if (state == UINT(-1)) return std::nullopt;
  return (state & MF_CHECKED) != 0;
}
static bool CatalogViewModes(HWND root, bool &table, bool &raw) {
  const auto view = CatalogViewMenu(root);
  const auto t = CatalogChecked(view, L"Table View"), r = CatalogChecked(view, L"View Raw Data");
  if (!t || !r) return false;
  table = *t;
  raw = *r;
  return true;
}
static std::wstring CatalogMenu(const std::wstring &display) {
  for (const auto& entry : kDataCatalogLabels)
    if (display == entry.display)
      return entry.menu;
  return display + L"s";
}
static bool CatalogSetView(HWND root, const wchar_t *label, bool checked) {
  const auto current = CatalogChecked(CatalogViewMenu(root), label);
  return current && (*current == checked || Invoke(root, label));
}
static bool CatalogViewOwned(HWND root) {
  // Restore only filters we still own. A manual filter change invalidates the
  // snapshot rather than being overwritten when the lookup finishes.
  bool table = false, raw = false;
  return catalogView.root == root && PlacementTitle(Text(root)) == catalogView.title &&
         Text(Control(root, 18, L"Edit")) == catalogView.id &&
         Text(Control(root, 21, L"ComboBox")) == catalogView.expectedType &&
         Text(Control(root, 19, L"ComboBox")) == L"All Data" &&
         CatalogViewModes(root, table, raw) && table && raw;
}
static void CatalogCombo(HWND combo, int index) {
  SendMessageW(combo, CB_SETCURSEL, index, 0);
  SendMessageW(GetParent(combo), WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(combo), CBN_SELCHANGE),
               reinterpret_cast<LPARAM>(combo));
}
static void CatalogSearch(HWND edit, const std::wstring &text) {
  SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(text.c_str()));
  SendMessageW(GetParent(edit), WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(edit), EN_CHANGE),
               reinterpret_cast<LPARAM>(edit));
}
static bool RestoreCatalogView(HWND root, const LiveCatalogView &saved) {
  bool restored = true;
  if (saved.lookupModesKnown && Text(Control(root, 21, L"ComboBox")) == saved.expectedType) {
    restored = CatalogSetView(root, L"View Raw Data", saved.lookupRaw);
    restored = CatalogSetView(root, L"Table View", saved.lookupTable) && restored;
  }
  if (Text(Control(root, 21, L"ComboBox")) != saved.originalTypeText &&
      !Invoke(root, CatalogMenu(saved.originalTypeText).c_str()))
    return false;
  restored = CatalogSetView(root, L"View Raw Data", saved.originalRaw) && restored;
  restored = CatalogSetView(root, L"Table View", saved.originalTable) && restored;
  auto type = Control(root, 21, L"ComboBox"), source = Control(root, 19, L"ComboBox"),
       search = Control(root, 18, L"Edit");
  if (!type || !source || !search || Text(type) != saved.originalTypeText)
    return false;
  const int index = int(SendMessageW(source, CB_FINDSTRINGEXACT, WPARAM(-1),
                         reinterpret_cast<LPARAM>(saved.originalSourceText.c_str())));
  if (index < 0) return false;
  if (Text(source) != saved.originalSourceText) CatalogCombo(source, index);
  CatalogSearch(search, saved.originalSearch);
  return restored;
}
static void CatalogExecute(LiveDataRequest *b, HWND root) {
  if (b->pid != GetCurrentProcessId() || !IsWindow(root) || !IsWindowEnabled(root) ||
      Text(root).rfind(L"Data - [", 0) != 0 ||
      PlacementTitle(Text(root)) != PlacementTitle(b->title)) {
    Fail(b, L"LIVE_CATALOG_CONTEXT_CHANGED");
    return;
  }
  auto type = Control(root, 21, L"ComboBox"), source = Control(root, 19, L"ComboBox"),
       search = Control(root, 18, L"Edit");
  if (!type || !source || !search || Inline(root) || DataXmlPendingManual(root)) {
    Fail(b, L"LIVE_CATALOG_PENDING_INPUT_OR_VIEW_UNAVAILABLE");
    return;
  }
  if (b->operation == 91) {
    // A disconnected client may have left its view lease behind. Restore it
    // only in the same frame and only while all of its filters still match.
    if (catalogView.root == root && catalogView.deadline <= GetTickCount64()) {
      const auto owned = CatalogViewOwned(root);
      auto saved = std::move(catalogView);
      catalogView = {};
      if (owned && !RestoreCatalogView(root, saved)) {
        Fail(b, L"LIVE_CATALOG_RESTORE_UNCONFIRMED");
        return;
      }
      type = Control(root, 21, L"ComboBox");
      source = Control(root, 19, L"ComboBox");
      search = Control(root, 18, L"Edit");
      if (!type || !source || !search || Inline(root) || DataXmlPendingManual(root)) {
        Fail(b, L"LIVE_CATALOG_PENDING_INPUT_OR_VIEW_UNAVAILABLE");
        return;
      }
    }
    if (catalogView.root) {
      Fail(b, L"LIVE_CATALOG_LOOKUP_BUSY");
      return;
    }
    std::wstring domain = b->value, display = DataCatalogDisplay(domain);
    if (domain.empty() || !b->unit[0] || !b->token[0]) {
      Fail(b, L"LIVE_CATALOG_REQUEST_INVALID");
      return;
    }
    int next = int(SendMessageW(type, CB_FINDSTRINGEXACT, WPARAM(-1),
                                reinterpret_cast<LPARAM>(display.c_str())));
    if (next < 0)
      next = int(SendMessageW(type, CB_FINDSTRINGEXACT, WPARAM(-1),
                              reinterpret_cast<LPARAM>(domain.c_str())));
    int all = int(SendMessageW(source, CB_FINDSTRINGEXACT, WPARAM(-1),
                               reinterpret_cast<LPARAM>(L"All Data")));
    int oldType = int(SendMessageW(type, CB_GETCURSEL, 0, 0)),
        oldSource = int(SendMessageW(source, CB_GETCURSEL, 0, 0));
    if (all < 0 || oldType < 0 || oldSource < 0) {
      b->error = 1;
      Result(b, L"{\"error\":\"LIVE_CATALOG_DOMAIN_UNAVAILABLE\",\"domain\":" + Quote(domain) +
                    L",\"next\":" + std::to_wstring(next) + L",\"all\":" + std::to_wstring(all) +
                    L",\"oldType\":" + std::to_wstring(oldType) + L",\"oldSource\":" +
                    std::to_wstring(oldSource) + L",\"typeText\":" + Quote(Text(type)) +
                    L",\"sourceText\":" + Quote(Text(source)) + L"}");
      return;
    }
    catalogView.root = root;
    catalogView.title = PlacementTitle(Text(root));
    catalogView.token = b->token;
    catalogView.domain = domain;
    catalogView.id = b->unit;
    catalogView.originalSearch = Text(search);
    catalogView.originalTypeText = Text(type);
    catalogView.originalSourceText = Text(source);
    if (!CatalogViewModes(root, catalogView.originalTable, catalogView.originalRaw)) {
      catalogView = {};
      Fail(b, L"LIVE_CATALOG_NATIVE_VIEW_UNAVAILABLE");
      return;
    }
    // Raw IDs avoid localized-name matches; All Data includes loaded dependency
    // catalogs as well as committed, still-unsaved local objects.
    SetActiveWindow(root);
    if (next < 0) {
      std::wstring menu = CatalogMenu(display);
      if (!Invoke(root, menu.c_str())) {
        catalogView = {};
        Fail(b, L"LIVE_CATALOG_DOMAIN_UNAVAILABLE");
        return;
      }
    } else if (oldType != next)
      CatalogCombo(type, next);
    // The target catalog can have different view settings. Apply the read
    // modes after switching, then reacquire controls rebuilt by that switch.
    catalogView.expectedType = Text(Control(root, 21, L"ComboBox"));
    catalogView.lookupModesKnown = CatalogViewModes(root, catalogView.lookupTable, catalogView.lookupRaw);
    const bool targetSelected = catalogView.expectedType == display || catalogView.expectedType == domain;
    const bool viewReady = targetSelected && catalogView.lookupModesKnown && CatalogSetView(root, L"Table View", true) &&
        CatalogSetView(root, L"View Raw Data", true);
    source = Control(root, 19, L"ComboBox");
    search = Control(root, 18, L"Edit");
    const int selectedAll = source ? int(SendMessageW(source, CB_FINDSTRINGEXACT, WPARAM(-1),
                                          reinterpret_cast<LPARAM>(L"All Data"))) : -1;
    if (!viewReady || !search || selectedAll < 0) {
      RestoreCatalogView(root, catalogView);
      catalogView = {};
      Fail(b, L"LIVE_CATALOG_NATIVE_VIEW_UNAVAILABLE");
      return;
    }
    if (Text(source) != L"All Data") CatalogCombo(source, selectedAll);
    CatalogSearch(search, catalogView.id);
    catalogView.deadline = GetTickCount64() + kCatalogIdleMs;
    Result(b, L"{\"prepared\":true,\"mapMutation\":false}");
    return;
  }
  if (catalogView.root != root || catalogView.token != b->token) {
    Fail(b, L"LIVE_CATALOG_TOKEN_EXPIRED");
    return;
  }
  if (!CatalogViewOwned(root)) {
    catalogView = {};
    Fail(b, L"LIVE_CATALOG_USER_VIEW_CHANGED");
    return;
  }
  if (b->operation == 93) {
    auto saved = catalogView;
    catalogView = {};
    if (!RestoreCatalogView(root, saved)) {
      Fail(b, L"LIVE_CATALOG_RESTORE_UNCONFIRMED");
      return;
    }
    Result(b, L"{\"viewRestored\":true,\"mapMutation\":false}");
    return;
  }
  catalogView.deadline = GetTickCount64() + kCatalogIdleMs;
  auto list = Control(root, 1025, L"SysListView32");
  auto header = list ? reinterpret_cast<HWND>(SendMessageW(list, LVM_GETHEADER, 0, 0)) : nullptr;
  wchar_t label[256]{};
  HDITEMW column{};
  column.mask = HDI_TEXT;
  column.pszText = label;
  column.cchTextMax = 256;
  // Switching catalogs refreshes the list asynchronously. Its header must match
  // before any row can serve as evidence for the requested domain.
  if (!header || !SendMessageW(header, HDM_GETITEMW, 0, reinterpret_cast<LPARAM>(&column)) ||
      std::wstring(label) != catalogView.expectedType + L" Name") {
    Result(b, L"{\"ready\":false,\"mapMutation\":false}");
    return;
  }
  const int count = int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0));
  const auto match = FindRawRow(list, count, catalogView.id);
  if (match.state == RawRowState::Ambiguous) {
    Fail(b, L"LIVE_CATALOG_ID_AMBIGUOUS");
    return;
  }
  if (match.state == RawRowState::Missing) {
    Result(b, L"{\"ready\":false,\"scannedRows\":" + std::to_wstring(count) + L",\"mapMutation\":false}");
    return;
  }
  if (match.state == RawRowState::Incomplete) {
    Result(b, L"{\"ready\":false,\"mapMutation\":false}");
    return;
  }
  const auto row = match.index;
  auto origin = Cell(list, row, 1);
  if (origin.empty()) {
    Fail(b, L"LIVE_CATALOG_SOURCE_UNCONFIRMED");
    return;
  }
  Result(b, L"{\"ready\":true,\"domain\":" + Quote(catalogView.domain) + L",\"id\":" +
                Quote(catalogView.id) + L",\"label\":" + Quote(Cell(list, row, 0)) +
                L",\"source\":" + Quote(origin) + L",\"mapMutation\":false}");
}

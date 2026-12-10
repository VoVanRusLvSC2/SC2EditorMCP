// Add a map-local style through the original list popup and Style Properties dialog.
struct FontCreateView {
  HWND source, search, list;
};

static bool FontCreateViewReady(const FontCreateView &view) {
  return view.source && view.search && view.list && IsWindowEnabled(view.source) &&
      IsWindowEnabled(view.search) && IsWindowEnabled(view.list);
}

static std::wstring FontCreateGuard(HWND root, const FontCreateView &view) {
  const int count = ListView_GetItemCount(view.list);
  if (count < 0 || count > 512 || !Text(view.search).empty()) return {};
  std::wstring signature = PlacementTitle(Text(root)) + L":" + Text(view.source) + L":" + std::to_wstring(count);
  for (int i = 0; i < count; ++i) signature += L"\x1e" + Cell(view.list, i, 0);
  return PlacementHash(signature);
}

struct FontCreateDialog {
  HWND root = nullptr, list = nullptr;
  std::wstring id, styleTemplate, token, title;
  ULONGLONG deadline = 0;
  UINT_PTR timer = 0;
  bool menuInvoked = false, answered = false;
  const wchar_t *status = L"not_submitted";
};

static thread_local FontCreateDialog fontCreateDialog;

static void FinishFontCreate(FontCreateDialog &task) {
  KillTimer(nullptr, task.timer);
  task.timer = 0;
}

static void AnswerFontCreateDialog(FontCreateDialog &task, HWND dialog) {
  const auto name = TextVisibleControl(dialog, 13, L"Edit"),
      list = TextVisibleControl(dialog, 14, L"ComboBox"),
      ok = TextVisibleControl(dialog, 11, L"Button"), cancel = TextVisibleControl(dialog, 12, L"Button");
  if (!name || !list || !ok || !cancel || Text(ok) != L"&OK" || Text(cancel) != L"Cancel") return;
  const auto count = SendMessageW(list, CB_GETCOUNT, 0, 0);
  int wanted = -1;
  bool duplicate = false;
  bool complete = count > 0 && count <= 10000;
  for (int i = 0; i < count && complete; ++i) {
    const auto length = SendMessageW(list, CB_GETLBTEXTLEN, i, 0);
    if (length < 0) { complete = false; break; }
    if (length >= 512) continue;
    wchar_t text[512]{};
    if (SendMessageW(list, CB_GETLBTEXT, i, reinterpret_cast<LPARAM>(text)) != length) { complete = false; break; }
    if (!_wcsicmp(text, task.id.c_str())) duplicate = true;
    if (task.styleTemplate == text) wanted = wanted == -1 ? i : -2;
  }
  const wchar_t *status = duplicate ? L"id_exists" : complete && wanted < 0 ? L"template_not_found" : L"not_submitted";
  if (complete && !duplicate && wanted >= 0 && GetTickCount64() < task.deadline && IsWindowEnabled(name) && IsWindowEnabled(list) &&
      SendMessageW(list, CB_SETCURSEL, wanted, 0) == wanted) {
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(14, CBN_SELCHANGE), reinterpret_cast<LPARAM>(list));
    if (SendMessageW(name, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(task.id.c_str())) && Text(name) == task.id &&
        IsWindowEnabled(ok) && GetActiveWindow() == dialog && PostMessageW(ok, BM_CLICK, 0, 0)) {
      task.status = L"submitted";
      task.answered = true;
      return;
    }
  }
  task.status = status;
  task.answered = PostMessageW(cancel, BM_CLICK, 0, 0) != FALSE;
}

static void CALLBACK CompleteFontCreate(HWND, UINT, UINT_PTR timer, DWORD) {
  auto *task = &fontCreateDialog;
  if (task->timer != timer) return;
  if (!IsWindow(task->root) || PlacementTitle(Text(task->root)) != task->title) {
    task->status = L"unknown";
    FinishFontCreate(*task); return;
  }
  GUITHREADINFO input{sizeof(input)};
  if (!GetGUIThreadInfo(GetCurrentThreadId(), &input)) return;
  if (task->answered) {
    if (IsWindowEnabled(task->root) && !input.hwndMenuOwner) FinishFontCreate(*task);
    else if (GetTickCount64() >= task->deadline) { task->status = L"unknown"; FinishFontCreate(*task); }
    return;
  }
  if (task->menuInvoked) {
    const auto dialog = input.hwndActive;
    if (!input.hwndMenuOwner && !IsWindowEnabled(task->root) && dialog && IsWindowEnabled(dialog) &&
        GetWindow(dialog, GW_OWNER) == task->root && Class(dialog) == L"#32770" && Text(dialog) == L"Style Properties") {
      AnswerFontCreateDialog(*task, dialog);
    } else if (GetTickCount64() >= task->deadline) {
      task->status = L"unknown";
      FinishFontCreate(*task);
    }
    return;
  }
  if (GetTickCount64() >= task->deadline) {
    if (input.hwndMenuOwner == task->list) EndMenu();
    FinishFontCreate(*task); return;
  }
  if (input.hwndMenuOwner != task->list || input.hwndActive != task->root) return;
  HWND popup = nullptr;
  HMENU menu = nullptr;
  for (const auto window : Roots()) {
    if (!IsWindowVisible(window) || Class(window) != L"#32768") continue;
    MENUBARINFO info{sizeof(info)};
    if (!GetMenuBarInfo(window, OBJID_CLIENT, 0, &info) || !info.hMenu) continue;
    if (popup) { EndMenu(); return; }
    popup = window;
    menu = info.hMenu;
  }
  if (!popup) return;
  const auto command = CutsceneDirectMenuItem(menu, L"Add Style...");
  if (!command.id || GetSubMenu(menu, command.position)) { EndMenu(); return; }
  constexpr UINT popupSelectItem = 0x01E5;
  SendMessageW(popup, popupSelectItem, command.position, 0);
  const auto flags = GetMenuState(menu, command.position, MF_BYPOSITION);
  if (flags == UINT(-1) || !(flags & MF_HILITE) ||
      !PostMessageW(task->list, WM_KEYDOWN, VK_RETURN, MAKELPARAM(1, MapVirtualKeyW(VK_RETURN, MAPVK_VK_TO_VSC)))) {
    EndMenu(); return;
  }
  task->menuInvoked = true;
  task->deadline = GetTickCount64() + 7000;
}

static void FontStyleCreateExecute(LiveDataRequest *request, HWND root) {
  const std::wstring id = request->unit, field = request->field;
  auto &task = fontCreateDialog;
  if (field == L"font_style_create_status") {
    if (task.root != root || task.token.empty() || task.token != request->token || task.id != id ||
        PlacementTitle(Text(root)) != task.title) {
      Fail(request, L"LIVE_FONT_STYLE_CREATE_CONTEXT_CHANGED"); return;
    }
    Result(request, L"{\"status\":" + Quote(task.timer ? L"opening" : task.status) + L"}"); return;
  }
  const bool write = field == L"font_style_create", verify = field == L"font_style_create_verify";
  const auto state = DocumentRefreshInspect(root);
  if (Text(root).rfind(L"Text - [", 0) != 0 || !FontStyleIdentifier(id) ||
      id.front() == L'.' || id.front() == L'-' || id.front() == L'_' ||
      state.dirty != verify || state.pendingInput || state.pendingXml || GetCapture() || task.timer) {
    Fail(request, L"LIVE_FONT_STYLE_CREATE_CONTEXT_CHANGED"); return;
  }
  if (!TextSelectTab(root, L"Font Styles", !write && !verify)) {
    Fail(request, L"LIVE_FONT_STYLE_TAB_UNAVAILABLE"); return;
  }
  const FontCreateView view{TextVisibleControl(root, 14, L"ComboBox"),
    TextVisibleControl(root, 16, L"Edit"), TextVisibleControl(root, 24, L"SysListView32")};
  if (!FontCreateViewReady(view)) { Fail(request, L"LIVE_FONT_STYLE_VIEW_UNAVAILABLE"); return; }
  if (!TriggerTextLocalSource(root, view.source)) {
    if (write || verify || !TextChooseLocalSource(root, view.source)) {
      Fail(request, L"LIVE_FONT_STYLE_SOURCE_UNCONFIRMED"); return;
    }
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  const auto filter = Text(view.search);
  const auto rows = ListView_GetItemCount(view.list);
  if (verify) {
    if (filter.empty() && std::to_wstring(rows) == request->expected && TriggerTextFilter(view.search, id)) {
      SendMessageW(view.search, EM_SETMODIFY, FALSE, 0);
    } else if (filter == id && rows > 0 && rows <= 512) {
      int match = -1;
      for (int i = 0; i < rows; ++i) {
        const auto label = Cell(view.list, i, 0);
        if (!label.empty() && id.rfind(label, 0) == 0) match = match == -1 ? i : -2;
      }
      if (match >= 0 && TriggerTextSelect(view.list, match)) {
        SetFocus(view.list);
        Result(request, L"{\"status\":\"created\"}"); return;
      }
    }
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  if (!write && !filter.empty()) {
    if (!TriggerTextFilter(view.search, L"")) { Fail(request, L"LIVE_FONT_STYLE_SEARCH_CHANGED"); return; }
    SendMessageW(view.search, EM_SETMODIFY, FALSE, 0);
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  const auto guard = FontCreateGuard(root, view);
  if (!write) {
    if (guard.empty() || std::to_wstring(rows) != request->expected) {
      Result(request, L"{\"status\":\"pending\"}"); return;
    }
    Result(request, L"{\"status\":\"ready\",\"guard\":" + Quote(guard) + L"}"); return;
  }
  if (guard.empty() || guard != request->expected || !request->token[0]) {
    Fail(request, L"LIVE_FONT_STYLE_CREATE_CONTEXT_CHANGED"); return;
  }
  RECT listRect{}, headerRect{};
  const auto header = ListView_GetHeader(view.list);
  if (!header || !GetWindowRect(header, &headerRect) || !GetWindowRect(view.list, &listRect) ||
      headerRect.bottom + 5 >= listRect.bottom || listRect.right - listRect.left < 20) {
    Fail(request, L"LIVE_FONT_STYLE_VIEW_UNAVAILABLE"); return;
  }
  SetActiveWindow(root);
  SetFocus(view.list);
  if (GetActiveWindow() != root || GetFocus() != view.list || FontCreateGuard(root, view) != guard ||
      !TriggerTextLocalSource(root, view.source) || DocumentRefreshInspect(root).dirty) {
    Fail(request, L"LIVE_FONT_STYLE_CREATE_CONTEXT_CHANGED"); return;
  }
  task = {root, view.list, id, request->value[0] ? request->value : L"(None)", request->token,
          PlacementTitle(Text(root)), GetTickCount64() + 3000};
  task.timer = SetTimer(nullptr, 0, 35, CompleteFontCreate);
  if (!task.timer) { Fail(request, L"LIVE_FONT_STYLE_CREATE_UNAVAILABLE"); return; }
  if (!PostMessageW(view.list, WM_CONTEXTMENU, reinterpret_cast<WPARAM>(view.list),
      MAKELPARAM(listRect.left + 12, headerRect.bottom + 5))) {
    FinishFontCreate(task);
    Fail(request, L"LIVE_FONT_STYLE_CREATE_UNAVAILABLE"); return;
  }
  Result(request, L"{\"status\":\"opening\"}");
}

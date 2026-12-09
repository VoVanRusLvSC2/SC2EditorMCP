// Add one map-owned DOCSTR entry through the original Text Editor.
struct PendingNativeText {
  enum class Phase { added, renaming, nameSubmitted, findRenamed, verifying, valueReady };
  HWND root = nullptr;
  std::wstring token, name, locale, value;
  std::vector<std::wstring> originalRows;
  ULONGLONG deadline = 0;
  Phase phase = Phase::added;
};
static thread_local PendingNativeText pendingNativeText;

static HWND TextInlineLabel(HWND root, HWND list) {
  const auto native = reinterpret_cast<HWND>(SendMessageW(list, LVM_GETEDITCONTROL, 0, 0));
  return native ? native : TextVisibleControl(root, 65535, L"Edit");
}

static bool CommitTextEntryValue(HWND root, HWND entry, const std::wstring &value) {
  if (!SendMessageW(entry, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(value.c_str()))) return false;
  SendMessageW(entry, EM_SETMODIFY, TRUE, 0);
  SendMessageW(root, WM_COMMAND, MAKEWPARAM(25, EN_CHANGE), reinterpret_cast<LPARAM>(entry));
  SendMessageW(root, WM_COMMAND, MAKEWPARAM(25, EN_KILLFOCUS), reinterpret_cast<LPARAM>(entry));
  if (Text(entry) != value || !DocumentRefreshInspect(root).dirty) return false;
  SendMessageW(entry, EM_SETMODIFY, FALSE, 0);
  return true;
}

// The original Text Editor records Add, Change ID and Edit Value separately.
// Keep their order intact and use only that verified group while its view owns it.
struct TextCreateHistory {
  HWND root = nullptr;
  std::wstring title, key, locale, value, rowId;
  bool created = true, moving = false;
};
static thread_local TextCreateHistory textCreateHistory;

static LocalizedTextView TextCreateHistoryView(HWND root) {
  return {TextVisibleControl(root, 16, L"Edit"), TextVisibleControl(root, 14, L"ComboBox"),
          TextVisibleControl(root, 23, L"SysListView32"), TextVisibleControl(root, 25, L"RichEdit20W")};
}

static const wchar_t *TextCreateHistorySide(HWND root) {
  auto &group = textCreateHistory;
  if (group.root != root || group.moving) return L"";
  const auto view = TextCreateHistoryView(root);
  std::wstring active, registered;
  if (group.title != PlacementTitle(Text(root)) || !IsWindowEnabled(root) ||
      !TextSelectTab(root, L"Text", false) || !IsWindowVisible(view.list) || !IsWindowEnabled(view.list) ||
      !IsWindowVisible(view.entry) || !TriggerTextLocalSource(root, view.source) || GetCapture() ||
      ReadTriggerLocales(root, active, registered, false) || group.locale != active ||
      TextInlineLabel(root, view.list) || Text(view.search) != group.key ||
      (GetFocus() == view.search && SendMessageW(view.search, EM_GETMODIFY, 0, 0)) ||
      (GetFocus() == view.entry && SendMessageW(view.entry, EM_GETMODIFY, 0, 0))) {
    group = {};
    return L"";
  }
  const auto count = SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0);
  if (group.created ? count == 1 && TriggerTextSelected(view.list) == 0 && Text(view.entry) == group.value &&
                      Cell(view.list, 0, 1) == group.rowId
                    : count == 0 && Text(view.entry).empty())
    return group.created ? L"created" : L"removed";
  group = {};
  return L"";
}

static bool TextHistoryAction(HWND root, UINT id, const wchar_t *label) {
  const auto main = GetMenu(root);
  const auto edit = ModuleNamedSubmenu(main, L"Edit");
  int index = 0;
  while (index < GetMenuItemCount(main) && GetSubMenu(main, index) != edit) ++index;
  if (!edit || index >= GetMenuItemCount(main)) return false;
  SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(edit), MAKELPARAM(index, FALSE));
  wchar_t raw[128]{};
  if (!GetMenuStringW(edit, id, raw, std::size(raw), MF_BYCOMMAND)) return false;
  auto visible = Clean(raw);
  const auto last = visible.find_last_not_of(L" ");
  if (last == visible.npos || visible.substr(0, last + 1) != label) return false;
  const auto state = GetMenuState(edit, id, MF_BYCOMMAND);
  return state != UINT(-1) && !(state & (MF_DISABLED | MF_GRAYED));
}

static bool TextCreateHistoryMessage(HWND root, UINT message, WPARAM wp, LPARAM lp) {
  auto &group = textCreateHistory;
  if (group.root != root || group.moving) return false;
  if (message == WM_NCDESTROY || (message == WM_ACTIVATE && LOWORD(wp) == WA_INACTIVE)) {
    group = {};
    return false;
  }
  if (message != WM_COMMAND) return false;
  if (lp) {
    // The RichEdit posts its own EN_CHANGE after the adapter's synchronous
    // commit. A notification of the already verified value adds no new edit.
    if (HIWORD(wp) == EN_CHANGE && LOWORD(wp) == 25 &&
        reinterpret_cast<HWND>(lp) == TextCreateHistoryView(root).entry &&
        Text(reinterpret_cast<HWND>(lp)) == (group.created ? group.value : L"")) return false;
    if (HIWORD(wp) == EN_CHANGE || HIWORD(wp) == CBN_SELCHANGE) group = {};
    return false;
  }

  const bool undo = group.created;
  // Only process a menu command, leaving focused text editors their own Undo.
  const auto focusClass = Class(GetFocus());
  if (focusClass == L"Edit" || focusClass == L"RichEdit20W" || focusClass == L"ComboBox") {
    group = {};
    return false;
  }
  const wchar_t *undoLabels[] = {L"Undo", L"Undo Change Text ID", L"Undo Add Text Item"};
  const wchar_t *redoLabels[] = {L"Redo Add Text Item", L"Redo Change Text ID", L"Redo"};
  const auto &labels = undo ? undoLabels : redoLabels;
  const UINT id = undo ? 80 : 81;
  // 98745 dispatches the same IDs from the Edit menu and its accelerators.
  if (LOWORD(wp) != id) {
    group = {};
    return false;
  }
  if (!*TextCreateHistorySide(root)) return false;
  if (!TextHistoryAction(root, id, labels[0])) {
    group = {};
    return false;
  }

  group.moving = true;
  SendMessageW(root, message, wp, lp);
  for (size_t step = 1; step < std::size(labels); ++step) {
    if (!TextHistoryAction(root, id, labels[step])) {
      group = {};
      return true; // One or more original steps were already submitted.
    }
    SendMessageW(root, WM_COMMAND, id, 0);
  }
  if (!undo) {
    const auto view = TextCreateHistoryView(root);
    if (view.list && SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) == 1)
      TriggerTextSelect(view.list, 0);
  }
  group.created = !undo;
  group.moving = false;
  return true;
}

static std::vector<std::wstring> TextCreateRows(HWND list, LRESULT count) {
  std::vector<std::wstring> rows;
  for (int index = 0; index < count; ++index)
    rows.push_back(Cell(list, index, 1) + L"\x1f" + Cell(list, index, 0));
  return rows;
}

static void TextCreateContinue(LiveDataRequest *request, HWND root) {
  auto &pending = pendingNativeText;
  std::wstring active, registered;
  if (pending.root != root || pending.token != request->token || pending.deadline < GetTickCount64() ||
      GetCapture() || ReadTriggerLocales(root, active, registered) || pending.locale != active) {
    Fail(request, L"LIVE_TEXT_CREATE_PENDING_CONTEXT_CHANGED"); return;
  }
  const auto box = TextVisibleControl(root, 14, L"ComboBox"), search = TextVisibleControl(root, 16, L"Edit"),
      list = TextVisibleControl(root, 23, L"SysListView32"), entry = TextVisibleControl(root, 25, L"RichEdit20W");
  const auto id = L"DOCSTR_" + pending.name;
  const bool filtered = pending.phase == PendingNativeText::Phase::findRenamed ||
                        pending.phase == PendingNativeText::Phase::verifying ||
                        pending.phase == PendingNativeText::Phase::valueReady;
  if (!TextSelectTab(root, L"Text", false) || !box || !search || !list || !entry ||
      !TriggerTextLocalSource(root, box) || Text(search) != (filtered ? id : L"")) {
    Fail(request, L"LIVE_TEXT_CREATE_VIEW_CHANGED"); return;
  }
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  const auto row = TriggerTextSelected(list);
  const auto wait = [&] {
    static constexpr const wchar_t *phases[] = {
      L"added", L"renaming", L"nameSubmitted", L"findRenamed", L"verifying", L"valueReady",
    };
    Result(request, L"{\"status\":\"pending\",\"phase\":" + Quote(phases[static_cast<int>(pending.phase)]) +
        L",\"count\":" + std::to_wstring(count) + L",\"selected\":" + std::to_wstring(row) + L"}");
  };
  const auto label = TextInlineLabel(root, list);
  switch (pending.phase) {
    case PendingNativeText::Phase::added: {
      if (count != static_cast<LRESULT>(pending.originalRows.size() + 1)) { wait(); return; }
      const auto rows = TextCreateRows(list, count);
      const auto difference = std::mismatch(pending.originalRows.begin(), pending.originalRows.end(), rows.begin());
      const auto index = static_cast<int>(difference.second - rows.begin());
      if (!std::equal(difference.first, pending.originalRows.end(), difference.second + 1, rows.end()) ||
          std::count(rows.begin(), rows.end(), rows[index]) != 1) {
        Fail(request, L"LIVE_TEXT_CREATE_NEW_ROW_AMBIGUOUS"); return;
      }
      if (row != index) {
        if (!TriggerTextSelect(list, index)) { Fail(request, L"LIVE_TEXT_CREATE_ROW_SELECTION_FAILED"); return; }
        wait(); return;
      }
      if (Text(entry) != L"Insert Text" || (!label && !Invoke(root, L"Change Text ID"))) {
        Fail(request, L"LIVE_TEXT_CREATE_NEW_ROW_UNCONFIRMED"); return;
      }
      pending.phase = PendingNativeText::Phase::renaming;
      wait(); return;
    }
    case PendingNativeText::Phase::renaming: {
      if (!label) { wait(); return; }
      auto generated = Text(label);
      if (generated.rfind(L"DOCSTR_", 0) == 0) generated.erase(0, 7);
      if (Class(label) != L"Edit" || GetFocus() != label || generated.empty() ||
          !std::all_of(generated.begin(), generated.end(), [](wchar_t c) { return c >= L'0' && c <= L'9'; }) ||
          !SendMessageW(label, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(pending.name.c_str())) ||
          Text(label) != pending.name || !PostMessageW(label, WM_KEYDOWN, VK_RETURN, 1)) {
        Fail(request, L"LIVE_TEXT_CREATE_INLINE_ID_UNCONFIRMED"); return;
      }
      pending.phase = PendingNativeText::Phase::nameSubmitted;
      wait(); return;
    }
    case PendingNativeText::Phase::nameSubmitted:
      if (label) { wait(); return; }
      if (!TriggerTextFilter(search, id)) {
        Fail(request, L"LIVE_TEXT_CREATE_ID_COMMIT_UNCONFIRMED"); return;
      }
      SendMessageW(search, EM_SETMODIFY, FALSE, 0);
      pending.phase = PendingNativeText::Phase::findRenamed;
      wait(); return;
    case PendingNativeText::Phase::findRenamed: {
      const auto abbreviated = Cell(list, 0, 1);
      if (count != 1 || abbreviated.empty() || id.rfind(abbreviated, 0) != 0) { wait(); return; }
      if (row != 0) {
        if (!TriggerTextSelect(list, 0)) { Fail(request, L"LIVE_TEXT_CREATE_ROW_SELECTION_FAILED"); return; }
        wait(); return;
      }
      if (!Invoke(root, L"Change Text ID")) {
        Fail(request, L"LIVE_TEXT_CREATE_ID_COMMIT_UNCONFIRMED"); return;
      }
      pending.phase = PendingNativeText::Phase::verifying;
      wait(); return;
    }
    case PendingNativeText::Phase::verifying: {
      if (!label) { wait(); return; }
      const auto renamed = Text(label);
      if (GetFocus() != label || (renamed != id && renamed != pending.name) ||
          !PostMessageW(label, WM_KEYDOWN, VK_ESCAPE, 1)) {
        Fail(request, L"LIVE_TEXT_CREATE_EXACT_ID_UNCONFIRMED"); return;
      }
      pending.phase = PendingNativeText::Phase::valueReady;
      wait(); return;
    }
    case PendingNativeText::Phase::valueReady:
      if (label || count != 1) { wait(); return; }
      if (row != 0) {
        if (!TriggerTextSelect(list, 0)) { Fail(request, L"LIVE_TEXT_CREATE_ROW_SELECTION_FAILED"); return; }
        wait(); return;
      }
      break;
  }
  if (!IsWindowEnabled(entry) || (GetWindowLongW(entry, GWL_STYLE) & ES_READONLY)) {
    Fail(request, L"LIVE_TEXT_CREATE_VALUE_CONTROL_UNAVAILABLE"); return;
  }
  if (!CommitTextEntryValue(root, entry, pending.value)) {
    Fail(request, L"LIVE_TEXT_CREATE_VALUE_UNCONFIRMED"); return;
  }
  textCreateHistory = {};
  if (TextHistoryAction(root, 80, L"Undo"))
    textCreateHistory = {root, PlacementTitle(Text(root)), id, pending.locale, pending.value, Cell(list, 0, 1)};
  pending = {};
  Result(request, L"{\"status\":\"created\",\"id\":" + Quote(id) + L",\"groupedHistory\":" +
      (TextCreateHistorySide(root)[0] ? L"true}" : L"false}"));
}

static void TextCreateExecute(LiveDataRequest *request, HWND root) {
  const bool write = request->operation == 69;
  const auto state = DocumentRefreshInspect(root);
  const std::wstring name = request->unit, locale = request->value;
  const std::wstring value = write ? request->result : L"";
  auto &pending = pendingNativeText;
  std::wstring active, registered;
  if (Text(root).rfind(L"Text - [", 0) != 0 || state.dirty || state.pendingXml || state.pendingInput ||
      GetCapture() || ReadTriggerLocales(root, active, registered) || active != locale ||
      name.empty() || name.size() > 96 || name.find(L"//") != name.npos ||
      std::any_of(name.begin(), name.end(), [](wchar_t c) {
        return !(c >= L'A' && c <= L'Z') && !(c >= L'a' && c <= L'z') &&
               !(c >= L'0' && c <= L'9') && c != L'_' && c != L'/' && c != L'.' && c != L'-';
      }) || !TriggerTextSafeValue(value)) {
    Fail(request, L"LIVE_TEXT_CREATE_CLEAN_LOCALE_REQUIRED"); return;
  }
  if (!TextSelectTab(root, L"Text", !write)) {
    Fail(request, L"LIVE_TEXT_CREATE_TAB_UNAVAILABLE"); return;
  }
  const auto box = TextVisibleControl(root, 14, L"ComboBox"), search = TextVisibleControl(root, 16, L"Edit"),
      list = TextVisibleControl(root, 23, L"SysListView32"), entry = TextVisibleControl(root, 25, L"RichEdit20W");
  if (!box || !search || !list || !entry || !IsWindowEnabled(root) || !IsWindowEnabled(box) ||
      !IsWindowEnabled(search) || !IsWindowEnabled(list) || TextInlineLabel(root, list)) {
    Fail(request, L"LIVE_TEXT_CREATE_VIEW_UNAVAILABLE"); return;
  }
  for (const int filterId : {21, 22}) {
    if (Text(TextVisibleControl(root, filterId, L"ComboBox")) != L"(Any)") {
      Fail(request, L"LIVE_TEXT_CREATE_NEEDS_UNFILTERED_LIST"); return;
    }
  }
  if (!TriggerTextLocalSource(root, box)) {
    if (write || !TextChooseLocalSource(root, box)) {
      Fail(request, L"LIVE_TEXT_CREATE_SOURCE_UNCONFIRMED"); return;
    }
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  if (!Text(search).empty()) {
    if (write || !TriggerTextFilter(search, L"")) {
      Fail(request, L"LIVE_TEXT_CREATE_FILTER_CHANGED"); return;
    }
    SendMessageW(search, EM_SETMODIFY, FALSE, 0);
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  const auto selected = TriggerTextSelected(list);
  if (count < 0 || count >= 4096 || selected >= count ||
      (selected >= 0 && SendMessageW(list, LVM_GETNEXTITEM, selected, LVNI_SELECTED) >= 0)) {
    Fail(request, L"LIVE_TEXT_CREATE_LIST_BOUND"); return;
  }
  const auto guard = PlacementHash(PlacementTitle(Text(root)) + L":" + locale + L":" + name + L":" +
      std::to_wstring(reinterpret_cast<uintptr_t>(list)) + L":" + std::to_wstring(count) + L":" +
      std::to_wstring(selected) + L":" + (selected < 0 ? L"" : Cell(list, static_cast<int>(selected), 1)));
  if (!write) {
    Result(request, L"{\"status\":\"ready\",\"guard\":" + Quote(guard) + L"}"); return;
  }
  SetActiveWindow(root);
  SetFocus(list);
  const auto originalRows = TextCreateRows(list, count);
  if (wcslen(request->token) != 36 || (pending.root && pending.deadline >= GetTickCount64()) ||
      guard != request->expected || GetFocus() != list || !Invoke(root, L"Add Text")) {
    Result(request, L"{\"status\":\"not_submitted\"}"); return;
  }
  pending = {root, request->token, name, locale, value, originalRows, GetTickCount64() + 15000};
  Result(request, L"{\"status\":\"pending\"}");
}

// Select one exact map-owned text ID for native value edits and removal.
struct TextEntrySelection {
  enum class Phase { locate, readId, waitForList, submitted };
  HWND root = nullptr, list = nullptr;
  std::wstring token, key, locale, rowId, entry, guard, replacement;
  ULONGLONG deadline = 0;
  Phase phase = Phase::locate;
  bool refreshedSelection = false;
};
static thread_local TextEntrySelection textEntrySelection;

static std::wstring TextEntryGuard(HWND root, const LocalizedTextView &view,
                                   const TextEntrySelection &selection) {
  if (view.list != selection.list || Text(view.search) != selection.key ||
      SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) != 1 || TriggerTextSelected(view.list) != 0 ||
      Cell(view.list, 0, 1) != selection.rowId || Text(view.entry) != selection.entry ||
      TextInlineLabel(root, view.list)) return L"";
  return PlacementHash(PlacementTitle(Text(root)) + L":" + selection.token + L":" + selection.locale +
      L":" + selection.key + L":" + std::to_wstring(reinterpret_cast<uintptr_t>(view.list)) + L":" + selection.entry);
}

// Menu command numbers vary with the active editor modules on build 98745.
// Recheck the Data submenu immediately before dispatching the alternate ID.
static bool TextRemoveCommand(HWND root, const MenuCommand &command) {
  if (!command.menu || command.position < 0 ||
      GetMenuItemID(command.menu, command.position) != command.id) return false;
  if (command.id == 214) return true;
  if (command.id != 217 || command.position != 1 ||
      ModuleNamedSubmenu(GetMenu(root), L"Data") != command.menu) return false;
  const wchar_t *names[] = {L"Add Text", L"Remove Text", L"Duplicate Text", L"Change Text ID"};
  for (int i = 0; i < 4; ++i) {
    wchar_t caption[128]{};
    if (GetMenuItemID(command.menu, i) != 216u + i ||
        !GetMenuStringW(command.menu, i, caption, std::size(caption), MF_BYPOSITION) ||
        Clean(caption) != names[i]) return false;
  }
  return true;
}

static void TextEntryExecute(LiveDataRequest *request, HWND root) {
  const bool write = request->operation == 69;
  const bool edit = !wcscmp(request->field, L"text_value_set") || !wcscmp(request->field, L"text_value_observe");
  const bool observe = !wcscmp(request->field, L"text_remove_observe") || !wcscmp(request->field, L"text_value_observe");
  const std::wstring key = request->unit, locale = request->value, token = request->token;
  const auto pendingReply = [&] { Result(request, L"{\"status\":\"pending\"}"); };
  if (!TextSelectTab(root, L"Text", !write && !observe) || key.rfind(L"DOCSTR_", 0) != 0 || key.size() <= 7 ||
      key.size() > 103 || token.size() != 36 || GetCapture()) {
    Fail(request, L"LIVE_TEXT_REMOVE_CONTEXT_CHANGED"); return;
  }
  const auto state = DocumentRefreshInspect(root);
  const auto view = TextCreateHistoryView(root);
  auto &selection = textEntrySelection;
  const bool ownsSelection = selection.root == root && selection.locale == locale &&
      selection.key == key && selection.token == token && selection.deadline > GetTickCount64();
  const auto label = TextInlineLabel(root, view.list);
  std::wstring active, registered;
  if (observe) {
    if (!ownsSelection || selection.phase != TextEntrySelection::Phase::submitted ||
        edit != !selection.replacement.empty() ||
        view.list != selection.list || label || !TriggerTextLocalSource(root, view.source) ||
        Text(view.search) != key || ReadTriggerLocales(root, active, registered) || active != locale) {
      Fail(request, L"LIVE_TEXT_REMOVE_READBACK_CONTEXT_CHANGED"); return;
    }
    const auto count = SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0);
    // Do not return user text, IDs or arbitrary menu strings in diagnostics.
    const wchar_t *waiting = nullptr;
    if (!state.dirty) waiting = L"document_dirty";
    else if (count != (edit ? 1 : 0)) waiting = L"row_count";
    else if (edit && TriggerTextSelected(view.list) != 0) waiting = L"selection";
    else if (edit && Cell(view.list, 0, 1) != selection.rowId) waiting = L"row_id";
    else if (edit && Text(view.entry) != selection.replacement) waiting = L"entry_value";
    // Editor 98745 can expose the Text Entry Undo (83) instead of module Undo (80).
    // Only accept it after the submitted edit's exact row and replacement matched.
    else if (edit ? !TextHistoryAction(root, 83, L"Undo") && !TextHistoryAction(root, 80, L"Undo")
                  : !TextHistoryAction(root, 80, L"Undo Remove Text Item") &&
                    !TextHistoryAction(root, 83, L"Undo Remove Text Item"))
      waiting = L"undo_action";
    if (waiting) {
      Result(request, std::wstring(L"{\"status\":\"pending\",\"waitingFor\":\"") + waiting + L"\"}");
      return;
    }
    selection = {};
    Result(request, edit ? L"{\"status\":\"edited\"}" : L"{\"status\":\"removed\"}");
    return;
  }
  if (state.dirty || state.pendingXml || (state.pendingInput && !(ownsSelection && label &&
      selection.phase == TextEntrySelection::Phase::readId && GetFocus() == label)) ||
      ReadTriggerLocales(root, active, registered) || active != locale ||
      !IsWindowEnabled(view.source) || !IsWindowEnabled(view.search) || !IsWindowEnabled(view.list) ||
      !IsWindowVisible(view.entry)) {
    Fail(request, L"LIVE_TEXT_REMOVE_CLEAN_LOCALE_REQUIRED"); return;
  }
  if (write) {
    const std::wstring replacement = edit ? request->result : L"";
    if (!ownsSelection || selection.phase != TextEntrySelection::Phase::waitForList ||
        selection.guard.empty() || selection.guard != request->expected ||
        !TriggerTextLocalSource(root, view.source) || TextEntryGuard(root, view, selection) != selection.guard ||
        (edit && (replacement.empty() || !TriggerTextSafeValue(replacement) || replacement == selection.entry ||
                  !IsWindowEnabled(view.entry) || (GetWindowLongW(view.entry, GWL_STYLE) & ES_READONLY)))) {
      if (ownsSelection && selection.phase == TextEntrySelection::Phase::waitForList) selection = {};
      Result(request, L"{\"status\":\"not_submitted\"}"); return;
    }
    SetActiveWindow(root);
    SetFocus(view.list);
    if (edit) {
      if (GetFocus() != view.list || TextEntryGuard(root, view, selection) != selection.guard) {
        selection = {};
        Result(request, L"{\"status\":\"not_submitted\"}"); return;
      }
      selection.phase = TextEntrySelection::Phase::submitted;
      selection.replacement = replacement;
      if (!CommitTextEntryValue(root, view.entry, replacement)) {
        Fail(request, L"LIVE_TEXT_VALUE_COMMIT_UNCONFIRMED"); return;
      }
      Result(request, L"{\"status\":\"submitted\"}");
      return;
    }
    const auto menu = GetMenu(root);
    SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
    const auto command = Command(root, menu, L"Remove Text");
    const auto flags = TextRemoveCommand(root, command) ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
    if (GetFocus() != view.list || flags == UINT(-1) || (flags & (MF_DISABLED | MF_GRAYED)) ||
        TextEntryGuard(root, view, selection) != selection.guard) {
      selection = {};
      Result(request, L"{\"status\":\"not_submitted\"}"); return;
    }
    selection.phase = TextEntrySelection::Phase::submitted;
    SendMessageW(root, WM_COMMAND, command.id, 0);
    Result(request, L"{\"status\":\"submitted\"}");
    return;
  }
  if (!ownsSelection) {
    if (label || (selection.root && selection.deadline > GetTickCount64())) {
      Fail(request, L"LIVE_TEXT_REMOVE_SELECTION_BUSY"); return;
    }
    selection = {};
    selection.root = root;
    selection.list = view.list;
    selection.token = token;
    selection.key = key;
    selection.locale = locale;
    selection.deadline = GetTickCount64() + 15000;
  }
  if (!TriggerTextLocalSource(root, view.source)) {
    if (selection.phase != TextEntrySelection::Phase::locate || !TextChooseLocalSource(root, view.source)) {
      Fail(request, L"LIVE_TEXT_REMOVE_SOURCE_CHANGED"); return;
    }
    pendingReply(); return;
  }
  if (Text(view.search) != key) {
    if (selection.phase != TextEntrySelection::Phase::locate || !TriggerTextFilter(view.search, key)) {
      Fail(request, L"LIVE_TEXT_REMOVE_FILTER_CHANGED"); return;
    }
    SendMessageW(view.search, EM_SETMODIFY, FALSE, 0);
    pendingReply(); return;
  }
  switch (selection.phase) {
    case TextEntrySelection::Phase::locate: {
      if (label || SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) != 1) { pendingReply(); return; }
      const auto abbreviated = Cell(view.list, 0, 1);
      if (abbreviated.empty() || key.rfind(abbreviated, 0) != 0) { pendingReply(); return; }
      if (TriggerTextSelected(view.list) != 0) {
        if (!TriggerTextSelect(view.list, 0)) { Fail(request, L"LIVE_TEXT_REMOVE_SELECTION_CHANGED"); return; }
        pendingReply(); return;
      }
      SetActiveWindow(root);
      SetFocus(view.list);
      if (GetFocus() != view.list) {
        Fail(request, L"LIVE_TEXT_REMOVE_ID_UNAVAILABLE"); return;
      }
      if (!Invoke(root, L"Change Text ID")) {
        // The list can retain its selected bit while the Text module clears
        // the entry selection during a locale export or save.
        if (!selection.refreshedSelection && TriggerTextSelect(view.list, 0)) {
          selection.refreshedSelection = true;
          pendingReply(); return;
        }
        selection = {};
        Fail(request, L"LIVE_TEXT_REMOVE_ID_UNAVAILABLE"); return;
      }
      selection.phase = TextEntrySelection::Phase::readId;
      pendingReply(); return;
    }
    case TextEntrySelection::Phase::readId: {
      if (!label) { pendingReply(); return; }
      const auto id = Text(label);
      const bool exact = id == key || (id.rfind(L"DOCSTR_", 0) != 0 && L"DOCSTR_" + id == key);
      if (GetFocus() != label || !PostMessageW(label, WM_KEYDOWN, VK_ESCAPE, 1) || !exact) {
        selection = {};
        Fail(request, L"LIVE_TEXT_REMOVE_EXACT_ID_REQUIRED"); return;
      }
      selection.rowId = Cell(view.list, 0, 1);
      selection.entry = Text(view.entry);
      selection.phase = TextEntrySelection::Phase::waitForList;
      pendingReply(); return;
    }
    case TextEntrySelection::Phase::waitForList:
      selection.guard = TextEntryGuard(root, view, selection);
      if (selection.guard.empty()) { pendingReply(); return; }
      Result(request, L"{\"status\":\"ready\",\"guard\":" + Quote(selection.guard) +
          L",\"value\":" + Quote(selection.entry) + L"}");
      return;
    case TextEntrySelection::Phase::submitted:
      Fail(request, L"LIVE_TEXT_REMOVE_ALREADY_SUBMITTED");
      return;
  }
}

// Select one exact map-owned text ID before using the original Remove Text command.
struct TextRemovalSelection {
  enum class Phase { locate, readId, waitForList, submitted };
  HWND root = nullptr, list = nullptr;
  std::wstring token, key, locale, rowId, entry, guard;
  ULONGLONG deadline = 0;
  Phase phase = Phase::locate;
};
static thread_local TextRemovalSelection textRemovalSelection;

static std::wstring TextRemovalGuard(HWND root, const LocalizedTextView &view,
                                    const TextRemovalSelection &selection) {
  if (view.list != selection.list || Text(view.search) != selection.key ||
      SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) != 1 || TriggerTextSelected(view.list) != 0 ||
      Cell(view.list, 0, 1) != selection.rowId || Text(view.entry) != selection.entry ||
      TextInlineLabel(root, view.list)) return L"";
  return PlacementHash(PlacementTitle(Text(root)) + L":" + selection.token + L":" + selection.locale +
      L":" + selection.key + L":" + std::to_wstring(reinterpret_cast<uintptr_t>(view.list)) + L":" + selection.entry);
}

static void TextRemoveExecute(LiveDataRequest *request, HWND root) {
  const bool write = request->operation == 69;
  const bool observe = !wcscmp(request->field, L"text_remove_observe");
  const std::wstring key = request->unit, locale = request->value, token = request->token;
  const auto pendingReply = [&] { Result(request, L"{\"status\":\"pending\"}"); };
  if (!TextSelectTab(root, L"Text", !write && !observe) || key.rfind(L"DOCSTR_", 0) != 0 || key.size() <= 7 ||
      key.size() > 103 || token.size() != 36 || GetCapture()) {
    Fail(request, L"LIVE_TEXT_REMOVE_CONTEXT_CHANGED"); return;
  }
  const auto state = DocumentRefreshInspect(root);
  const auto view = TextCreateHistoryView(root);
  auto &selection = textRemovalSelection;
  const bool ownsSelection = selection.root == root && selection.locale == locale &&
      selection.key == key && selection.token == token && selection.deadline > GetTickCount64();
  const auto label = TextInlineLabel(root, view.list);
  std::wstring active, registered;
  if (observe) {
    if (!ownsSelection || selection.phase != TextRemovalSelection::Phase::submitted ||
        view.list != selection.list || label || !TriggerTextLocalSource(root, view.source) ||
        Text(view.search) != key || ReadTriggerLocales(root, active, registered) || active != locale) {
      Fail(request, L"LIVE_TEXT_REMOVE_READBACK_CONTEXT_CHANGED"); return;
    }
    const bool removed = state.dirty && SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) == 0 &&
        TextHistoryAction(root, 80, L"Undo Remove Text Item");
    if (!removed) { pendingReply(); return; }
    selection = {};
    Result(request, L"{\"status\":\"removed\"}");
    return;
  }
  if (state.dirty || state.pendingXml || (state.pendingInput && !(ownsSelection && label &&
      selection.phase == TextRemovalSelection::Phase::readId && GetFocus() == label)) ||
      ReadTriggerLocales(root, active, registered) || active != locale ||
      !IsWindowEnabled(view.source) || !IsWindowEnabled(view.search) || !IsWindowEnabled(view.list) ||
      !IsWindowVisible(view.entry)) {
    Fail(request, L"LIVE_TEXT_REMOVE_CLEAN_LOCALE_REQUIRED"); return;
  }
  if (write) {
    if (!ownsSelection || selection.phase != TextRemovalSelection::Phase::waitForList ||
        selection.guard.empty() || selection.guard != request->expected ||
        !TriggerTextLocalSource(root, view.source) || TextRemovalGuard(root, view, selection) != selection.guard) {
      if (ownsSelection && selection.phase == TextRemovalSelection::Phase::waitForList) selection = {};
      Result(request, L"{\"status\":\"not_submitted\"}"); return;
    }
    SetActiveWindow(root);
    SetFocus(view.list);
    const auto menu = GetMenu(root);
    SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
    const auto command = Command(root, menu, L"Remove Text");
    const auto flags = command.id == 214 ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
    if (GetFocus() != view.list || flags == UINT(-1) || (flags & (MF_DISABLED | MF_GRAYED)) ||
        TextRemovalGuard(root, view, selection) != selection.guard) {
      selection = {};
      Result(request, L"{\"status\":\"not_submitted\"}"); return;
    }
    selection.phase = TextRemovalSelection::Phase::submitted;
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
    if (selection.phase != TextRemovalSelection::Phase::locate || !TextChooseLocalSource(root, view.source)) {
      Fail(request, L"LIVE_TEXT_REMOVE_SOURCE_CHANGED"); return;
    }
    pendingReply(); return;
  }
  if (Text(view.search) != key) {
    if (selection.phase != TextRemovalSelection::Phase::locate || !TriggerTextFilter(view.search, key)) {
      Fail(request, L"LIVE_TEXT_REMOVE_FILTER_CHANGED"); return;
    }
    SendMessageW(view.search, EM_SETMODIFY, FALSE, 0);
    pendingReply(); return;
  }
  switch (selection.phase) {
    case TextRemovalSelection::Phase::locate: {
      if (label || SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) != 1) { pendingReply(); return; }
      const auto abbreviated = Cell(view.list, 0, 1);
      if (abbreviated.empty() || key.rfind(abbreviated, 0) != 0) { pendingReply(); return; }
      if (TriggerTextSelected(view.list) != 0) {
        if (!TriggerTextSelect(view.list, 0)) { Fail(request, L"LIVE_TEXT_REMOVE_SELECTION_CHANGED"); return; }
        pendingReply(); return;
      }
      SetActiveWindow(root);
      SetFocus(view.list);
      if (GetFocus() != view.list || !Invoke(root, L"Change Text ID")) {
        Fail(request, L"LIVE_TEXT_REMOVE_ID_UNAVAILABLE"); return;
      }
      selection.phase = TextRemovalSelection::Phase::readId;
      pendingReply(); return;
    }
    case TextRemovalSelection::Phase::readId: {
      if (!label) { pendingReply(); return; }
      const auto id = Text(label);
      const bool exact = id == key || (id.rfind(L"DOCSTR_", 0) != 0 && L"DOCSTR_" + id == key);
      if (GetFocus() != label || !PostMessageW(label, WM_KEYDOWN, VK_ESCAPE, 1) || !exact) {
        selection = {};
        Fail(request, L"LIVE_TEXT_REMOVE_EXACT_ID_REQUIRED"); return;
      }
      selection.rowId = Cell(view.list, 0, 1);
      selection.entry = Text(view.entry);
      selection.phase = TextRemovalSelection::Phase::waitForList;
      pendingReply(); return;
    }
    case TextRemovalSelection::Phase::waitForList:
      selection.guard = TextRemovalGuard(root, view, selection);
      if (selection.guard.empty()) { pendingReply(); return; }
      Result(request, L"{\"status\":\"ready\",\"guard\":" + Quote(selection.guard) + L"}");
      return;
    case TextRemovalSelection::Phase::submitted:
      Fail(request, L"LIVE_TEXT_REMOVE_ALREADY_SUBMITTED");
      return;
  }
}

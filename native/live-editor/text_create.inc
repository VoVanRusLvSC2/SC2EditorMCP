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
  if (!SendMessageW(entry, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(pending.value.c_str()))) {
    Fail(request, L"LIVE_TEXT_CREATE_VALUE_UNCONFIRMED"); return;
  }
  SendMessageW(entry, EM_SETMODIFY, TRUE, 0);
  SendMessageW(root, WM_COMMAND, MAKEWPARAM(25, EN_CHANGE), reinterpret_cast<LPARAM>(entry));
  SendMessageW(root, WM_COMMAND, MAKEWPARAM(25, EN_KILLFOCUS), reinterpret_cast<LPARAM>(entry));
  if (Text(entry) != pending.value || !DocumentRefreshInspect(root).dirty) {
    Fail(request, L"LIVE_TEXT_CREATE_VALUE_UNCONFIRMED"); return;
  }
  SendMessageW(entry, EM_SETMODIFY, FALSE, 0);
  pending = {};
  Result(request, L"{\"status\":\"created\",\"id\":" + Quote(id) + L"}");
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

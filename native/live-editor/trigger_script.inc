static constexpr int kTriggerScriptLimit = 8192;
static constexpr wchar_t kTriggerCustomScriptOption[] =
    L"Custom Script (Implementation makes use of custom script code entered by the user)";

static bool TriggerScriptText(HWND edit, std::wstring &text) {
  if (SendMessageW(edit, 2137, 0, 0) != CP_UTF8) return false;
  const auto length = SendMessageW(edit, 2006, 0, 0);
  text.clear();
  if (!length) return true;
  if (length < 0 || length > kTriggerScriptLimit * 4) return false;
  std::string bytes;
  return LiveXmlText(edit, bytes, text) && text.size() <= kTriggerScriptLimit;
}

static void TriggerScriptField(LiveDataRequest *request, HWND root) {
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || TriggerPendingUserInput(root)) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_CONTEXT_CHANGED"); return;
  }
  const std::wstring field = request->field;
  const bool write = request->operation == 69;
  const bool mode = field == L"trigger_script_mode" || field == L"trigger_script_mode_read";
  HWND left = Control(root, 28, L"SysTreeView32"), detail = Control(root, 154, L"SysTreeView32");
  if (!left || !detail || !IsWindowVisible(detail) || GetFocus() != detail ||
      !TriggerGraphSingleSelection(left) || !TriggerGraphSingleSelection(detail)) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_PANE_UNAVAILABLE"); return;
  }
  const auto leftModel = ModuleTree(left), detailModel = ModuleTree(detail);
  const auto owner = SendMessageW(left, TVM_GETNEXTITEM, TVGN_CARET, 0),
             current = SendMessageW(detail, TVM_GETNEXTITEM, TVGN_CARET, 0);
  const auto rows = TriggerGraphRows(detail);
  const auto row = std::find_if(rows.begin(), rows.end(), [&](const TriggerGraphRow &item) {
    return item.handle == reinterpret_cast<HTREEITEM>(current) && item.depth == 1;
  });
  if (leftModel.hash.empty() || detailModel.hash.empty() || !owner || !current || row == rows.end() ||
      std::to_wstring(static_cast<uintptr_t>(owner)) != request->unit ||
      std::to_wstring(static_cast<uintptr_t>(current)) != request->value ||
      (mode ? row->text.rfind(L"Options:", 0) != 0 : row->text != L"Custom Script Code")) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_SELECTION_CHANGED"); return;
  }
  const auto treeHash = leftModel.hash + L":" + detailModel.hash;
  const auto identity = treeHash + L":" + request->unit + L":" + request->value;
  if (mode) {
    HWND options = Control(root, 635, L"SysTreeView32");
    const auto model = options ? ModuleTree(options) : ModuleTreeView{};
    if (!options || !IsWindowVisible(options) || !IsWindowEnabled(options) || model.hash.empty()) {
      Fail(request, L"LIVE_TRIGGER_SCRIPT_MODE_UNAVAILABLE"); return;
    }
    HTREEITEM option = nullptr;
    for (const auto &candidate : TriggerGraphRows(options)) {
      if (candidate.text != kTriggerCustomScriptOption) continue;
      if (option) { Fail(request, L"LIVE_TRIGGER_SCRIPT_MODE_AMBIGUOUS"); return; }
      option = candidate.handle;
    }
    const auto checked = option ? (SendMessageW(options, TVM_GETITEMSTATE, reinterpret_cast<WPARAM>(option),
                                                  TVIS_STATEIMAGEMASK) & TVIS_STATEIMAGEMASK) >> 12 : 0;
    if (checked != 1 && checked != 2) { Fail(request, L"LIVE_TRIGGER_SCRIPT_MODE_UNAVAILABLE"); return; }
    const auto fingerprint = PlacementHash(identity + L":" + model.hash);
    if ((write ? fingerprint : treeHash) != request->expected) {
      Fail(request, L"LIVE_TRIGGER_SCRIPT_MODE_CHANGED"); return;
    }
    if (!write) {
      Result(request, L"{\"enabled\":" + std::wstring(checked == 2 ? L"true" : L"false") +
                      L",\"fingerprint\":" + Quote(fingerprint) + L"}");
      return;
    }
    const std::wstring desired = request->result;
    if (desired != L"0" && desired != L"1") { Fail(request, L"LIVE_TRIGGER_SCRIPT_MODE_INVALID"); return; }
    if ((checked == 2) == (desired == L"1")) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
    SetFocus(options);
    SendMessageW(options, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(option));
    if (GetFocus() != options || !TriggerGraphSingleSelection(options) ||
        SendMessageW(options, TVM_GETNEXTITEM, TVGN_CARET, 0) != reinterpret_cast<LPARAM>(option) ||
        !PostMessageW(options, WM_KEYDOWN, VK_SPACE, 1)) {
      Fail(request, L"LIVE_TRIGGER_SCRIPT_MODE_UNCONFIRMED"); return;
    }
    PostMessageW(options, WM_KEYUP, VK_SPACE, 0xc0000001);
    Result(request, L"{\"status\":\"submitted\"}");
    return;
  }
  HWND edit = Control(root, 694, L"Scintilla");
  std::wstring before;
  if (!edit || !IsWindowVisible(edit) || !IsWindowEnabled(edit) || !TriggerScriptText(edit, before)) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_CODE_UNAVAILABLE"); return;
  }
  const auto fingerprint = PlacementHash(identity + L":" + before);
  if ((write ? fingerprint : treeHash) != request->expected) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_CODE_CHANGED"); return;
  }
  const bool modified = SendMessageW(edit, 2159, 0, 0) != 0;
  if (!write) {
    Result(request, L"{\"code\":" + Quote(before) + L",\"fingerprint\":" + Quote(fingerprint) +
                    L",\"modified\":" + (modified ? L"true}" : L"false}"));
    return;
  }
  if (modified || SendMessageW(edit, 2140, 0, 0)) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_MANUAL_BUFFER"); return;
  }
  const std::wstring desired = request->result;
  if (desired.size() > kTriggerScriptLimit || std::any_of(desired.begin(), desired.end(),
      [](wchar_t ch) { return ch < 32 && ch != L'\r' && ch != L'\n' && ch != L'\t'; })) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_CODE_INVALID"); return;
  }
  if (desired == before) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
  const auto length = desired.empty() ? 0 : WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, desired.data(),
      static_cast<int>(desired.size()), nullptr, 0, nullptr, nullptr);
  if (!desired.empty() && length <= 0) { Fail(request, L"LIVE_TRIGGER_SCRIPT_CODE_INVALID"); return; }
  std::string bytes(length + 1, '\0');
  if (length && WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, desired.data(),
      static_cast<int>(desired.size()), bytes.data(), length, nullptr, nullptr) != length) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_CODE_INVALID"); return;
  }
  SendMessageW(edit, 2078, 0, 0); // SCI_BEGINUNDOACTION
  SendMessageW(edit, 2160, 0, -1); // SCI_SETSEL
  SendMessageW(edit, 2170, 0, reinterpret_cast<LPARAM>(bytes.data())); // SCI_REPLACESEL
  SendMessageW(edit, 2079, 0, 0); // SCI_ENDUNDOACTION
  std::wstring after;
  if (!TriggerScriptText(edit, after) || after != desired || Text(root).find(L"*]") == std::wstring::npos) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_CODE_WRITE_UNCONFIRMED"); return;
  }
  SendMessageW(edit, 2014, 0, 0); // SCI_SETSAVEPOINT
  if (SendMessageW(edit, 2159, 0, 0) || Text(root).find(L"*]") == std::wstring::npos) {
    Fail(request, L"LIVE_TRIGGER_SCRIPT_MODEL_UNCONFIRMED"); return;
  }
  Result(request, L"{\"status\":\"submitted\",\"originalDocumentDirty\":true}");
}
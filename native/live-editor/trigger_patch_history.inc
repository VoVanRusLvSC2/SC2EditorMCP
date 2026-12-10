// Track a Trigger Editor patch from before its first native edit.
struct TriggerPatchHistoryLease {
  HWND root = nullptr;
  std::wstring title, token;
  HHOOK input = nullptr, commands = nullptr;
  ULONGLONG deadline = 0;
  wchar_t direction = 0, queued = 0, held = 0;
  bool armed = false, moving = false, dispatched = false, nativeLibraryUndo = false;
  UINT readOnlyCommand = 0, libraryUndoCommand = 0;
  wchar_t textReady = 0;
  enum class LibraryReplay { None, AwaitingImport, Import, Export } libraryReplay = LibraryReplay::None;
  std::wstring invalid;
};
static thread_local TriggerPatchHistoryLease triggerPatchHistory;
// A pending native bridge observation can outlast the poll interval.
static constexpr ULONGLONG kTriggerPatchHistoryIdleMs = 30000;

static void DropTriggerPatchHistory() {
  if (triggerPatchHistory.input) UnhookWindowsHookEx(triggerPatchHistory.input);
  if (triggerPatchHistory.commands) UnhookWindowsHookEx(triggerPatchHistory.commands);
  triggerPatchHistory = {};
}

static bool TriggerPatchHistoryCurrent() {
  const auto &lease = triggerPatchHistory;
  return lease.root && lease.invalid.empty() && GetTickCount64() < lease.deadline &&
         IsWindow(lease.root) && PlacementTitle(Text(lease.root)) == lease.title;
}

static bool InvokeTriggerUsage(const LiveDataRequest *request, HWND root) {
  if (!request->token[0]) return Invoke(root, L"View Usage");
  auto &lease = triggerPatchHistory;
  if (!TriggerPatchHistoryCurrent() || lease.root != root || lease.token != request->token ||
      !lease.armed || !lease.moving || lease.readOnlyCommand) return false;
  return Invoke(root, L"View Usage", false, nullptr, &lease.readOnlyCommand);
}

static bool InvokeTriggerRawView(HWND root) {
  auto &lease = triggerPatchHistory;
  if (!TriggerPatchHistoryCurrent() || lease.root != root || !lease.armed)
    return Invoke(root, L"View Raw Data");
  if (lease.readOnlyCommand) return false;
  lease.deadline = GetTickCount64() + kTriggerPatchHistoryIdleMs;
  return Invoke(root, L"View Raw Data", false, nullptr, &lease.readOnlyCommand);
}

static void InvalidateTriggerRawView(HWND root) {
  auto &lease = triggerPatchHistory;
  if (lease.root == root && lease.armed && lease.invalid.empty())
    lease.invalid = L"raw_view_restore";
}

static LRESULT CALLBACK TriggerPatchHistoryInput(int code, WPARAM remove, LPARAM pointer) {
  auto &lease = triggerPatchHistory;
  if (code == HC_ACTION && remove == PM_REMOVE && lease.root && TriggerPatchHistoryCurrent()) {
    auto &message = *reinterpret_cast<MSG *>(pointer);
    auto key = message.wParam;
    if (message.message == WM_KEYUP && key == lease.held) lease.held = 0;
    if (message.message == WM_KEYDOWN && (key == 'Z' || key == 'Y') &&
        lease.armed && GetActiveWindow() == lease.root &&
        GetAncestor(message.hwnd, GA_ROOT) == lease.root &&
        IsWindowEnabled(lease.root) && !GetCapture() && !TriggerPendingUserInput(lease.root) &&
        (GetKeyState(VK_CONTROL) & 0x8000) && !(GetKeyState(VK_SHIFT) & 0x8000) &&
        !(GetKeyState(VK_MENU) & 0x8000) && !(GetKeyState(VK_LWIN) & 0x8000) &&
        !(GetKeyState(VK_RWIN) & 0x8000)) {
      const auto focusClass = Class(GetFocus());
      const bool textInput = focusClass == L"Edit" || focusClass == L"ComboBox" ||
                             focusClass == L"ComboBoxEx32" || focusClass == L"Scintilla" ||
                             focusClass == L"RichEdit20W" || focusClass == L"RICHEDIT50W";
      if (!textInput && (key == lease.direction || key == lease.held || lease.moving || lease.queued)) {
        if (!(message.lParam & 0x40000000)) {
          const bool first = !lease.moving && !lease.queued;
          if (first) {
            lease.queued = static_cast<wchar_t>(key);
            if (lease.nativeLibraryUndo) lease.deadline = GetTickCount64() + 120000;
          }
          lease.held = static_cast<wchar_t>(key);
          // Let the Editor handle library Undo through its own accelerator.
          if (first && lease.nativeLibraryUndo && key == 'Z')
            return CallNextHookEx(nullptr, code, remove, pointer);
        }
        message.message = WM_NULL;
        message.wParam = message.lParam = 0;
        return CallNextHookEx(nullptr, code, remove, pointer);
      }
    }
    // Outside text inputs retain the original behavior if a user interacts with
    // the editor between commands. Identical menu labels cannot identify edits.
    const bool keyInput = message.message == WM_KEYDOWN &&
        key != VK_CONTROL && key != VK_SHIFT && key != VK_MENU &&
        key != VK_LCONTROL && key != VK_RCONTROL && key != VK_LSHIFT && key != VK_RSHIFT;
    if (keyInput || message.message == WM_SYSKEYDOWN || message.message == WM_LBUTTONDOWN ||
        message.message == WM_RBUTTONDOWN || message.message == WM_MBUTTONDOWN ||
        message.message == WM_NCLBUTTONDOWN || message.message == WM_NCRBUTTONDOWN)
      lease.invalid = L"input_" + std::to_wstring(message.message);
  }
  return CallNextHookEx(nullptr, code, remove, pointer);
}

static LRESULT CALLBACK TriggerPatchHistoryCommands(int code, WPARAM sent, LPARAM pointer) {
  auto &lease = triggerPatchHistory;
  if (code == HC_ACTION && lease.armed && !lease.dispatched && lease.invalid.empty()) {
    const auto &message = *reinterpret_cast<CWPSTRUCT *>(pointer);
    // Control notifications are also sent by read-only tree selection. User
    // input and other adapter operations are guarded at their entry points.
    const auto command = LOWORD(message.wParam);
    const auto replayCommand = componentDialog.historyReplay && componentDialog.root == lease.root &&
        componentDialog.token == lease.token &&
        ((message.hwnd == lease.root && componentDialog.historyCommand && command == componentDialog.historyCommand) ||
         (message.hwnd == componentDialog.active && (command == IDOK || command == IDCANCEL)));
    if (message.message == WM_COMMAND && !message.lParam && !replayCommand) {
      if (message.hwnd == lease.root && lease.libraryUndoCommand && command == lease.libraryUndoCommand &&
          (lease.queued == 'Z' || lease.moving))
        lease.libraryUndoCommand = 0;
      else if (!(lease.readOnlyCommand && message.hwnd == lease.root && command == lease.readOnlyCommand))
        lease.invalid = L"menu_" + std::to_wstring(command);
    }
  }
  return CallNextHookEx(nullptr, code, sent, pointer);
}

static bool ObserveTriggerPatchHistoryOperation(LiveDataRequest *request, HWND root) {
  auto &lease = triggerPatchHistory;
  using Replay = TriggerPatchHistoryLease::LibraryReplay;
  const auto op = request->operation;
  const std::wstring field = request->field;
  const bool replayBegin = op == 51 && !wcscmp(request->value, L"history_replay");
  const bool replayDialog = op >= 52 && op <= 54 && componentDialog.historyReplay &&
                            componentDialog.root == root && componentDialog.token == request->token;
  if (replayBegin || replayDialog) {
    if (TriggerPatchHistoryCurrent() && lease.armed && lease.moving && root == lease.root &&
        lease.direction == 'Y' && lease.token == request->token) {
      if (replayDialog && (lease.libraryReplay == Replay::Import || lease.libraryReplay == Replay::Export)) return true;
      if (replayBegin && field == L"library.import" && lease.libraryReplay == Replay::AwaitingImport) {
        lease.libraryReplay = Replay::Import;
        return true;
      }
      if (replayBegin && field == L"library.export" && lease.libraryReplay == Replay::Import && !componentDialog.input) {
        lease.libraryReplay = Replay::Export;
        return true;
      }
    }
    Fail(request, L"LIVE_TRIGGER_LIBRARY_REPLAY_CONTEXT_CHANGED");
    return false;
  }
  if (!lease.armed || lease.dispatched || !lease.invalid.empty()) return true;
  if ((op == 50 && field != L"module") || op == 55 ||
      (op == 64 && root == lease.root && lease.libraryReplay != Replay::None) ||
      (op == 69 && (field == L"preflight" || field == L"read" || field == L"prepare_create" || field == L"inspect_create")) ||
      (op == kLiveHistoryMenu && root == lease.root && field.empty())) return true;
  lease.invalid = L"operation_" + std::to_wstring(op);
  return true;
}

static bool TakeTriggerPatchHistoryText(const LiveDataRequest *request, HWND root, wchar_t field) {
  auto &lease = triggerPatchHistory;
  if (!TriggerPatchHistoryCurrent() || lease.root != root || lease.token != request->token ||
      (lease.armed && (!lease.moving || lease.textReady != field))) return false;
  lease.textReady = 0;
  return true;
}

static bool TriggerPatchHistoryLabel(const std::wstring &suffix) {
  return suffix == L"New Library" || suffix == L"New Function" || suffix == L"New Folder" || suffix == L"New Trigger" ||
         suffix == L"New Variable" || suffix == L"New Preset Type" || suffix == L"New Record" ||
         suffix == L"New Preset Value" || suffix == L"New Parameter" ||
         suffix == L"Modify Elements" ||
         suffix == L"New Condition" || suffix == L"New Event" ||
         suffix == L"New Action" || suffix == L"Modify Parameters" ||
         suffix == L"Move Elements" || suffix == L"Remove Elements" || suffix == L"Paste Elements" ||
         suffix == L"Hint Text" || suffix == L"Grammar Text" || suffix == L"Localized Text";
}

static UINT TriggerPatchHistoryEnabledCommand(HWND root, const std::wstring &label) {
  HMENU menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto command = Command(root, menu, label);
  if (!command.id) return 0;
  const UINT state = GetMenuState(command.menu, command.position, MF_BYPOSITION);
  return state != UINT(-1) && !(state & (MF_DISABLED | MF_GRAYED)) ? command.id : 0;
}

static void TriggerPatchHistoryCommand(LiveDataRequest *request, HWND root, bool currentEditor) {
  const std::wstring action = request->field, token = request->token, value = request->value;
  const std::wstring suffix = request->unit;
  const bool needsLabel = action == L"check" || action == L"arm" || action == L"step";
  const auto title = PlacementTitle(Text(root));
  auto &lease = triggerPatchHistory;
  if (!currentEditor || request->pid != GetCurrentProcessId() || token.size() != 36 ||
      title.rfind(L"Triggers - [", 0) != 0 || !IsWindow(root) ||
      title != PlacementTitle(request->title) || request->expected[0] ||
      (needsLabel ? !TriggerPatchHistoryLabel(suffix) : !suffix.empty())) {
    Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    return;
  }
  if (action == L"track") {
    if (TriggerPatchHistoryCurrent()) {
      Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_LEASE_BUSY");
      return;
    }
    DropTriggerPatchHistory();
    if (!value.empty() || !IsWindowEnabled(root) || TriggerPendingUserInput(root)) {
      Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_INPUT_PRESENT");
      return;
    }
    lease.root = root;
    lease.title = title;
    lease.token = token;
    lease.deadline = GetTickCount64() + 120000;
    lease.input = SetWindowsHookExW(WH_GETMESSAGE, TriggerPatchHistoryInput, nullptr, GetCurrentThreadId());
    lease.commands = SetWindowsHookExW(WH_CALLWNDPROC, TriggerPatchHistoryCommands, nullptr, GetCurrentThreadId());
    if (!lease.input || !lease.commands) {
      DropTriggerPatchHistory();
      Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_HOOK_UNAVAILABLE");
      return;
    }
    Result(request, L"{\"status\":\"tracking\"}");
    return;
  }
  if (lease.root != root || lease.token != token) {
    Result(request, L"{\"status\":\"inactive\"}");
    return;
  }
  if (action == L"release") {
    DropTriggerPatchHistory();
    Result(request, L"{\"status\":\"inactive\"}");
    return;
  }
  if (!TriggerPatchHistoryCurrent()) {
    std::wstring code = L"LIVE_TRIGGER_PATCH_HISTORY_INPUT_CHANGED";
    if (!lease.invalid.empty()) code += L": " + lease.invalid;
    else if (GetTickCount64() >= lease.deadline) code += L": expired";
    DropTriggerPatchHistory();
    Fail(request, code.c_str());
    return;
  }
  const bool directionValid = value == L"undo" || value == L"redo";
  const auto historyLabel = (value == L"undo" ? L"Undo " : L"Redo ") + suffix;
  const wchar_t field = suffix == L"Hint Text" ? L'H' : suffix == L"Grammar Text" ? L'G' :
                        suffix == L"Localized Text" ? L'L' : 0;
  if (action == L"check" && directionValid && IsWindowEnabled(root) && !TriggerPendingUserInput(root)) {
    if (!field && !TriggerPatchHistoryEnabledCommand(root, historyLabel)) {
      Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_ACTION_CHANGED");
      return;
    }
    Result(request, L"{\"status\":\"checked\"}");
  } else if (action == L"library_replay" && value.empty() && lease.armed && lease.moving &&
             lease.direction == 'Y' && IsWindowEnabled(root) && !TriggerPendingUserInput(root) &&
             !GetCapture() && lease.libraryReplay == TriggerPatchHistoryLease::LibraryReplay::None &&
             TriggerPatchHistoryEnabledCommand(root, L"Redo New Library")) {
    lease.libraryReplay = TriggerPatchHistoryLease::LibraryReplay::AwaitingImport;
    Result(request, L"{\"status\":\"submitted\"}");
  } else if (action == L"arm" && directionValid) {
    const auto command = field ? 0 : TriggerPatchHistoryEnabledCommand(root, historyLabel);
    if (!IsWindowEnabled(root) || TriggerPendingUserInput(root) || lease.textReady || (!field && !command)) {
      Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_ACTION_CHANGED");
      return;
    }
    lease.armed = true;
    lease.moving = false;
    lease.libraryReplay = TriggerPatchHistoryLease::LibraryReplay::None;
    lease.nativeLibraryUndo = suffix == L"New Library" && value == L"undo";
    lease.libraryUndoCommand = lease.nativeLibraryUndo ? command : 0;
    lease.queued = 0;
    lease.direction = value == L"undo" ? 'Z' : 'Y';
    lease.deadline = GetTickCount64() + kTriggerPatchHistoryIdleMs;
    Result(request, L"{\"status\":\"armed\"}");
  } else if (action == L"poll" && value.empty()) {
    const auto key = lease.queued;
    lease.queued = 0;
    if (key) lease.moving = true;
    lease.deadline = GetTickCount64() + (lease.armed && !lease.moving ? kTriggerPatchHistoryIdleMs : 120000);
    Result(request, key == 'Z' ? L"{\"status\":\"armed\",\"action\":\"undo\"}" :
                    key == 'Y' ? L"{\"status\":\"armed\",\"action\":\"redo\"}" :
                    lease.armed ? L"{\"status\":\"armed\"}" : L"{\"status\":\"tracking\"}");
  } else if (action == L"step" && lease.moving && !lease.nativeLibraryUndo && !lease.textReady && IsWindowEnabled(root) &&
             !TriggerPendingUserInput(root) && !GetCapture() &&
             value == (lease.direction == 'Z' ? L"undo" : L"redo")) {
    if (field) {
      lease.textReady = field;

    } else {
      lease.dispatched = true;
      const bool submitted = Invoke(root, historyLabel.c_str());
      lease.dispatched = false;
      if (!submitted) {
        Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_ACTION_CHANGED");
        return;
      }
    }
    // Keep the lease alive between accepted native history steps.
    lease.deadline = GetTickCount64() + 120000;
    Result(request, L"{\"status\":\"submitted\"}");
  } else Fail(request, L"LIVE_TRIGGER_PATCH_HISTORY_REQUEST_INVALID");
}

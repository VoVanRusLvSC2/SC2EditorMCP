// Observe the original Data thread's shortcuts only while an MCP session holds a lease.
struct DataShortcutLease {
  std::wstring token;
  std::wstring title;
  ULONGLONG deadline;
  bool undo;
  bool redo;
  wchar_t queued = 0;
  wchar_t held = 0;
  bool processing = false;
};
static constexpr ULONGLONG kDataShortcutLeaseMs = 6000;
static constexpr ULONGLONG kDataShortcutBusyLeaseMs = 30000;
static thread_local HHOOK dataShortcutHook = nullptr;
static thread_local std::map<HWND, DataShortcutLease> dataShortcutLeases;

static void DropDataShortcutLease(HWND root) {
  dataShortcutLeases.erase(root);
  if (dataShortcutLeases.empty() && dataShortcutHook) {
    UnhookWindowsHookEx(dataShortcutHook);
    dataShortcutHook = nullptr;
  }
}

static bool DataShortcutInputAvailable(HWND root) {
  const HWND focus = GetFocus();
  if (!focus || GetAncestor(focus, GA_ROOT) != root || !IsWindowEnabled(root) ||
      GetCapture() || activeEdit || Inline(root)) return false;
  for (auto control = focus; control && control != root; control = GetParent(control)) {
    auto kind = Class(control);
    if (kind == L"Edit" || kind == L"ComboBox" || kind == L"ComboBoxEx32" ||
        kind == L"RichEdit20W" || kind == L"RICHEDIT50W") return false;
  }
  return !DataXmlPendingManual(root);
}

static LRESULT CALLBACK DataShortcutMessages(int code, WPARAM remove, LPARAM pointer) {
  if (code == HC_ACTION && remove == PM_REMOVE) {
    auto &msg = *reinterpret_cast<MSG *>(pointer);
    if ((msg.message == WM_KEYDOWN || msg.message == WM_KEYUP) && (msg.wParam == 'Z' || msg.wParam == 'Y')) {
      const auto root = GetAncestor(msg.hwnd, GA_ROOT);
      auto found = dataShortcutLeases.find(root);
      if (found != dataShortcutLeases.end()) {
        auto &lease = found->second;
        if (GetTickCount64() >= lease.deadline || PlacementTitle(Text(root)) != lease.title) {
          DropDataShortcutLease(root);
        } else if (msg.message == WM_KEYUP) {
          if (lease.held == msg.wParam) lease.held = 0;
        } else if (GetActiveWindow() == root && (GetKeyState(VK_CONTROL) & 0x8000) &&
                   !(GetKeyState(VK_SHIFT) & 0x8000) && !(GetKeyState(VK_MENU) & 0x8000) &&
                   !(GetKeyState(VK_LWIN) & 0x8000) && !(GetKeyState(VK_RWIN) & 0x8000) &&
                   DataShortcutInputAvailable(root)) {
          const bool enabled = msg.wParam == 'Z' ? lease.undo : lease.redo;
          const bool repeat = (msg.lParam & 0x40000000) != 0;
          if (enabled || lease.processing || lease.queued || (repeat && lease.held == msg.wParam)) {
            if (enabled && !lease.processing && !lease.queued && !repeat) {
              lease.queued = static_cast<wchar_t>(msg.wParam);
              lease.deadline = GetTickCount64() + kDataShortcutBusyLeaseMs;
            }
            if (!repeat) lease.held = static_cast<wchar_t>(msg.wParam);
            msg.message = WM_NULL;
            msg.wParam = 0;
            msg.lParam = 0;
          }
        }
      }
    }
  }
  return CallNextHookEx(nullptr, code, remove, pointer);
}

static void DataShortcutCommand(LiveDataRequest *request, HWND root, bool currentData) {
  const std::wstring action = request->field, token = request->token, directions = request->value;
  if (!currentData || request->pid != GetCurrentProcessId() || token.size() != 36 ||
      request->unit[0] || request->expected[0] || (action != L"arm" && !directions.empty())) {
    Fail(request, L"LIVE_DATA_SHORTCUT_CONTEXT_CHANGED");
    return;
  }
  const auto title = PlacementTitle(Text(root));
  const auto now = GetTickCount64();
  auto found = dataShortcutLeases.find(root);
  if (found != dataShortcutLeases.end() && (found->second.deadline <= now || found->second.title != title)) {
    DropDataShortcutLease(root);
    found = dataShortcutLeases.end();
  }
  if (action == L"arm") {
    if (directions != L"undo" && directions != L"redo" && directions != L"both") {
      Fail(request, L"LIVE_DATA_SHORTCUT_DIRECTIONS_INVALID");
      return;
    }
    if (found != dataShortcutLeases.end() && found->second.token != token) {
      Fail(request, L"LIVE_DATA_SHORTCUT_LEASE_BUSY");
      return;
    }
    if (!dataShortcutHook)
      dataShortcutHook = SetWindowsHookExW(WH_GETMESSAGE, DataShortcutMessages, nullptr, GetCurrentThreadId());
    if (!dataShortcutHook) {
      Fail(request, L"LIVE_DATA_SHORTCUT_HOOK_UNAVAILABLE");
      return;
    }
    const wchar_t held = found == dataShortcutLeases.end() ? 0 : found->second.held;
    dataShortcutLeases[root] = {token, title, now + kDataShortcutLeaseMs, directions != L"redo", directions != L"undo", 0, held};
    Result(request, L"{\"status\":\"armed\"}");
    return;
  }
  if (found == dataShortcutLeases.end() || found->second.token != token) {
    Result(request, L"{\"status\":\"inactive\"}");
    return;
  }
  if (action == L"release") {
    DropDataShortcutLease(root);
    Result(request, L"{\"status\":\"inactive\"}");
  } else if (action == L"poll") {
    auto &lease = found->second;
    const wchar_t key = lease.queued;
    lease.queued = 0;
    if (key) lease.processing = true;
    lease.deadline = now + (lease.processing ? kDataShortcutBusyLeaseMs : kDataShortcutLeaseMs);
    Result(request, key == 'Z' ? L"{\"status\":\"armed\",\"action\":\"undo\"}" :
                    key == 'Y' ? L"{\"status\":\"armed\",\"action\":\"redo\"}" : L"{\"status\":\"armed\"}");
  } else {
    Fail(request, L"LIVE_DATA_SHORTCUT_ACTION_INVALID");
  }
}

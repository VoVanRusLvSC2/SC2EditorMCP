// Remove a saved local layout through the original Data menu.
struct UiLayoutRemoval {
  HWND root = nullptr, tree = nullptr, source = nullptr;
  HTREEITEM item = nullptr;
  std::wstring title, layout, archive, fingerprint, token;
  UINT_PTR timer = 0;
  ULONGLONG deadline = 0;
  bool confirmed = false;
  const wchar_t *status = L"not_submitted";
  const wchar_t *reason = L"";
};

static thread_local UiLayoutRemoval uiLayoutRemoval;

static bool UiLayoutRemovalTarget(const UiLayoutRemoval &task) {
  if (!IsWindow(task.tree) || !IsWindow(task.source) || Text(task.source) != task.archive ||
      UiSelectedLayout(task.tree) != task.layout || TreeView_GetSelection(task.tree) != task.item ||
      TreeView_GetParent(task.tree, task.item) || TreeView_GetEditControl(task.tree))
    return false;
  return ModuleTree(task.tree, true).hash == task.fingerprint;
}

static void FinishUiLayoutRemoval(UiLayoutRemoval &task, const wchar_t *status, const wchar_t *reason = L"") {
  KillTimer(nullptr, task.timer);
  task.timer = 0;
  task.status = status;
  task.reason = reason;
}

static void CALLBACK CompleteUiLayoutRemoval(HWND, UINT, UINT_PTR timer, DWORD) {
  auto &task = uiLayoutRemoval;
  if (timer != task.timer) return;
  if (!IsWindow(task.root) || PlacementTitle(Text(task.root)) != task.title)
    return FinishUiLayoutRemoval(task, L"unknown");

  GUITHREADINFO input{sizeof(input)};
  if (!GetGUIThreadInfo(GetCurrentThreadId(), &input)) return;
  const bool expired = GetTickCount64() >= task.deadline;
  if (task.confirmed) {
    if (IsWindowEnabled(task.root)) FinishUiLayoutRemoval(task, L"submitted");
    else if (expired) FinishUiLayoutRemoval(task, L"unknown");
    return;
  }
  const auto dialog = input.hwndActive;
  if (!input.hwndMenuOwner && !IsWindowEnabled(task.root) && dialog && IsWindowEnabled(dialog) &&
      GetWindow(dialog, GW_OWNER) == task.root && Class(dialog) == L"#32770" &&
      Text(dialog) == L"Confirm Destructive Action") {
    const auto ok = GetDlgItem(dialog, 11), cancel = GetDlgItem(dialog, 12);
    bool prompt = false;
    for (const auto child : Children(dialog))
      if (Class(child) == L"Static" && Text(child) == L"Are you sure you want to remove the Layout?")
        prompt = true;
    if (prompt && Class(ok) == L"Button" && Text(ok) == L"&OK" &&
        Class(cancel) == L"Button" && Text(cancel) == L"Cancel") {
      if (!expired && UiLayoutRemovalTarget(task) && IsWindowEnabled(ok) && PostMessageW(ok, BM_CLICK, 0, 0)) {
        task.confirmed = true;
        return;
      }
      if (IsWindowEnabled(cancel) && PostMessageW(cancel, BM_CLICK, 0, 0))
        return FinishUiLayoutRemoval(task, L"not_submitted", L"confirmation_target_changed");
    }
  }
  if (expired) FinishUiLayoutRemoval(task, L"unknown", L"confirmation_timeout");
}

static void UiLayoutRemovalExecute(LiveDataRequest *request, HWND root) {
  auto &task = uiLayoutRemoval;
  const auto title = Text(root);
  if (request->pid != GetCurrentProcessId() || title.rfind(L"UI - [", 0) != 0 ||
      PlacementTitle(title) != PlacementTitle(request->title)) {
    Fail(request, L"LIVE_UI_REMOVE_CONTEXT_CHANGED"); return;
  }
  if (!wcscmp(request->field, L"ui_layout_remove_status")) {
    if (task.root != root || task.token.empty() || task.token != request->token)
      Fail(request, L"LIVE_UI_REMOVE_CONTEXT_CHANGED");
    else
      Result(request, L"{\"status\":" + Quote(task.timer ? L"opening" : task.status) +
                      L",\"reason\":" + Quote(task.reason) + L"}");
    return;
  }
  const auto tree = Control(root, 18, L"SysTreeView32"), source = Control(root, 16, L"ComboBox"),
      search = Control(root, 15, L"Edit");
  if (!tree || !source || !search || !Text(search).empty() ||
      !IsWindowVisible(tree) || !IsWindowVisible(source) || !DocumentRefreshInspect(root).ready ||
      TreeView_GetEditControl(tree) || GetCapture() || task.timer) {
    Fail(request, L"LIVE_UI_REMOVE_CONTEXT_CHANGED"); return;
  }
  if (!wcscmp(request->field, L"ui_layout_remove_check")) {
    Result(request, L"{\"status\":\"ready\"}"); return;
  }
  if (!request->token[0] || !request->expected[0]) {
    Fail(request, L"LIVE_UI_REMOVE_CONTEXT_CHANGED"); return;
  }
  UiLayoutRemoval candidate{root, tree, source, TreeView_GetSelection(tree), PlacementTitle(title),
                            request->unit, request->value, request->expected, request->token};
  if (!candidate.item || !UiLayoutRemovalTarget(candidate)) {
    Fail(request, L"LIVE_UI_REMOVE_TARGET_CHANGED"); return;
  }
  SetActiveWindow(root);
  SetFocus(tree);
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto command = Command(root, menu, L"Remove Layout");
  const auto flags = command.id ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
  if (flags == UINT(-1) || (flags & (MF_DISABLED | MF_GRAYED))) {
    Fail(request, L"LIVE_UI_REMOVE_UNAVAILABLE"); return;
  }
  if (GetActiveWindow() != root || GetFocus() != tree || !UiLayoutRemovalTarget(candidate) ||
      !DocumentRefreshInspect(root).ready) {
    Fail(request, L"LIVE_UI_REMOVE_CONTEXT_CHANGED"); return;
  }
  task = std::move(candidate);
  task.deadline = GetTickCount64() + 9000;
  task.timer = SetTimer(nullptr, 0, 35, CompleteUiLayoutRemoval);
  if (!task.timer || !PostMessageW(root, WM_COMMAND, command.id, 0)) {
    if (task.timer) FinishUiLayoutRemoval(task, L"not_submitted");
    Fail(request, L"LIVE_UI_REMOVE_UNAVAILABLE"); return;
  }
  Result(request, L"{\"status\":\"opening\"}");
}

// Original Cutscenes preview controls for a scene bound to an open map.
static void OpenCutscenesModule(LiveDataRequest *request, HWND root, const DocumentRefreshState &state) {
  if (state.pendingInput || state.pendingXml || GetCapture()) {
    Fail(request, L"LIVE_CUTSCENE_OPEN_PENDING_INPUT"); return;
  }
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto command = Command(root, menu, L"Cutscenes");
  const auto flags = command.id ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
  if (flags == UINT(-1) || (flags & (MF_DISABLED | MF_GRAYED)) ||
      !PostMessageW(root, WM_COMMAND, command.id, 0)) {
    Fail(request, L"LIVE_CUTSCENE_OPEN_UNAVAILABLE"); return;
  }
  Result(request, L"{\"moduleRequested\":\"Cutscenes\",\"mapMutation\":false}");
}

static bool CutscenePreviewStatus(HWND root, std::wstring &scene, std::wstring &camera, long &milliseconds) {
  const auto title = Text(root);
  const auto delimiter = title.find(L" > "), end = title.rfind(L"] - StarCraft II Editor");
  if (title.rfind(L"Cutscenes - [", 0) != 0 || delimiter == title.npos || end == title.npos || end <= delimiter + 3)
    return false;
  scene = title.substr(delimiter + 3, end - delimiter - 3);
  if (!scene.empty() && scene.back() == L'*') scene.pop_back();
  std::wstring time;
  for (auto control : Children(root)) {
    if (!IsWindowVisible(control) || Class(control) != L"Static") continue;
    const auto value = Text(control);
    if (value.rfind(L"Scene Time: ", 0) == 0) {
      if (!time.empty()) return false;
      time = value.substr(12);
    }
    if (value.rfind(L"Camera: ", 0) == 0) {
      if (!camera.empty()) return false;
      camera = value.substr(8);
    }
  }
  wchar_t *tail = nullptr;
  const auto seconds = wcstod(time.c_str(), &tail);
  if (scene.empty() || camera.empty() || time.empty() || !tail || *tail || !std::isfinite(seconds) ||
      seconds < 0 || seconds > 86400) return false;
  milliseconds = static_cast<long>(std::llround(seconds * 1000));
  return true;
}

static bool CutscenePendingInput(HWND root) {
  if (GetCapture()) return true;
  for (int id : {25, 33, 44}) {
    const auto tree = Control(root, id, L"SysTreeView32");
    if (tree && IsWindowVisible(tree) && SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0))
      return true;
  }
  const auto state = DocumentRefreshInspect(root);
  if (state.pendingInput || state.pendingXml) return true;
  const auto active = GetActiveWindow();
  if (!active || active == root) return false;
  const auto activeState = DocumentRefreshInspect(active);
  return activeState.pendingInput || activeState.pendingXml;
}

static void CutsceneRenameNode(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  const std::wstring from = request->unit, to = request->value;
  const auto timeline = Control(root, 44, L"SysTreeView32");
  if (from.empty() || to.empty() || to.size() > 80 || from == to ||
      std::any_of(to.begin(), to.end(), [](wchar_t c) { return c < 32; }) ||
      !timeline || !IsWindowVisible(timeline) || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_RENAME_INPUT_OR_VIEW_CHANGED"); return;
  }
  const auto files = Control(root, 33, L"SysTreeView32");
  const auto fileRows = files && IsWindowVisible(files) ? TriggerGraphRows(files) : std::vector<TriggerGraphRow>{};
  const auto currentFile = files ? reinterpret_cast<HTREEITEM>(SendMessageW(files, TVM_GETNEXTITEM, TVGN_CARET, 0)) : nullptr;
  const auto file = std::find_if(fileRows.begin(), fileRows.end(), [&](const TriggerGraphRow &row) {
    return row.handle == currentFile && row.depth == 1 && row.text == scene &&
           row.parent >= 0 && fileRows[row.parent].text == L"Document Files";
  });
  if (file == fileRows.end()) {
    Fail(request, L"LIVE_CUTSCENE_DOCUMENT_SCENE_REQUIRED"); return;
  }
  const auto view = ModuleTree(timeline, false, 0, true, 12000);
  if (view.hash.empty() || view.hash != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_TIMELINE_CHANGED"); return;
  }
  const auto rows = TriggerGraphRows(timeline);
  HTREEITEM target = nullptr;
  for (const auto &row : rows) {
    if (row.depth == 0) continue;
    if (row.text == to || (row.text == from && target)) {
      Fail(request, L"LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS"); return;
    }
    if (row.text == from) target = row.handle;
  }
  const auto item = reinterpret_cast<LPARAM>(target);
  if (!target || !SendMessageW(timeline, TVM_SELECTITEM, TVGN_CARET, item) ||
      SendMessageW(timeline, TVM_GETNEXTITEM, TVGN_CARET, 0) != item ||
      ModuleTree(timeline, false, 0, true, 12000).hash != view.hash) {
    Fail(request, L"LIVE_CUTSCENE_NODE_SELECTION_CHANGED"); return;
  }
  const auto edit = reinterpret_cast<HWND>(SendMessageW(timeline, TVM_EDITLABELW, 0, item));
  if (!edit || Class(edit) != L"Edit" || Text(edit) != from ||
      !SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(to.c_str())) || Text(edit) != to) {
    if (edit) SendMessageW(timeline, TVM_ENDEDITLABELNOW, TRUE, 0);
    Fail(request, L"LIVE_CUTSCENE_RENAME_INLINE_UNCONFIRMED"); return;
  }
  SendMessageW(timeline, TVM_ENDEDITLABELNOW, FALSE, 0);
  Result(request, L"{\"submitted\":true}");
}

static void CutscenePreviewExecute(LiveDataRequest *request, HWND root) {
  std::wstring scene, camera;
  long milliseconds = 0;
  if (!CutscenePreviewStatus(root, scene, camera, milliseconds)) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_VIEW_UNCONFIRMED"); return;
  }
  if (!wcscmp(request->field, L"cutscene_node_rename")) {
    CutsceneRenameNode(request, root, scene); return;
  }
  if (!wcscmp(request->field, L"cutscene_preview_read")) {
    const auto readTree = [root](int id) {
      const auto tree = Control(root, id, L"SysTreeView32");
      if (!tree || !IsWindowVisible(tree)) return std::wstring(L"null");
      auto view = ModuleTree(tree, false, 0, true, 12000);
      return view.json.empty() ? std::wstring(L"null") : std::move(view.json);
    };
    Result(request, L"{\"scene\":" + Quote(scene) + L",\"camera\":" + Quote(camera) +
        L",\"timeMs\":" + std::to_wstring(milliseconds) + L",\"sceneTree\":" + readTree(33) +
        L",\"timeline\":" + readTree(44) + L"}");
    return;
  }
  const std::wstring action = request->value;
  const wchar_t *command = action == L"next_frame" ? L"Next Frame" :
      action == L"previous_frame" ? L"Previous Frame" : action == L"restart" ? L"Restart Scene" : nullptr;
  if (!command || scene != request->unit || std::to_wstring(milliseconds) != request->expected || GetCapture()) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_CHANGED"); return;
  }
  if (CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_PENDING_INPUT"); return;
  }
  std::wstring currentScene, currentCamera;
  long currentTime = 0;
  if (!CutscenePreviewStatus(root, currentScene, currentCamera, currentTime) ||
      currentScene != scene || currentCamera != camera || currentTime != milliseconds || !Invoke(root, command)) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_COMMAND_UNAVAILABLE"); return;
  }
  Result(request, L"{\"submitted\":true}");
}

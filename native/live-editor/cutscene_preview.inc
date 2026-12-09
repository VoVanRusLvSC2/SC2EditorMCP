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

static void CutscenePreviewExecute(LiveDataRequest *request, HWND root) {
  std::wstring scene, camera;
  long milliseconds = 0;
  if (!CutscenePreviewStatus(root, scene, camera, milliseconds)) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_VIEW_UNCONFIRMED"); return;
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
  for (int id : {25, 33, 44}) {
    const auto tree = Control(root, id, L"SysTreeView32");
    if (tree && IsWindowVisible(tree) && SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0)) {
      Fail(request, L"LIVE_CUTSCENE_PREVIEW_PENDING_INPUT"); return;
    }
  }
  const auto state = DocumentRefreshInspect(root);
  if (state.pendingInput || state.pendingXml) {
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

// Advance the original paused preview only after the previous frame is displayed.
static constexpr long cutsceneSeekToleranceMs = 20;

struct CutsceneSeekTask {
  HWND root = nullptr, active = nullptr;
  HMENU menu = nullptr;
  std::wstring id, title, scene;
  UINT_PTR timer = 0;
  ULONGLONG deadline = 0, pendingUntil = 0;
  long timeMs = 0, targetTimeMs = 0;
  int framesMoved = 0, direction = 0;
  const wchar_t *status = L"unknown";
};

static thread_local CutsceneSeekTask cutsceneSeek;

static void CutsceneFinishSeek(const wchar_t *status) {
  auto &seek = cutsceneSeek;
  if (seek.timer) KillTimer(nullptr, seek.timer);
  seek.timer = 0;
  seek.status = status;
}

static void CALLBACK CutsceneSeekTick(HWND, UINT, UINT_PTR id, DWORD) {
  auto &seek = cutsceneSeek;
  if (id != seek.timer) return;
  const auto root = seek.root, active = GetActiveWindow();
  if (!IsWindowVisible(root) || !IsWindowEnabled(root) || GetMenu(root) != seek.menu ||
      (active && active != root && active != seek.active) || GetCapture() || GetInputState() ||
      PlacementTitle(Text(root)) != seek.title) {
    CutsceneFinishSeek(L"unknown"); return;
  }
  std::wstring scene, camera;
  long timeMs = 0;
  if (!CutscenePreviewStatus(root, scene, camera, timeMs) || scene != seek.scene) {
    CutsceneFinishSeek(L"unknown"); return;
  }
  const auto now = GetTickCount64();
  if (seek.pendingUntil && timeMs == seek.timeMs) {
    if (now >= seek.pendingUntil) CutsceneFinishSeek(L"unknown");
    return;
  }
  if (timeMs != seek.timeMs) {
    const long delta = (timeMs - seek.timeMs) * seek.direction;
    if (!seek.pendingUntil || delta <= 0 || delta > cutsceneSeekToleranceMs * 2) {
      CutsceneFinishSeek(L"unknown"); return;
    }
    seek.pendingUntil = 0;
    seek.timeMs = timeMs;
    seek.framesMoved++;
  }
  if (CutscenePlaybackRunning(root) != std::optional<bool>(false)) {
    CutsceneFinishSeek(L"unknown"); return;
  }
  if (std::abs(timeMs - seek.targetTimeMs) <= cutsceneSeekToleranceMs) {
    CutsceneFinishSeek(seek.framesMoved ? L"applied" : L"unchanged"); return;
  }
  if (now >= seek.deadline || seek.framesMoved >= 150) {
    CutsceneFinishSeek(L"partial"); return;
  }
  if (CutscenePendingInput(root)) {
    CutsceneFinishSeek(L"unknown"); return;
  }
  const auto animation = CutsceneDirectMenuItem(seek.menu, L"Animation");
  const auto submenu = animation.menu ? GetSubMenu(animation.menu, animation.position) : nullptr;
  const auto command = CutsceneDirectMenuItem(submenu, seek.direction > 0 ? L"Next Frame" : L"Previous Frame");
  if (!command.id || command.id >= 65535 || GetSubMenu(command.menu, command.position)) {
    CutsceneFinishSeek(L"unknown"); return;
  }
  seek.pendingUntil = now + 900;
  SendMessageW(root, WM_COMMAND, command.id, 0);
}

static void CutsceneSeekReceipt(LiveDataRequest *request, const CutsceneSeekTask &seek) {
  Result(request, L"{\"status\":" + Quote(seek.status) + L",\"timeMs\":" + std::to_wstring(seek.timeMs) +
      L",\"framesMoved\":" + std::to_wstring(seek.framesMoved) + L",\"targetTimeMs\":" +
      std::to_wstring(seek.targetTimeMs) + L",\"toleranceMs\":" + std::to_wstring(cutsceneSeekToleranceMs) + L"}");
}

static void CutsceneStartSeek(LiveDataRequest *request, HWND root, const std::wstring &scene, long timeMs) {
  if (cutsceneSeek.timer) { Fail(request, L"LIVE_CUTSCENE_SEEK_IN_PROGRESS"); return; }
  const auto encoded = std::wstring(request->value).substr(5);
  wchar_t *end = nullptr;
  const long targetTimeMs = wcstol(encoded.c_str(), &end, 10);
  if (!request->token[0] || !end || *end || targetTimeMs < 0 || targetTimeMs > 86400000 ||
      std::to_wstring(targetTimeMs) != encoded) {
    Fail(request, L"LIVE_CUTSCENE_SEEK_TARGET_INVALID"); return;
  }
  if (scene != request->unit || std::to_wstring(timeMs) != request->expected || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_CHANGED"); return;
  }
  if (CutscenePlaybackRunning(root) != std::optional<bool>(false)) {
    Fail(request, L"LIVE_CUTSCENE_SEEK_PAUSED_REQUIRED"); return;
  }
  auto &seek = cutsceneSeek;
  seek = {};
  seek.root = root;
  seek.active = GetActiveWindow();
  seek.menu = GetMenu(root);
  seek.title = PlacementTitle(Text(root));
  seek.scene = scene;
  seek.id = request->token;
  seek.timeMs = timeMs;
  seek.targetTimeMs = targetTimeMs;
  seek.direction = targetTimeMs > timeMs ? 1 : -1;
  seek.status = L"unchanged";
  if (std::abs(timeMs - targetTimeMs) > cutsceneSeekToleranceMs) {
    if (!seek.menu) { Fail(request, L"LIVE_CUTSCENE_PREVIEW_COMMAND_UNAVAILABLE"); return; }
    SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(seek.menu), 0);
    const auto animation = CutsceneDirectMenuItem(seek.menu, L"Animation");
    const auto submenu = animation.menu ? GetSubMenu(animation.menu, animation.position) : nullptr;
    if (!submenu) { Fail(request, L"LIVE_CUTSCENE_PREVIEW_COMMAND_UNAVAILABLE"); return; }
    SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(submenu), MAKELPARAM(animation.position, FALSE));
    seek.deadline = GetTickCount64() + 27000;
    seek.timer = SetTimer(nullptr, 0, 20, CutsceneSeekTick);
    if (!seek.timer) { Fail(request, L"LIVE_CUTSCENE_PREVIEW_COMMAND_UNAVAILABLE"); return; }
    seek.status = L"seeking";
  }
  CutsceneSeekReceipt(request, seek);
}

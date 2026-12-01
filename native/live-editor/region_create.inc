// Original Add Region brush on the pinned current Terrain viewport.
static void CurrentRegionCreateExecute(LiveDataRequest* request, HWND root) {
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  const auto list = CurrentTerrainList(root, 1142);
  const auto hash = CurrentRegionListHash(list);
  if (!TerrainLayerActive(root, L"Layer: Regions") || hash.empty() || !IsWindowEnabled(root) ||
      Text(root) != request->title || !GetGUIThreadInfo(GetCurrentThreadId(), &input) ||
      input.hwndCapture || input.hwndMenuOwner || input.hwndMoveSize || ListView_GetEditControl(list)) {
    Fail(request, L"LIVE_REGION_CREATE_CONTEXT_CHANGED");
    return;
  }
  const std::wstring phase = request->field, shape = request->unit;
  if (phase == L"inspect") {
    Result(request, L"{\"fingerprint\":" + Quote(hash) + L",\"table\":" + Table(list, 128) +
        L",\"brush\":" + Quote(PaletteBrush(root)) + L"}");
    return;
  }
  const int buttonId = shape == L"Circle" ? 1124 : shape == L"Rectangle" ? 1125 : shape == L"Diamond" ? 1126 : 0;
  const int kind = shape == L"Circle" ? 1 : shape == L"Rectangle" ? 0 : 2;
  const auto label = L"Brush: Add Region (" + shape + L")";
  if (!buttonId || hash != request->expected) {
    Fail(request, L"LIVE_REGION_CREATE_STALE_LIST");
    return;
  }
  if (phase == L"prepare") {
    const auto button = Control(root, buttonId, L"Button");
    if (!button || !IsWindowVisible(button) || !IsWindowEnabled(button) ||
        !PostMessageW(button, BM_CLICK, 0, 0)) {
      Fail(request, L"LIVE_REGION_CREATE_PALETTE_UNAVAILABLE");
      return;
    }
    Result(request, L"{\"selectionRequested\":true}");
    return;
  }
  TerrainWorldPoint point{};
  TerrainRegionContext context{};
  const std::wstring location = request->value;
  const auto split = location.find(L'|');
  if (phase != L"place" || SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) >= 128 || PaletteBrush(root) != label ||
      split == std::wstring::npos || !TerrainWorldCoordinate(location.substr(0, split).c_str(), point.x) ||
      !TerrainWorldCoordinate(location.c_str() + split + 1, point.y) || point.x < 0 || point.y < 0 ||
      std::floor(point.x * 2) != point.x * 2 || std::floor(point.y * 2) != point.y * 2 ||
      !TerrainRegionBind(root, context) || !TerrainSampleWorld(context, point)) {
    Fail(request, L"LIVE_REGION_CREATE_BRUSH_CHANGED");
    return;
  }
  const auto image = context.image;
  const auto tools = TerrainRead<uintptr_t>(context.controller, 0xe58);
  const auto document = TerrainRead<uintptr_t>(context.controller, 0xe40);
  const auto dispatcher = TerrainRead<uintptr_t>(tools, 8);
  const auto brush = TerrainRead<uintptr_t>(dispatcher, 0x40);
  const auto table = TerrainRead<uintptr_t>(brush, 0);
  const auto selection = TerrainRead<uintptr_t>(tools, 0x18);
  const auto manager = TerrainRead<uintptr_t>(TerrainRead<uintptr_t>(document, 0), 0x108);
  if (!TerrainStrokeEntries(image, true) || !document || !selection ||
      !TerrainRead<uintptr_t>(tools, 0x28) || TerrainRead<uintptr_t>(tools, 0x50) ||
      TerrainRead<uintptr_t>(context.controller, 0xe68) ||
      (TerrainRead<uint8_t>(tools, 0x5a) && TerrainRead<uint8_t>(tools, 0x5b)) ||
      TerrainRead<uint32_t>(tools, 0x40) != 1 || TerrainRead<uint32_t>(dispatcher, 0x50) != 5 ||
      table != image + 0x35d5cf0 || TerrainRead<uintptr_t>(table, 0x78) != image + 0x9712a0 ||
      TerrainRead<uintptr_t>(table, 0x90) != image + 0x95db40 ||
      !TerrainEntry(image, 0x9712a0, "\x40\x55\x53\x56\x57\x48\x8b\xec\x48\x83\xec\x68\x83\x79\x70\xff") ||
      !TerrainEntry(image, 0x95db40, "\xc2\x00\x00") ||
      TerrainRead<int>(brush, 0x70) != kind || TerrainRead<uintptr_t>(brush, 0x80) ||
      manager < image || !TerrainImageCode(image, manager - image, 1) ||
      !reinterpret_cast<void* (__fastcall *)(uintptr_t)>(manager)(document) ||
      !TerrainFocusViewport(root, context) || Text(root) != request->title || CurrentRegionListHash(list) != hash) {
    Fail(request, L"LIVE_REGION_CREATE_PROFILE_MISMATCH");
    return;
  }
  auto storage = reinterpret_cast<void* (__fastcall *)(size_t)>(image + 0x2b3c40)(0x30);
  if (!storage) {
    Fail(request, L"LIVE_REGION_CREATE_HISTORY_UNAVAILABLE");
    return;
  }
  auto undo = reinterpret_cast<void* (__fastcall *)(void*)>(image + 0x5dcdd0)(storage);
  const TerrainStrokeRequest stroke{point, 0, {}, undo, reinterpret_cast<void*>(selection)};
  const auto act = reinterpret_cast<void (__fastcall *)(uintptr_t, const TerrainStrokeRequest*)>(image + 0x6a6080);
  act(tools, &stroke);
  const bool initialized = TerrainRead<uintptr_t>(brush, 0x80) != 0;
  if (initialized) act(tools, &stroke);
  const bool finished = TerrainRead<uintptr_t>(brush, 0x80) == 0;
  using Finalize = void (__fastcall *)(uintptr_t, void*);
  reinterpret_cast<Finalize>(image + 0x6a7200)(tools, undo);
  const bool recorded = TerrainRead<uintptr_t>(reinterpret_cast<uintptr_t>(undo), 0) == image + 0x3505dc8 &&
      !reinterpret_cast<bool (__fastcall *)(void*)>(image + 0x489ac0)(undo);
  reinterpret_cast<Finalize>(image + 0x2eb4d0)(document, undo);
  InvalidateRect(context.viewport, nullptr, FALSE);
  Result(request, L"{\"initialized\":" + std::wstring(initialized ? L"true" : L"false") +
      L",\"finished\":" + (finished ? L"true" : L"false") + L",\"recorded\":" + (recorded ? L"true" : L"false") +
      L",\"retryMutation\":false}");
}

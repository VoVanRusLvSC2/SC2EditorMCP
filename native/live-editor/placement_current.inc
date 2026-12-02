// Bounded Unit, Doodad and Normal Point placement on the verified 98745 viewport.
static bool CurrentBrushIdentity(uintptr_t brush, const std::wstring& label, const std::wstring& type) {
  const auto prefix = L"Brush: " + type + L" (";
  const auto right = label.find(L')', prefix.size());
  if (label.rfind(prefix, 0) != 0 || right == std::wstring::npos)
    return false;
  const auto id = label.substr(prefix.size(), right - prefix.size());
  const auto length = TerrainRead<uint32_t>(brush, 0x98) >> 2;
  const auto bytes = (TerrainRead<uint32_t>(brush, 0x9c) & 2)
      ? TerrainRead<uintptr_t>(brush, 0xa0) : brush + 0xa0;
  MEMORY_BASIC_INFORMATION memory{};
  if (id.empty() || id.size() > 120 || length != id.size() || !TerrainReadable(bytes, length, memory))
    return false;
  const auto* key = reinterpret_cast<const unsigned char*>(bytes);
  return std::equal(id.begin(), id.end(), key);
}

static void CurrentPalettePlacement(LiveDataRequest* request, HWND root, const std::wstring& type,
                                    const wchar_t* coordinates) {
  const std::wstring location = coordinates;
  const auto separator = location.find(L'|');
  TerrainWorldPoint point{};
  TerrainRegionContext context{};
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  const auto layer = PlacementLayer(root);
  const bool units = layer == L"Units", points = layer == L"Points";
  if (!units && !points && layer != L"Doodads") {
    Fail(request, L"LIVE_PALETTE_WORLD_PLACEMENT_CONTEXT_CHANGED");
    return;
  }
  if (separator == std::wstring::npos ||
      !TerrainWorldCoordinate(location.substr(0, separator).c_str(), point.x) ||
      !TerrainWorldCoordinate(location.c_str() + separator + 1, point.y) ||
      point.x < 0 || point.y < 0 || std::floor(point.x * 2) != point.x * 2 ||
      std::floor(point.y * 2) != point.y * 2 || !TerrainRegionBind(root, context) ||
      !TerrainSampleWorld(context, point) || !GetGUIThreadInfo(GetCurrentThreadId(), &input) ||
      input.hwndCapture || input.hwndMenuOwner || input.hwndMoveSize || Text(root) != request->title) {
    Fail(request, L"LIVE_PALETTE_WORLD_PLACEMENT_CONTEXT_CHANGED");
    return;
  }
  const auto image = context.image;
  const auto tools = TerrainRead<uintptr_t>(context.controller, 0xe58);
  const auto document = TerrainRead<uintptr_t>(context.controller, 0xe40);
  const auto dispatcher = TerrainRead<uintptr_t>(tools, 8);
  const auto mode = units ? 1u : points ? 3u : 2u;
  const auto brush = TerrainRead<uintptr_t>(dispatcher, 0x18 + mode * sizeof(uintptr_t));
  const auto table = TerrainRead<uintptr_t>(brush, 0);
  const auto selection = TerrainRead<uintptr_t>(tools, 0x18);
  const auto manager = TerrainRead<uintptr_t>(TerrainRead<uintptr_t>(document, 0), 0x108);
  MEMORY_BASIC_INFORMATION brushMemory{};
  if (!TerrainStrokeEntries(image, true) || !document || !selection ||
      !TerrainRead<uintptr_t>(tools, 0x28) || TerrainRead<uintptr_t>(tools, 0x50) ||
      TerrainRead<uintptr_t>(context.controller, 0xe68) ||
      (TerrainRead<uint8_t>(tools, 0x5a) && TerrainRead<uint8_t>(tools, 0x5b)) ||
      TerrainRead<uint32_t>(tools, 0x40) != 1 || TerrainRead<uint32_t>(dispatcher, 0x50) != mode ||
      table != image + 0x35d4980 || TerrainRead<uintptr_t>(table, 0x78) != image + 0x961d30 ||
      TerrainRead<uintptr_t>(table, 0x90) != image + 0x95db40 ||
      !TerrainEntry(image, 0x961d30, "\x48\x89\x54\x24\x10\x55\x53\x57\x41\x55\x41\x57\x48\x8d\xac\x24\xe0\xf3\xff\xff") ||
      !TerrainEntry(image, 0x95db40, "\xc2\x00\x00") ||
      !TerrainReadable(TerrainRead<uintptr_t>(brush, 0x80), 0x208, brushMemory) ||
      TerrainRead<uint32_t>(brush, 0x70) != 1 ||
      TerrainRead<uint32_t>(brush, 0x90) != (units ? 8u : points ? 11u : 9u) ||
      TerrainRead<uint8_t>(brush, 0xd0) != (units ? wcstol(request->token, nullptr, 10) : 16) ||
      (points ? (TerrainRead<uint32_t>(brush, 0x88) != 3 || TerrainRead<uint32_t>(brush, 0xc8) != 0 ||
                 (TerrainRead<uint32_t>(brush, 0x98) >> 2) != 0)
              : !CurrentBrushIdentity(brush, request->unit, type)) ||
      manager < image || !TerrainImageCode(image, manager - image, 1) ||
      !reinterpret_cast<void* (__fastcall *)(uintptr_t)>(manager)(document)) {
    Fail(request, L"LIVE_PALETTE_WORLD_PLACEMENT_PROFILE_MISMATCH");
    return;
  }
  if (!TerrainFocusViewport(root, context) || Text(root) != request->title) {
    Fail(request, L"LIVE_PALETTE_WORLD_PLACEMENT_CONTEXT_CHANGED");
    return;
  }
  auto storage = reinterpret_cast<void* (__fastcall *)(size_t)>(image + 0x2b3c40)(0x30);
  if (!storage) {
    Fail(request, L"LIVE_PALETTE_WORLD_PLACEMENT_HISTORY_UNAVAILABLE");
    return;
  }
  auto undo = reinterpret_cast<void* (__fastcall *)(void*)>(image + 0x5dcdd0)(storage);
  const TerrainStrokeRequest stroke{point, 0, {}, undo, reinterpret_cast<void*>(selection)};
  using Finalize = void (__fastcall *)(uintptr_t, void*);
  reinterpret_cast<void (__fastcall *)(uintptr_t, const TerrainStrokeRequest*)>(image + 0x6a6080)(tools, &stroke);
  reinterpret_cast<Finalize>(image + 0x6a7200)(tools, undo);
  const bool recorded = TerrainRead<uintptr_t>(reinterpret_cast<uintptr_t>(undo), 0) == image + 0x3505dc8 &&
      !reinterpret_cast<bool (__fastcall *)(void*)>(image + 0x489ac0)(undo);
  reinterpret_cast<Finalize>(image + 0x2eb4d0)(document, undo);
  InvalidateRect(context.viewport, nullptr, FALSE);
  if (!recorded) {
    Fail(request, L"LIVE_PALETTE_WORLD_PLACEMENT_HISTORY_UNCERTAIN");
    return;
  }
  Result(request, L"{\"placementRequested\":true,\"world\":" + TerrainWorldJson(point) +
                  L",\"retryMutation\":false}");
}

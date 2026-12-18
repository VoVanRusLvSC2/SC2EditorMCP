// Exact original 5.0.17.98745 Terrain viewport and explicit pixel projection.
// The C# provider checks the executable SHA-256 before loading this profile.
#include <cerrno>
#include <cstring>
#include <iterator>
#include <unordered_map>

static constexpr wchar_t kLiveTerrainProfile[] = L"SC2Live.Terrain98745." LIVE_WIDEN(SC2_LIVE_BUILD_TAG);
static constexpr uintptr_t kViewportLookup = 0x1f297d0;
static constexpr uintptr_t kGroundProject = 0x6ab5f0;
static constexpr uintptr_t kViewportProcedure = 0x1f47f60;
static constexpr uintptr_t kViewportVtable = 0x37d4290;
static constexpr uintptr_t kTerrainControllerVtable = 0x359c908;

struct TerrainClientPoint { int x, y; };
struct TerrainWorldPoint { float x, y, z; };
using TerrainLookup = void* (__fastcall *)(HWND);
using TerrainProject = bool (__fastcall *)(void*, const TerrainClientPoint*, TerrainWorldPoint*, bool, float*);

static bool TerrainReadable(uintptr_t address, size_t count, MEMORY_BASIC_INFORMATION& memory) {
  if (!address || VirtualQuery(reinterpret_cast<const void*>(address), &memory, sizeof(memory)) != sizeof(memory) ||
      memory.State != MEM_COMMIT || (memory.Protect & (PAGE_NOACCESS | PAGE_GUARD)))
    return false;
  const auto offset = address - reinterpret_cast<uintptr_t>(memory.BaseAddress);
  return offset < memory.RegionSize && count <= memory.RegionSize - offset;
}

template <typename T> static T TerrainRead(uintptr_t object, size_t offset) {
  T value{};
  MEMORY_BASIC_INFORMATION memory{};
  if (object && object + offset >= object && TerrainReadable(object + offset, sizeof(value), memory))
    std::memcpy(&value, reinterpret_cast<const void*>(object + offset), sizeof(value));
  return value;
}

static bool TerrainImageCode(uintptr_t base, uintptr_t rva, size_t count) {
  const auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
  if (!base || dos->e_magic != IMAGE_DOS_SIGNATURE || dos->e_lfanew < 64 || dos->e_lfanew > 4096)
    return false;
  const auto nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
  if (nt->Signature != IMAGE_NT_SIGNATURE || nt->OptionalHeader.Magic != IMAGE_NT_OPTIONAL_HDR64_MAGIC ||
      nt->FileHeader.NumberOfSections > 32 || !count || rva > nt->OptionalHeader.SizeOfImage ||
      count > nt->OptionalHeader.SizeOfImage - rva)
    return false;
  const auto* sections = IMAGE_FIRST_SECTION(nt);
  const bool inOriginalCode = std::any_of(sections, sections + nt->FileHeader.NumberOfSections,
      [&](const IMAGE_SECTION_HEADER& section) {
        return (section.Characteristics & IMAGE_SCN_CNT_CODE) && rva >= section.VirtualAddress &&
               rva + count <= static_cast<uintptr_t>(section.VirtualAddress) + section.Misc.VirtualSize;
      });
  MEMORY_BASIC_INFORMATION memory{};
  return inOriginalCode && TerrainReadable(base + rva, count, memory);
}

template <size_t Size> static bool TerrainEntry(uintptr_t base, uintptr_t rva, const char (&bytes)[Size]) {
  return TerrainImageCode(base, rva, Size - 1) &&
         std::memcmp(reinterpret_cast<const void*>(base + rva), bytes, Size - 1) == 0;
}

static bool TerrainRegionBuild() {
  const auto base = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  return TerrainEntry(base, kViewportLookup,
      "\x48\x8b\x15\xf1\xe4\x1a\x06\x4c\x8d\x05\xea\xe4\x1a\x06\x49\x8b\xc0\x48\x85\xd2\x74\x23"
      "\x48\x39\x4a\x20\x72\x09\x48\x8b\xc2\x48\x8b\x52\x08\xeb\x04\x48\x8b\x52\x10\x48\x85\xd2"
      "\x75\xe8\x49\x3b\xc0\x74\x06\x48\x3b\x48\x20\x73\x03\x49\x8b\xc0\x49\x3b\xc0\x74\x05\x48\x8b\x40\x28\xc3\x33\xc0\xc3") &&
      TerrainEntry(base, kGroundProject,
      "\x48\x89\x5c\x24\x18\x55\x57\x41\x56\x48\x8b\xec\x48\x81\xec\x80\x00\x00\x00\x48\x83\xb9\x48\x0e\x00\x00\x00\x45\x0f\xb6\xf1\x49");
}

struct TerrainRegionContext {
  HWND viewport;
  uintptr_t image, controller;
  RECT area;
};

static bool TerrainRegionBind(HWND root, TerrainRegionContext& context) {
  context.image = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  context.viewport = Control(root, 19, L"GfxViewClass");
  if (!TerrainRegionBuild() || !context.viewport || !IsWindowVisible(context.viewport) ||
      GetWindowThreadProcessId(context.viewport, nullptr) != GetCurrentThreadId() ||
      static_cast<uintptr_t>(GetWindowLongPtrW(context.viewport, GWLP_WNDPROC)) != context.image + kViewportProcedure ||
      !GetClientRect(context.viewport, &context.area) || context.area.right < 100 || context.area.bottom < 100)
    return false;
  const auto viewport = reinterpret_cast<uintptr_t>(reinterpret_cast<TerrainLookup>(context.image + kViewportLookup)(context.viewport));
  context.controller = TerrainRead<uintptr_t>(viewport, 0x30);
  return TerrainRead<uintptr_t>(viewport, 0) == context.image + kViewportVtable &&
         TerrainRead<HWND>(viewport, 0x98) == context.viewport &&
         TerrainRead<int>(viewport, 0x18) == 19 &&
         TerrainRead<uintptr_t>(context.controller, 0) == context.image + kTerrainControllerVtable &&
         TerrainRead<uintptr_t>(context.controller, 0x20) == viewport &&
         TerrainRead<uintptr_t>(context.controller, 0xe48) != 0;
}

static bool TerrainFocusViewport(HWND root, const TerrainRegionContext& context) {
  if (GetActiveWindow() != root) SetActiveWindow(root);
  if (GetFocus() != context.viewport) SetFocus(context.viewport);
  return GetActiveWindow() == root && GetFocus() == context.viewport;
}

static bool TerrainCoordinate(const wchar_t* text, int limit, int& number) {
  if (!text[0] || text[0] < L'0' || text[0] > L'9')
    return false;
  wchar_t* end = nullptr;
  errno = 0;
  const auto value = wcstol(text, &end, 10);
  if (errno || *end || value < 0 || value >= limit)
    return false;
  number = static_cast<int>(value);
  return true;
}

static bool TerrainSample(const TerrainRegionContext& context, const TerrainClientPoint& pixel, TerrainWorldPoint& world) {
  const auto project = reinterpret_cast<TerrainProject>(context.image + kGroundProject);
  return project(reinterpret_cast<void*>(context.controller), &pixel, &world, false, nullptr) &&
         std::isfinite(world.x) && std::isfinite(world.y) && std::isfinite(world.z);
}

static bool TerrainSampleWorld(const TerrainRegionContext& context, TerrainWorldPoint& world);

#include "terrain_samples.inc"

static bool TerrainSampleInput(const TerrainRegionContext& context, const LiveDataRequest& request,
                               TerrainClientPoint& pixel, TerrainWorldPoint& world, bool& hit) {
  if (request.unit[0] == L'@') {
    if (!TerrainWorldCoordinate(request.unit + 1, world.x) || !TerrainWorldCoordinate(request.field, world.y))
      return false;
    hit = TerrainSampleWorld(context, world);
    return true;
  }
  if (!TerrainCoordinate(request.unit, context.area.right, pixel.x) || !TerrainCoordinate(request.field, context.area.bottom, pixel.y))
    return false;
  hit = TerrainSample(context, pixel, world);
  return true;
}

static std::wstring TerrainWorldJson(const TerrainWorldPoint& world) {
  return L"{\"x\":" + std::to_wstring(world.x) + L",\"y\":" + std::to_wstring(world.y) +
         L",\"z\":" + std::to_wstring(world.z) + L"}";
}

static void TerrainRegionPoint(LiveDataRequest* request, HWND root) {
  if (request->pid != GetCurrentProcessId() || !IsWindowEnabled(root) ||
      Text(root) != request->title || (!TerrainLayerActive(root) && !TerrainLayerActive(root, L"Layer: Pathing")) ||
      request->expected[0] || request->value[0] || request->token[0]) {
    Fail(request, L"LIVE_TERRAIN_POINT_CONTEXT_CHANGED");
    return;
  }
  TerrainRegionContext context{};
  TerrainClientPoint pixel{};
  if (!TerrainRegionBind(root, context)) {
    Fail(request, L"LIVE_TERRAIN_POINT_PROFILE_MISMATCH");
    return;
  }
  if (!wcscmp(request->unit, L"@samples")) {
    std::vector<TerrainWorldPoint> points;
    if (!TerrainSampleCoordinates(request->field, points)) {
      Fail(request, L"LIVE_TERRAIN_POINT_OUTSIDE_VIEWPORT");
      return;
    }
    std::wstring result = L"{\"samples\":[";
    bool first = true;
    for (auto &point : points) {
      if (!TerrainSampleWorld(context, point)) {
        Fail(request, L"LIVE_TERRAIN_SEED_OUTSIDE_NATIVE_MAP");
        return;
      }
      if (!first) result += L",";
      first = false;
      result += TerrainWorldJson(point);
    }
    Result(request, result + L"],\"mapMutation\":false}");
    return;
  }
  TerrainWorldPoint world{};
  bool hit = false;
  if (!TerrainSampleInput(context, *request, pixel, world, hit)) {
    Fail(request, L"LIVE_TERRAIN_POINT_OUTSIDE_VIEWPORT");
    return;
  }
  Result(request, L"{\"sampleBatch\":true,\"hit\":" + std::wstring(hit ? L"true" : L"false") +
                  L",\"world\":" + (hit ? TerrainWorldJson(world) : L"null") +
                  L",\"width\":" + std::to_wstring(context.area.right) +
                  L",\"height\":" + std::to_wstring(context.area.bottom) + L"}");
}

// The original controller constructs this 0x30-byte request for one initial
// terrain stroke. A zero flag word selects the ordinary primary brush event.
struct TerrainStrokeRequest {
  TerrainWorldPoint point;
  uint32_t flags;
  uint8_t inputDetails[16];
  void* undo;
  void* selection;
};
static_assert(sizeof(TerrainStrokeRequest) == 0x30 && offsetof(TerrainStrokeRequest, undo) == 0x20);

static bool TerrainStrokeEntries(uintptr_t image, bool inspectUndo) {
  return TerrainEntry(image, 0x2b3c40, "\xba\x01\x00\x00\x00\xe9\xd6\x03\xf5\xff") &&
         TerrainEntry(image, 0x5dcdd0, "\x40\x53\x48\x83\xec\x20\x48\x8b\xd9\xe8\x42\xbd\xea\xff\xc7\x43\x10\xff\xff\xff\xff\x48\x8d\x05") &&
         TerrainEntry(image, 0x6a6080, "\x48\x89\x5c\x24\x08\x57\x48\x83\xec\x20\x83\x79\x40\x01\x48\x8b\xfa\x48\x8b\xd9\x75\x35\x83\x79") &&
         TerrainEntry(image, 0x6a7200, "\x48\x8b\x49\x08\xe9\x47\x68\x00\x00") &&
         TerrainEntry(image, 0x2eb4d0, "\x48\x85\xd2\x74\x7a\x48\x89\x5c\x24\x08\x57\x48\x83\xec\x20\x48\x8b\x01\x48\x8b\xfa\x48\x8b\xd9") &&
         TerrainEntry(image, 0x969180, "\x48\x89\x54\x24\x10\x48\x89\x4c\x24\x08\x55\x56\x41\x56\x41\x57\x48\x8d\xac\x24\x68\xef\xff\xff") &&
         TerrainEntry(image, 0x96b8a0, "\x40\x53\x48\x83\xec\x20\x48\x8b\xc2\x48\x8b\xd9\x48\x8b\x91\xc0\x07\x00\x00\x48\x85\xd2\x74\x39") &&
         (!inspectUndo || TerrainEntry(image, 0x489ac0, "\x48\x89\x5c\x24\x10\x48\x89\x6c\x24\x18\x56\x48\x83\xec\x20\x8b\x71\x18\x33\xdb\x48\x8b\xe9\x85\xf6"));
}

static bool TerrainExpectedPoint(const wchar_t* text, TerrainWorldPoint& point) {
  float* output[] = {&point.x, &point.y, &point.z};
  for (size_t coordinate = 0; coordinate < 3; ++coordinate) {
    wchar_t* end = nullptr;
    errno = 0;
    *output[coordinate] = wcstof(text, &end);
    if (errno || text == end || !std::isfinite(*output[coordinate]) || *end != (coordinate < 2 ? L',' : L'\0'))
      return false;
    text = end + 1;
  }
  return true;
}

static constexpr size_t kTerrainBatchPointLimit = 16;
static constexpr size_t kTerrainBatchPayloadLimit = 2048;

static bool TerrainExpectedBatch(const TerrainRegionContext& context, const wchar_t* text, size_t capacity,
                                 std::vector<TerrainWorldPoint>& points) {
  const auto terminator = wmemchr(text, L'\0', capacity);
  if (!terminator || terminator == text)
    return false;
  const std::wstring packet(text, terminator);
  size_t start = 0;
  for (;;) {
    if (points.size() == kTerrainBatchPointLimit)
      return false;
    const auto end = packet.find(L';', start);
    TerrainWorldPoint expected{};
    if (!TerrainExpectedPoint(packet.substr(start, end - start).c_str(), expected))
      return false;
    auto sampled = expected;
    if (!TerrainSampleWorld(context, sampled) || std::abs(sampled.z - expected.z) > 0.00005f)
      return false;
    if (std::any_of(points.begin(), points.end(), [&](const TerrainWorldPoint& point) {
      return point.x == sampled.x && point.y == sampled.y;
    }))
      return false;
    points.push_back(sampled);
    if (end == std::wstring::npos)
      return points.size() >= 2;
    start = end + 1;
  }
}

static std::wstring TerrainControlValue(HWND root, const wchar_t* key) {
  bool next = false;
  for (auto child : Children(root)) {
    if (!IsWindowVisible(child) || Class(child) != L"Static")
      continue;
    auto label = Text(child);
    if (next)
      return label;
    next = label == key;
  }
  return {};
}

static bool TerrainSelectBrushControl(HWND root, int id) {
  HWND button = nullptr;
  for (auto child : Children(root)) {
    if (GetDlgCtrlID(child) != id || Class(child) != L"Button" || !IsWindowVisible(child) || !IsWindowEnabled(child))
      continue;
    if (button)
      return false;
    button = child;
  }
  if (!button)
    return false;
  HWND parent = GetParent(button);
  if (!parent || GetWindowThreadProcessId(parent, nullptr) != GetCurrentThreadId())
    return false;
  SendMessageW(parent, WM_COMMAND, MAKEWPARAM(id, BN_CLICKED), reinterpret_cast<LPARAM>(button));
  return true;
}

static std::wstring TerrainTextureSet(HWND root) {
  HWND combo = Control(root, 494, L"ComboBox");
  if (!combo || !IsWindowVisible(combo) || GetWindowThreadProcessId(combo, nullptr) != GetCurrentThreadId())
    return {};
  const auto selected = SendMessageW(combo, CB_GETCURSEL, 0, 0);
  if (selected == CB_ERR)
    return {};
  const auto length = SendMessageW(combo, CB_GETLBTEXTLEN, selected, 0);
  wchar_t text[128]{};
  if (length <= 0 || length >= _countof(text) || SendMessageW(combo, CB_GETLBTEXT, selected, reinterpret_cast<LPARAM>(text)) != length)
    return {};
  return text;
}

static bool TerrainSelectBrush(HWND root, const wchar_t* label, int id, const wchar_t* operation, int operationId,
                               const wchar_t* size = L"4.50") {
  return (TerrainControlValue(root, L"Brush:") == label || TerrainSelectBrushControl(root, id)) &&
         TerrainControlValue(root, L"Brush:") == label &&
         (TerrainControlValue(root, L"Operation:") == operation || TerrainSelectBrushControl(root, operationId)) &&
         TerrainControlValue(root, L"Operation:") == operation && (!size || TerrainControlValue(root, L"Size:") == size);
}

static uintptr_t TerrainModel(uintptr_t image, uintptr_t source) {
  const auto query = TerrainRead<uintptr_t>(TerrainRead<uintptr_t>(source, 0), 0x40);
  if (query < image || !TerrainImageCode(image, query - image, 1))
    return 0;
  uint64_t type = 2;
  return reinterpret_cast<uintptr_t (__fastcall *)(uintptr_t, int, uint64_t*)>(query)(source, 9, &type);
}

static bool TerrainSampleWorld(const TerrainRegionContext& context, TerrainWorldPoint& world) {
  struct Bounds { float minX, minY, maxX, maxY; };
  const auto image = context.image;
  if (!TerrainEntry(image, 0x451710, "\x48\x83\xec\x38\xf3\x0f\x10\x52\x04\x41\xb1\x01\xf3\x0f\x10\x0a") ||
      !TerrainEntry(image, 0x452420, "\x48\x89\x5c\x24\x10\x48\x89\x7c\x24\x18\x55\x48\x8b\xec"))
    return false;
  const auto toolset = TerrainRead<uintptr_t>(context.controller, 0xe58);
  const auto source = TerrainRead<uintptr_t>(toolset, 0x28);
  const auto map = TerrainModel(image, source);
  if (!TerrainRead<uintptr_t>(map, 0xa8))
    return false;
  Bounds bounds{};
  reinterpret_cast<void (__fastcall *)(uintptr_t, Bounds*)>(image + 0x452420)(source, &bounds);
  if (!(world.x >= bounds.minX && world.x < bounds.maxX && world.y >= bounds.minY && world.y < bounds.maxY))
    return false;
  world.z = reinterpret_cast<float (__fastcall *)(uintptr_t, const TerrainWorldPoint*)>(image + 0x451710)(map, &world);
  return std::isfinite(world.z);
}

static int TerrainCliffLevel(uintptr_t image, uintptr_t source, const TerrainWorldPoint& point) {
  const auto map = TerrainModel(image, source);
  if (!TerrainRead<uintptr_t>(map, 0xa8) ||
      !TerrainEntry(image, 0x4507e0, "\xf3\x0f\x10\x52\x04\xf3\x0f\x10\x0a\x48\x8b\x89\xa8\x00\x00\x00"))
    return -1;
  const auto level = reinterpret_cast<int (__fastcall *)(uintptr_t, const TerrainWorldPoint*)>(image + 0x4507e0)(map, &point);
  return level >= 0 && level <= 15 ? level : -1;
}

static MenuCommand TerrainEditCommand(HWND root, const wchar_t* expectedLabel) {
  const auto main = GetMenu(root);
  HMENU edit = nullptr;
  for (int position = 0, count = GetMenuItemCount(main); position < count && count <= 64; ++position) {
    wchar_t text[128]{};
    GetMenuStringW(main, position, text, _countof(text), MF_BYPOSITION);
    if (Clean(text) != L"Edit")
      continue;
    if (edit)
      return {};
    edit = GetSubMenu(main, position);
  }
  MenuCommand command;
  for (int position = 0, count = GetMenuItemCount(edit); position < count && count <= 128; ++position) {
    wchar_t text[128]{};
    GetMenuStringW(edit, position, text, _countof(text), MF_BYPOSITION);
    auto label = Clean(text);
    label.resize(label.find_last_not_of(L" \r\n\t") + 1);
    if (label != expectedLabel)
      continue;
    if (command.id || GetSubMenu(edit, position))
      return {};
    command = {edit, position, GetMenuItemID(edit, position)};
  }
  return command;
}

struct TerrainCellHistoryRecord { uint32_t key, before, after; };
static_assert(sizeof(TerrainCellHistoryRecord) == 12);

static bool TerrainWritableRange(uintptr_t address, size_t count) {
  if (!address || count > UINTPTR_MAX - address)
    return false;
  const auto end = address + count;
  while (address < end) {
    MEMORY_BASIC_INFORMATION memory{};
    if (!TerrainReadable(address, 1, memory) || memory.Protect != PAGE_READWRITE)
      return false;
    const auto offset = address - reinterpret_cast<uintptr_t>(memory.BaseAddress);
    address += std::min<size_t>(end - address, memory.RegionSize - offset);
  }
  return true;
}

static bool CaptureClearVisionRedo(uintptr_t capture, const uintptr_t* children, int count) {
  struct CellHistory {
    uint8_t* hasRedo;
    uint32_t* length;
    TerrainCellHistoryRecord* records;
  };
  std::vector<CellHistory> history;
  history.reserve(count);
  size_t recordsTotal = 0;
  for (int item = 0; item < count; ++item) {
    const auto child = children[item];
    const auto records = TerrainRead<uintptr_t>(child, 0x40);
    const auto length = TerrainRead<uint32_t>(child, 0x30);
    if (length > 4096 || length > TerrainRead<uint32_t>(child, 0x38) ||
        !TerrainWritableRange(child + 0x2d, 7) ||
        (length && !TerrainWritableRange(records, length * sizeof(TerrainCellHistoryRecord))))
      return false;
    history.push_back({reinterpret_cast<uint8_t*>(child + 0x2d), reinterpret_cast<uint32_t*>(child + 0x30),
                       reinterpret_cast<TerrainCellHistoryRecord*>(records)});
    recordsTotal += length;
  }

  // Vision attributes share the full cell value. Capture the final value using the original editor,
  // then recover each earlier child's intermediate value from the next child's undo record.
  std::unordered_map<uint32_t, uint32_t> nextBefore;
  nextBefore.reserve(recordsTotal);
  for (int item = count - 1; item >= 0; --item) {
    auto& child = history[item];
    reinterpret_cast<void (__fastcall *)(uintptr_t)>(capture)(children[item]);
    bool changed = false;
    for (auto index = *child.length; index > 0; --index) {
      auto& record = child.records[index - 1];
      const auto [next, inserted] = nextBefore.try_emplace(record.key, record.before);
      if (!inserted) {
        record.after = next->second;
        next->second = record.before;
      }
      changed = changed || record.after != record.before;
    }
    *child.hasRedo = changed;
    // The native group's finalizer removes empty children. A no-op child would stop its Redo.
    if (!changed)
      *child.length = 0;
  }
  return true;
}

static bool TerrainCellHistoryItems(uintptr_t image, uintptr_t group, uintptr_t map, bool capture, bool clearVision = false) {
  const auto items = TerrainRead<int>(group, 0x18);
  const auto itemList = TerrainRead<uintptr_t>(group, 0x28);
  // Clear Vision can record all three vision attributes for each point.
  constexpr int maxItems = 3 * static_cast<int>(kTerrainBatchPointLimit);
  if (!map || !itemList || items < 1 || items > maxItems || TerrainRead<uintptr_t>(group, 0) != image + 0x3505dc8 ||
      !TerrainEntry(image, 0x7280e0, "\x40\x53\x41\x56\x48\x83\xec\x28\x48\x8b\x41\x10\x48\x8b\xd9"))
    return false;
  uintptr_t children[maxItems]{};
  for (int item = 0; item < items; ++item) {
    const auto child = TerrainRead<uintptr_t>(itemList, item * sizeof(uintptr_t));
    const auto attribute = TerrainRead<int>(child, 0x28);
    if (TerrainRead<uintptr_t>(child, 0) != image + 0x35a4360 || TerrainRead<uintptr_t>(child, 0x10) != map ||
        !((attribute >= 9 && attribute <= 11) || (!clearVision && attribute >= 0 && attribute <= 6)))
      return false;
    children[item] = child;
  }
  if (clearVision)
    return CaptureClearVisionRedo(image + 0x7280e0, children, items);
  for (int item = 0; item < items; ++item) {
    const auto child = children[item];
    if (capture && !TerrainRead<uint8_t>(child, 0x2d))
      reinterpret_cast<void (__fastcall *)(uintptr_t)>(image + 0x7280e0)(child);
  }
  return true;
}

struct TerrainHistoryMark {
  HWND root{};
  uintptr_t document{}, manager{}, group{}, map{};
  int cursor{}, index{}, direction{};
  ULONGLONG deadline{};
  std::wstring token;
};
static TerrainHistoryMark terrainHistoryMark;

struct TerrainHistoryView {
  TerrainRegionContext context{};
  uintptr_t document{}, manager{}, map{};
  int cursor{}, entries{};

  uintptr_t GroupAt(int index) const {
    return index >= 0 && index < entries && entries <= 4096
        ? TerrainRead<uintptr_t>(TerrainRead<uintptr_t>(manager, 0x18), index * sizeof(uintptr_t)) : 0;
  }
};

static bool BindTerrainHistory(HWND root, TerrainHistoryView& view) {
  if ((!TerrainLayerActive(root) && !TerrainLayerActive(root, L"Layer: Pathing")) || !TerrainRegionBind(root, view.context))
    return false;
  const auto image = view.context.image;
  view.document = TerrainRead<uintptr_t>(view.context.controller, 0xe40);
  const auto documentTable = TerrainRead<uintptr_t>(view.document, 0);
  if (documentTable != image + 0x3528708 || TerrainRead<uintptr_t>(documentTable, 0x108) != image + 0x4997c0 ||
      !TerrainEntry(image, 0x4997c0, "\x40\x53\x48\x83\xec\x20\x48\x83\xb9\x40\x01\x00\x00\x00") ||
      !TerrainEntry(image, 0x483c90, "\x40\x53\x48\x83\xec\x20\x48\x8b\xd9") ||
      !TerrainEntry(image, 0x2ee860, "\x40\x53\x48\x83\xec\x20\x80\xb9\x31\x01\x00\x00\x00")) {
    return false;
  }
  view.manager = reinterpret_cast<uintptr_t (__fastcall *)(uintptr_t)>(image + 0x4997c0)(view.document);
  view.cursor = TerrainRead<int>(view.manager, 4);
  view.entries = TerrainRead<int>(view.manager, 8);
  const auto toolset = TerrainRead<uintptr_t>(view.context.controller, 0xe58);
  view.map = TerrainModel(image, TerrainRead<uintptr_t>(toolset, 0x28));
  return view.manager && view.map;
}

static bool SameTerrainHistoryGroup(const TerrainHistoryView& view, const TerrainHistoryMark& mark) {
  return view.document == mark.document && view.manager == mark.manager && view.map == mark.map &&
      view.GroupAt(mark.index) == mark.group;
}

static void NotifyTerrainHistoryChanged(const TerrainHistoryView& view) {
  // Attribute history changes the original mask without the Save notification.
  reinterpret_cast<void (__fastcall *)(uintptr_t)>(view.context.image + 0x483c90)(view.map);
  reinterpret_cast<void (__fastcall *)(uintptr_t)>(view.context.image + 0x2ee860)(view.document);
  InvalidateRect(view.context.viewport, nullptr, FALSE);
}

static void TerrainAttributeHistory(LiveDataRequest* request, HWND root) {
  const bool undo = !wcscmp(request->unit, L"undo");
  const bool finish = !wcscmp(request->unit, L"finish");
  if ((!undo && !finish && wcscmp(request->unit, L"redo")) || request->field[0] || request->expected[0] ||
      request->value[0] || wcslen(request->token) != 32 || request->pid != GetCurrentProcessId() ||
      !IsWindowEnabled(root) || Text(root) != request->title) {
    Fail(request, L"LIVE_HISTORY_TERRAIN_CONTEXT_CHANGED");
    return;
  }
  TerrainHistoryView view;
  if (!BindTerrainHistory(root, view)) {
    Result(request, L"{\"handled\":false}");
    return;
  }
  if (finish) {
    const auto& pending = terrainHistoryMark;
    if (pending.root != root || pending.token != request->token || GetTickCount64() >= pending.deadline ||
        !SameTerrainHistoryGroup(view, pending)) {
      Fail(request, L"LIVE_HISTORY_TERRAIN_SUBMISSION_UNCERTAIN");
      return;
    }
    if (view.cursor == pending.cursor) {
      Result(request, L"{\"settled\":false}");
      return;
    }
    if (view.cursor != pending.cursor + pending.direction) {
      Fail(request, L"LIVE_HISTORY_TERRAIN_SUBMISSION_UNCERTAIN");
      return;
    }
    terrainHistoryMark = {};
    NotifyTerrainHistoryChanged(view);
    Result(request, L"{\"settled\":true}");
    return;
  }
  const auto index = view.cursor + (undo ? 0 : 1);
  const auto group = view.GroupAt(index);
  if (!TerrainCellHistoryItems(view.context.image, group, view.map, undo)) {
    Result(request, L"{\"handled\":false}");
    return;
  }
  const auto command = TerrainEditCommand(root, undo ? L"Undo" : L"Redo");
  const auto flags = command.id ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  if (command.id == 0 || command.id >= 0xffff || flags == UINT(-1) || (flags & (MF_DISABLED | MF_GRAYED))) {
    Fail(request, L"LIVE_HISTORY_TERRAIN_ACTION_CHANGED");
    return;
  }
  if (!GetGUIThreadInfo(GetCurrentThreadId(), &input) || input.hwndCapture || input.hwndMenuOwner || input.hwndMoveSize ||
      Text(root) != request->title) {
    Fail(request, L"LIVE_HISTORY_TERRAIN_INPUT_CHANGED");
    return;
  }
  terrainHistoryMark = {root, view.document, view.manager, group, view.map, view.cursor, index,
                        undo ? -1 : 1, GetTickCount64() + 15000, request->token};
  Result(request, L"{\"handled\":true}");
}

static constexpr UINT_PTR kTerrainHistorySubclass = 1;

static LRESULT CALLBACK TerrainHistoryCommand(HWND root, UINT message, WPARAM wParam, LPARAM lParam,
                                               UINT_PTR id, DWORD_PTR) {
  if (message == WM_NCDESTROY)
    RemoveWindowSubclass(root, TerrainHistoryCommand, id);
  if (message != WM_COMMAND || lParam || !IsWindowEnabled(root) ||
      (terrainHistoryMark.root == root && GetTickCount64() < terrainHistoryMark.deadline))
    return DefSubclassProc(root, message, wParam, lParam);

  const auto undoCommand = TerrainEditCommand(root, L"Undo");
  const bool undo = undoCommand.id && LOWORD(wParam) == undoCommand.id;
  const auto command = undo ? undoCommand : TerrainEditCommand(root, L"Redo");
  if (!command.id || LOWORD(wParam) != command.id ||
      (GetMenuState(command.menu, command.position, MF_BYPOSITION) & (MF_DISABLED | MF_GRAYED)))
    return DefSubclassProc(root, message, wParam, lParam);

  TerrainHistoryView before;
  const auto title = Text(root);
  if (title.rfind(L"Terrain - [", 0) != 0 || !BindTerrainHistory(root, before))
    return DefSubclassProc(root, message, wParam, lParam);
  const auto index = before.cursor + (undo ? 0 : 1);
  const auto group = before.GroupAt(index);
  if (!TerrainCellHistoryItems(before.context.image, group, before.map, undo))
    return DefSubclassProc(root, message, wParam, lParam);

  const TerrainHistoryMark mark{root, before.document, before.manager, group, before.map,
                                before.cursor, index, undo ? -1 : 1};
  const auto result = DefSubclassProc(root, message, wParam, lParam);
  TerrainHistoryView after;
  if (IsWindowEnabled(root) && PlacementTitle(Text(root)) == PlacementTitle(title) && BindTerrainHistory(root, after) &&
      SameTerrainHistoryGroup(after, mark) && after.cursor == mark.cursor + mark.direction)
    NotifyTerrainHistoryChanged(after);
  return result;
}

static void TerrainRegionStroke(LiveDataRequest* request, HWND root) {
  struct StockBrush {
    unsigned operation;
    unsigned family;
    int id;
    const wchar_t* name;
    const wchar_t* size;
    const wchar_t* errorPrefix;
  };
  static constexpr StockBrush brushes[] = {
    {kLiveTerrainRaise, 1, 125, L"Height", L"4.50", L"LIVE_TERRAIN_RAISE_"},
    {kLiveTerrainPaint, 0, 124, L"Texture", L"4.50", L"LIVE_TERRAIN_PAINT_"},
    {kLiveTerrainCliff, 2, 126, L"Cliff", L"4.50", L"LIVE_TERRAIN_CLIFF_"},
    {kLiveTerrainVision, 10, 134, L"Vision", L"4.50", L"LIVE_TERRAIN_VISION_"},
    {kLiveTerrainWater, 4, 128, L"Water", nullptr, L"LIVE_TERRAIN_WATER_"},
    {kLiveTerrainPathing, 0, 1324, L"Painted Pathing", L"1.00", L"LIVE_TERRAIN_PATHING_"},
    {kLiveTerrainVisibility, 3, 127, L"Terrain Object", L"4.50", L"LIVE_TERRAIN_VISIBILITY_"},
  };
  const auto preset = std::find_if(std::begin(brushes), std::end(brushes), [&](const StockBrush& brush) {
    return brush.operation == request->operation;
  });
  if (preset == std::end(brushes)) {
    Fail(request, L"LIVE_TERRAIN_BRUSH_OPERATION_UNSUPPORTED");
    return;
  }
  const bool paint = request->operation == kLiveTerrainPaint;
  const bool cliff = request->operation == kLiveTerrainCliff;
  const bool vision = request->operation == kLiveTerrainVision;
  const bool water = request->operation == kLiveTerrainWater;
  const bool pathing = request->operation == kLiveTerrainPathing;
  const bool visibility = request->operation == kLiveTerrainVisibility;
  const bool attributeEdit = vision || pathing;
  const bool height = request->operation == kLiveTerrainRaise;
  const bool lower = height && !wcscmp(request->token, L"lower");
  const bool worldBatch = (height || paint || water || attributeEdit || visibility) && !wcscmp(request->unit, L"@batch");
  const bool observeUndo = !height || lower || worldBatch;
  const std::wstring prefix = lower ? L"LIVE_TERRAIN_LOWER_" : preset->errorPrefix;
  auto fail = [&](const wchar_t* reason) {
    Fail(request, (prefix + reason).c_str());
  };
  int slot = 0;
  const std::wstring materialIdentity(request->value);
  const auto separator = materialIdentity.find(L'|');
  if (paint && (!TerrainCoordinate(request->token, 8, slot) || separator == std::wstring::npos ||
                separator == 0 || separator + 1 == materialIdentity.size())) {
    fail(L"PALETTE_INVALID");
    return;
  }
  const wchar_t* action = paint ? L"Add Texture" : lower ? L"Lower" : L"Raise";
  int actionId = paint ? 424 : lower ? 225 : 224;
  int pathingIndex = -1;
  const wchar_t* pathingType = nullptr;
  if (pathing) {
    const wchar_t* types[] = {L"No Pathing", L"Ground", L"No Building", L"No Burrowing", L"Cliff Blocking", L"Shallow Water", L"Deep Water"};
    for (size_t index = 0; index < std::size(types); ++index) {
      if (materialIdentity == types[index]) {
        pathingIndex = static_cast<int>(index);
        pathingType = types[index];
        break;
      }
    }
    const bool add = !wcscmp(request->token, L"add");
    if (!pathingType || (!add && wcscmp(request->token, L"remove"))) {
      fail(L"OPERATION_INVALID");
      return;
    }
    action = add ? L"Add Pathing" : L"Remove Pathing";
    actionId = add ? 1329 : 1330;
  } else if (water) {
    const bool add = !wcscmp(request->token, L"add");
    const bool validMaterial = separator != std::wstring::npos && separator > 0 && separator + 1 < materialIdentity.size();
    if (add ? !validMaterial : wcscmp(request->token, L"remove") || !materialIdentity.empty()) {
      fail(L"OPERATION_INVALID");
      return;
    }
    action = add ? L"Add Water" : L"Remove Water";
    actionId = add ? 1425 : 1426;
  } else if (visibility) {
    const bool show = !wcscmp(request->token, L"show");
    if ((!show && wcscmp(request->token, L"hide")) || !materialIdentity.empty()) {
      fail(L"OPERATION_INVALID");
      return;
    }
    action = show ? L"Show Terrain Cells" : L"Hide Terrain Cells";
    actionId = show ? 1625 : 1626;
  } else if (cliff || vision) {
    struct Selection { const wchar_t* token; const wchar_t* label; int id; };
    const Selection cliffActions[] = {{L"raise",L"Raise Cliff",325},{L"lower",L"Lower Cliff",326},
      {L"add_ramp",L"Add Ramp",328},{L"remove_ramp",L"Remove Ramp",329}};
    const Selection visionActions[] = {{L"block",L"Block Vision",724},{L"shrub",L"Shrub Vision",725},
      {L"unrevealable",L"Unrevealable",726},{L"clear",L"Clear Vision",727}};
    const auto available = cliff ? cliffActions : visionActions;
    const auto end = available + (cliff ? std::size(cliffActions) : std::size(visionActions));
    auto selected = std::find_if(available, end, [&](const Selection& item) {
      return !wcscmp(item.token, request->token);
    });
    if (selected == end || (cliff ? materialIdentity.empty() : !materialIdentity.empty())) {
      fail(L"OPERATION_INVALID");
      return;
    }
    action = selected->label;
    actionId = selected->id;
  }
  if (request->pid != GetCurrentProcessId() || !IsWindowEnabled(root) || Text(root) != request->title ||
      Text(root).find(L"*]") != std::wstring::npos || !TerrainLayerActive(root, pathing ? L"Layer: Pathing" : L"Layer: Terrain") ||
      (height && (request->value[0] || (request->token[0] && !lower))) || (worldBatch && request->field[0]) ||
      (request->result[0] && (!worldBatch || request->expected[0]))) {
    fail(L"CONTEXT_CHANGED");
    return;
  }
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  if (!GetGUIThreadInfo(GetCurrentThreadId(), &input) || input.hwndCapture || input.hwndMenuOwner || input.hwndMoveSize ||
      (input.hwndFocus && (Class(input.hwndFocus) == L"Edit" || Class(input.hwndFocus) == L"RichEdit20W") &&
       !(GetWindowLongPtrW(input.hwndFocus, GWL_STYLE) & ES_READONLY))) {
    fail(L"INPUT_PRESENT");
    return;
  }
  TerrainRegionContext context{};
  if (!TerrainRegionBind(root, context) || !TerrainStrokeEntries(context.image, observeUndo)) {
    fail(L"PROFILE_MISMATCH");
    return;
  }
  TerrainClientPoint pixel{};
  TerrainWorldPoint expected{}, point{};
  std::vector<TerrainWorldPoint> points;
  bool pointHit = false;
  if (worldBatch) {
    const bool extended = request->result[0] != 0;
    if (!TerrainExpectedBatch(context, extended ? request->result : request->expected,
                             extended ? kTerrainBatchPayloadLimit : std::size(request->expected), points)) {
      fail(L"STALE_POINT");
      return;
    }
    point = points.front();
  } else if (!TerrainSampleInput(context, *request, pixel, point, pointHit) ||
      !pointHit || !TerrainExpectedPoint(request->expected, expected) || std::abs(point.x - expected.x) > 0.00005f ||
      std::abs(point.y - expected.y) > 0.00005f || std::abs(point.z - expected.z) > 0.00005f) {
    fail(L"STALE_POINT");
    return;
  }
  if (!worldBatch)
    points.push_back(point);
  const auto sampleAgain = [&](TerrainWorldPoint& sample) {
    if (request->unit[0] != L'@')
      return TerrainSample(context, pixel, sample);
    sample = point;
    return TerrainSampleWorld(context, sample);
  };
  const auto toolset = TerrainRead<uintptr_t>(context.controller, 0xe58);
  const auto document = TerrainRead<uintptr_t>(context.controller, 0xe40);
  const auto source = TerrainRead<uintptr_t>(toolset, 0x28);
  if (!toolset || !document || !source || TerrainRead<uintptr_t>(context.controller, 0xe68) ||
      TerrainRead<uintptr_t>(toolset, 0x50)) {
    fail(L"HISTORY_BUSY");
    return;
  }
  if (TerrainRead<uint8_t>(toolset, 0x5a) && TerrainRead<uint8_t>(toolset, 0x5b)) {
    fail(L"SYMMETRY_ACTIVE");
    return;
  }
  if (!TerrainSelectBrush(root, preset->name, preset->id, action, actionId, preset->size) ||
      ((height || paint) && TerrainControlValue(root, L"Falloff:") != L"19")) {
    fail(L"BRUSH_PRESET_UNAVAILABLE");
    return;
  }
  if (cliff && TerrainControlValue(root, L"Type:") != materialIdentity) {
    fail(L"CLIFF_TYPE_CHANGED");
    return;
  }
  if (paint && (TerrainTextureSet(root) != materialIdentity.substr(0, separator) ||
                !TerrainSelectBrushControl(root, 432 + slot) ||
                TerrainControlValue(root, L"Type:") != materialIdentity.substr(separator + 1) ||
                TerrainControlValue(root, L"Increment:") != L"250")) {
    fail(L"PALETTE_CHANGED");
    return;
  }
  if (water && actionId == 1425 && (TerrainControlValue(root, L"Type:") != materialIdentity.substr(0, separator) ||
                                  TerrainControlValue(root, L"Height:") != materialIdentity.substr(separator + 1))) {
    fail(L"MATERIAL_CHANGED");
    return;
  }
  if (pathing && (!TerrainSelectBrushControl(root, 1337 + pathingIndex) || TerrainControlValue(root, L"Type:") != pathingType)) {
    fail(L"TYPE_CHANGED");
    return;
  }
  const auto dispatcher = TerrainRead<uintptr_t>(toolset, 8);
  const auto dispatcherMode = pathing ? 6u : 0u;
  const auto brush = TerrainRead<uintptr_t>(dispatcher, 0x18 + dispatcherMode * sizeof(uintptr_t));
  const auto vtable = TerrainRead<uintptr_t>(brush, 0);
  const auto image = context.image;
  if (TerrainRead<uint32_t>(toolset, 0x40) != 1 || TerrainRead<uint32_t>(dispatcher, 0x50) != dispatcherMode ||
      vtable != image + (pathing ? 0x35d5b80 : 0x35d4dc0) || TerrainRead<uint32_t>(brush, 0xf8) != preset->family ||
      TerrainRead<uintptr_t>(brush, pathing ? 0x120 : 0x7c0) ||
      (cliff && TerrainRead<int>(brush, 0x114) != actionId - 325) ||
      (vision && TerrainRead<int>(brush, 0x574) != actionId - 724) ||
      (water && TerrainRead<int>(brush, 0x588) != actionId - 1425) ||
      (visibility && TerrainRead<int>(brush, 0x64c) != actionId - 1624) ||
      (pathing && (TerrainRead<int>(brush, 0xfc) != actionId - 1329 || TerrainRead<int>(brush, 0x100) != pathingIndex)) ||
      TerrainRead<uintptr_t>(vtable, 0x78) != image + (pathing ? 0x970150 : 0x969180) ||
      TerrainRead<uintptr_t>(vtable, 0x90) != image + (pathing ? 0x95db40 : 0x96b8a0) ||
      Text(root) != request->title) {
    fail(L"BRUSH_PROFILE_MISMATCH");
    return;
  }
  TerrainWorldPoint confirmed{};
  if (!sampleAgain(confirmed) || confirmed.x != point.x || confirmed.y != point.y || confirmed.z != point.z) {
    fail(L"STALE_POINT");
    return;
  }
  const bool adjustCliffLevel = cliff && (actionId == 325 || actionId == 326);
  int levelBefore = -1;
  int* cachedCliffLevel = nullptr;
  if (adjustCliffLevel) {
    MEMORY_BASIC_INFORMATION memory{};
    levelBefore = TerrainCliffLevel(image, source, point);
    if (levelBefore < 0 || !TerrainReadable(brush + 0x794, sizeof(int), memory) ||
        (memory.Protect & 0xff) != PAGE_READWRITE) {
      fail(L"LEVEL_UNAVAILABLE");
      return;
    }
    cachedCliffLevel = reinterpret_cast<int*>(brush + 0x794);
  }
  if (!TerrainFocusViewport(root, context) || Text(root) != request->title) {
    fail(L"INPUT_PRESENT");
    return;
  }
  const auto manager = TerrainRead<uintptr_t>(TerrainRead<uintptr_t>(document, 0), 0x108);
  const auto documentInstance = reinterpret_cast<void*>(document);
  if (manager < image || !TerrainImageCode(image, manager - image, 1) ||
      !reinterpret_cast<void* (__fastcall *)(void*)>(manager)(documentInstance)) {
    fail(L"HISTORY_UNAVAILABLE");
    return;
  }
  if (attributeEdit && !SetWindowSubclass(root, TerrainHistoryCommand, kTerrainHistorySubclass, 0)) {
    fail(L"HISTORY_UNAVAILABLE");
    return;
  }
  auto storage = reinterpret_cast<void* (__fastcall *)(size_t)>(image + 0x2b3c40)(0x30);
  if (!storage) {
    fail(L"HISTORY_UNAVAILABLE");
    return;
  }
  auto undo = reinterpret_cast<void* (__fastcall *)(void*)>(image + 0x5dcdd0)(storage);
  const auto selection = reinterpret_cast<void*>(TerrainRead<uintptr_t>(toolset, 0x18));
  auto tools = reinterpret_cast<void*>(toolset);
  using Finalize = void (__fastcall *)(void*, void*);
  // The original brush reads this cursor cache to choose the next cliff level.
  // Seed it from the explicit point using the same terrain query, then restore it.
  const auto savedCliffLevel = cachedCliffLevel ? *cachedCliffLevel : 0;
  size_t completed = 0;
  for (auto center : points) {
    if (worldBatch && !TerrainSampleWorld(context, center))
      break;
    TerrainStrokeRequest stroke{center, 0, {}, undo, selection};
    if (cachedCliffLevel)
      *cachedCliffLevel = levelBefore;
    reinterpret_cast<void (__fastcall *)(void*, const TerrainStrokeRequest*)>(image + 0x6a6080)(tools, &stroke);
    if (cachedCliffLevel)
      *cachedCliffLevel = savedCliffLevel;
    reinterpret_cast<Finalize>(image + 0x6a7200)(tools, undo);
    ++completed;
  }
  const auto undoTable = TerrainRead<uintptr_t>(reinterpret_cast<uintptr_t>(undo), 0);
  const bool inspectUndo = observeUndo && undoTable == image + 0x3505dc8 && TerrainRead<uintptr_t>(undoTable, 0x18) == image + 0x489ac0;
  const bool emptyBeforeCapture = inspectUndo && reinterpret_cast<bool (__fastcall *)(void*)>(image + 0x489ac0)(undo);
  const bool clearVision = vision && actionId == 727;
  const bool capturedCells = !attributeEdit || emptyBeforeCapture ||
      TerrainCellHistoryItems(image, reinterpret_cast<uintptr_t>(undo), TerrainModel(image, source), true, clearVision);
  const bool empty = emptyBeforeCapture ||
      (capturedCells && clearVision && inspectUndo && reinterpret_cast<bool (__fastcall *)(void*)>(image + 0x489ac0)(undo));
  reinterpret_cast<Finalize>(image + 0x2eb4d0)(documentInstance, undo);
  InvalidateRect(context.viewport, nullptr, FALSE);
  TerrainWorldPoint after{};
  const auto levelAfter = adjustCliffLevel ? TerrainCliffLevel(image, source, point) : -1;
  const auto desiredCliffLevel = std::clamp(levelBefore + (actionId == 325 ? 1 : -1), 0, 15);
  const bool groundAfter = sampleAgain(after);
  if (completed != points.size() || (!visibility && !groundAfter) ||
      ((paint || attributeEdit || water || (empty && !visibility)) && (after.x != point.x || after.y != point.y || after.z != point.z)) ||
      (height && !lower && after.z <= point.z + 0.00005f) ||
      (lower && (after.z > point.z || (!worldBatch && !empty && after.z >= point.z - 0.00005f))) ||
      (adjustCliffLevel && levelAfter != (empty ? levelBefore : desiredCliffLevel))) {
    fail(L"READBACK_UNCERTAIN");
    return;
  }
  if ((observeUndo && !inspectUndo) || !capturedCells) {
    fail(L"HISTORY_UNCERTAIN");
    return;
  }
  std::wstring batchReadback;
  if (worldBatch) {
    batchReadback = L",\"points\":[";
    bool anyLowered = false;
    for (const auto& center : points) {
      auto changed = center;
      const bool hit = TerrainSampleWorld(context, changed);
      if ((!visibility && !hit) ||
          (height && !lower && changed.z <= center.z + 0.00005f) ||
          (lower && (changed.z > center.z || (empty && changed.z != center.z))) ||
          ((paint || water || attributeEdit || (visibility && hit)) &&
           (changed.x != center.x || changed.y != center.y || changed.z != center.z))) {
        fail(L"READBACK_UNCERTAIN");
        return;
      }
      if (lower && changed.z < center.z - 0.00005f) anyLowered = true;
      if (&center != &points.front())
        batchReadback += L",";
      batchReadback += L"{\"before\":" + TerrainWorldJson(center) + L",\"after\":" +
                       (hit ? TerrainWorldJson(changed) : L"null") + L"}";
    }
    if (lower && !empty && !anyLowered) {
      fail(L"READBACK_UNCERTAIN");
      return;
    }
    batchReadback += L"]";
  }
  if (observeUndo && empty) {
    Result(request, L"{\"status\":\"unchanged\",\"before\":" + TerrainWorldJson(point) +
                    L",\"after\":" + (groundAfter ? TerrainWorldJson(after) : L"null") + L",\"undoAvailable\":false" +
                    batchReadback + L"}");
    return;
  }
  const auto undoLabel = attributeEdit ? L"Undo" : L"Undo Terrain Brush";
  const auto undoCommand = attributeEdit ? TerrainEditCommand(root, undoLabel) : Command(root, GetMenu(root), undoLabel);
  const auto undoState = undoCommand.id ? GetMenuState(undoCommand.menu, undoCommand.position, MF_BYPOSITION) : UINT(-1);
  if (undoState == UINT(-1) || (undoState & (MF_DISABLED | MF_GRAYED))) {
    fail(L"HISTORY_UNCERTAIN");
    return;
  }
  const auto status = visibility ? L"visibility_edited" : water ? L"water_edited" :
                      attributeEdit || paint ? L"painted" : cliff ? L"sculpted" : lower ? L"lowered" : L"raised";
  const auto levels = adjustCliffLevel ? L",\"levelBefore\":" + std::to_wstring(levelBefore) +
                                        L",\"levelAfter\":" + std::to_wstring(levelAfter) : L"";
  Result(request, L"{\"status\":" + Quote(status) + L",\"before\":" + TerrainWorldJson(point) +
                  L",\"after\":" + (groundAfter ? TerrainWorldJson(after) : L"null") + L",\"undoAvailable\":true,\"undoAction\":" +
                  Quote(undoLabel) + levels + batchReadback + L"}");
}

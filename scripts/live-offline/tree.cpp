// Run the actual adapter traversal with a deterministic fake TreeView.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <algorithm>
#include <string>
#include <vector>
#include <unordered_set>
#include <iostream>
#include <stdexcept>
#include <functional>
#include <chrono>
#include <cmath>
struct TerrainWorldPoint {float x, y, z;};
#include "../../native/live-editor/terrain_samples.inc"

static int total, visits, changed, width, selected;
static ULONGLONG clockMs;
static std::wstring Quote(const std::wstring &s) { return L"\"" + s + L"\""; }
static std::wstring PlacementHash(const std::wstring &s) {
  return std::to_wstring(std::hash<std::wstring>{}(s));
}
static LRESULT SendTest(HWND, UINT msg, WPARAM key, LPARAM arg) {
  if (msg == TVM_GETCOUNT) return total;
  if (msg == TVM_GETNEXTITEM) {
    if (key == TVGN_ROOT) return total ? 1 : 0;
    return key == TVGN_NEXT && arg < total ? arg + 1 : 0;
  }
  if (msg != TVM_GETITEMW) throw std::runtime_error("unexpected message");
  auto row = reinterpret_cast<TVITEMW *>(arg);
  auto id = reinterpret_cast<uintptr_t>(row->hItem);
  if (id == selected) row->state |= TVIS_SELECTED;
  auto text = std::wstring(width, L'x') + (id == changed ? L"new" : L"row") + std::to_wstring(id);
  wcscpy_s(row->pszText, size_t(row->cchTextMax), text.c_str());
  ++visits;
  return 1;
}
#define SendMessageW SendTest
#define GetTickCount64() clockMs
#define GetDlgCtrlID(tree) 134
#include "../../native/live-editor/tree_snapshot.inc"
#undef GetDlgCtrlID
#undef GetTickCount64
#undef SendMessageW

static void check(bool valid) {
  if (!valid) throw std::runtime_error("tree snapshot mismatch");
}
static auto root = reinterpret_cast<HWND>(1);
static auto tree = reinterpret_cast<HWND>(2);
static const std::wstring token = L"b61fe266-6019-478b-a249-c16347050add";

static std::vector<std::wstring> read(const std::wstring &id) {
  std::vector<std::wstring> pages;
  std::wstring hash;
  int offset = 0;
  do {
    auto page = ReadModuleTreePage(root, tree, offset, hash, id);
    check(!page.json.empty() && (hash.empty() || hash == page.hash));
    hash = page.hash;
    int rows = 0;
    for (size_t pos = 0; (pos = page.json.find(L"\"handle\":", pos)) != std::wstring::npos; ++pos) ++rows;
    check(rows <= 128 && (rows || !total));
    offset += rows;
    pages.push_back(page.json);
  } while (offset < total);
  check(offset == total);
  return pages;
}
int main() {
  using namespace std::chrono;
  std::vector<TerrainWorldPoint> points;
  check(TerrainSampleCoordinates(L"1.25,2;-3,4.75", points) && points.size()==2 &&
        points[0].x==1.25f && points[1].y==4.75f);
  for (auto bad : {L"", L"1,2;", L"1,2,3", L"1", L"nan,0", L"65537,1",
                   L"1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2;1,2"}) {
    points.clear();
    check(!TerrainSampleCoordinates(bad, points));
  }
  for (int n : {0, 1, 128, 129, 1000, 4096, 8192, 777}) {
    total = n;
    width = n == 777 ? 380 : 0;
    visits = 0;
    auto start = steady_clock::now();
    auto old = read(L"");
    const auto middle = steady_clock::now();
    const int legacy = visits;
    visits = 0;
    auto optimized = read(token);
    const auto end = steady_clock::now();
    check(old == optimized && legacy == int(old.size()) * n);
    check(visits == (old.size() > 1 ? 2 : 1) * n);
    std::cout << n << " rows, " << old.size() << " pages, " << legacy << " -> " << visits
              << " visits, " << duration_cast<microseconds>(middle-start).count()
              << " -> " << duration_cast<microseconds>(end-middle).count() << " us\n";
  }
  width = 0;
  total = 300;
  auto first = ReadModuleTreePage(root, tree, 0, L"", token);
  changed = 1;
  auto mid = ReadModuleTreePage(root, tree, 128, first.hash, token);
  check(first.hash == mid.hash);
  auto last = ReadModuleTreePage(root, tree, 256, first.hash, token);
  check(last.hash != first.hash);
  first = ReadModuleTreePage(root, tree, 0, L"", token);
  ++total;
  check(ReadModuleTreePage(root, tree, 128, first.hash, token).hash.empty());
  first = ReadModuleTreePage(root, tree, 0, L"", token);
  clockMs += 10001;
  changed = 2;
  check(ReadModuleTreePage(root, tree, 128, first.hash, token).hash != first.hash);
  first = ReadModuleTreePage(root, tree, 0, L"", token);
  changed = 3;
  check(ReadModuleTreePage(root, tree, 128, first.hash, std::wstring(36,L'3')).hash != first.hash);
  // Selection may move without changing tree rows, data or graph hashes.
  // Never publish the stale selected flag at the end of a continuation.
  selected = 2;
  first = ReadModuleTreePage(root, tree, 0, L"", token);
  check(!first.json.empty() && first.json.find(L"\"selected\":true") != std::wstring::npos);
  check(ReadModuleTreePage(root, tree, 128, first.hash, token).hash == first.hash);
  selected = 300;
  check(ModuleTree(tree).hash == first.hash);
  last = ReadModuleTreePage(root, tree, 256, first.hash, token);
  check(last.selectionChanged && last.json.empty() && last.hash.empty());
  check(read(L"") == read(token));
  first = ReadModuleTreePage(root, tree, 0, L"", token);
  clockMs += 10001;
  selected = 0;
  check(ReadModuleTreePage(root, tree, 128, first.hash, token).selectionChanged);
  total = 8193;
  check(ReadModuleTreePage(root, tree, 0, L"", token).hash.empty());
}

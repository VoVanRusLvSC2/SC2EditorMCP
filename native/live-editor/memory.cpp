// Original Editor operations on its selected GUI thread. No private Toolkit
// code, archive changes or hardware input. Explicit opt-in only.
#include "memory_protocol.h"
#include <commctrl.h>
#include <shlobj.h>
#include <string>
#include <vector>
#include <algorithm>
#include <cmath>
#include <cwctype>
#include <cstring>
#include <optional>
#include <map>
#include <unordered_set>
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "comctl32.lib")
static HWND boundWindow = nullptr;
static WNDPROC previousProcedure = nullptr;
static std::map<HWND, WNDPROC> windowProcedures;
static LiveDataRequest editStorage{};
static LiveDataRequest *activeEdit = nullptr;
static HWND ownInline = nullptr;
static ULONGLONG editStarted = 0;
static std::wstring inlineInitial;
static uintptr_t inlineGeneration = 0;
static bool deadlineSent = false;
static UINT_PTR deadlineTimer = 0;
static std::vector<HWND> beforeDialogs;
static std::wstring Text(HWND h) {
  wchar_t b[4096]{};
  GetWindowTextW(h, b, 4096);
  return b;
}
static std::wstring Class(HWND h) {
  wchar_t b[128]{};
  GetClassNameW(h, b, 128);
  return b;
}
static BOOL CALLBACK Child(HWND h, LPARAM p) {
  reinterpret_cast<std::vector<HWND> *>(p)->push_back(h);
  return TRUE;
}
static std::vector<HWND> Children(HWND h) {
  std::vector<HWND> v;
  EnumChildWindows(h, Child, reinterpret_cast<LPARAM>(&v));
  return v;
}
static std::vector<HWND> Roots() {
  std::vector<HWND> v;
  EnumThreadWindows(GetCurrentThreadId(), Child, reinterpret_cast<LPARAM>(&v));
  return v;
}
static HWND Control(HWND root, int id, const wchar_t *type) {
  HWND found = nullptr;
  for (HWND h : Children(root))
    if (GetDlgCtrlID(h) == id && Class(h) == type) {
      if (found)
        return nullptr;
      found = h;
    }
  return found;
}
static std::wstring Cell(HWND list, int row, int col) {
  wchar_t b[8192]{};
  LVITEMW x{};
  x.iSubItem = col;
  x.pszText = b;
  x.cchTextMax = 8192;
  SendMessageW(list, LVM_GETITEMTEXTW, row, reinterpret_cast<LPARAM>(&x));
  return b;
}
static std::wstring Quote(const std::wstring &text) {
  std::wstring s = L"\"";
  for (auto c : text) {
    if (c == L'"' || c == L'\\')
      s += L'\\';
    if (c == L'\n')
      s += L"\\n";
    else if (c == L'\r')
      s += L"\\r";
    else if (c == L'\t')
      s += L"\\t";
    else if (c >= 32)
      s += c;
  }
  return s + L"\"";
}
static std::wstring Table(HWND list, int limit, int offset = 0) {
  if (!list)
    return L"null";
  int rows = int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0));
  HWND header = reinterpret_cast<HWND>(SendMessageW(list, LVM_GETHEADER, 0, 0));
  int cols = int(SendMessageW(header, HDM_GETITEMCOUNT, 0, 0));
  if (rows < 0 || rows > 200000 || cols < 0 || cols > 16 || offset < 0 || offset > 200000)
    return L"null";
  std::wstring j = L"{\"count\":" + std::to_wstring(rows) + L",\"selected\":" +
                   std::to_wstring(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED)) +
                   L",\"headers\":[";
  for (int c = 0; c < cols; c++) {
    if (c)
      j += L",";
    wchar_t b[256]{};
    HDITEMW x{};
    x.mask = HDI_TEXT;
    x.pszText = b;
    x.cchTextMax = 256;
    SendMessageW(header, HDM_GETITEMW, c, reinterpret_cast<LPARAM>(&x));
    j += Quote(b);
  }
  j += L"],\"rows\":[";
  for (int r = offset; r < (std::min)(rows, offset + limit); r++) {
    if (r != offset)
      j += L",";
    j += L"[";
    for (int c = 0; c < cols; c++) {
      if (c)
        j += L",";
      j += Quote(Cell(list, r, c));
    }
    j += L"]";
  }
  return j + L"]}";
}
static std::wstring Clean(std::wstring s) {
  s.erase(std::remove(s.begin(), s.end(), L'&'), s.end());
  auto p = s.find(L'\t');
  if (p != s.npos)
    s.resize(p);
  return s;
}
struct MenuCommand {
  HMENU menu = nullptr;
  int position = -1;
  UINT id = 0;
};
static MenuCommand Command(HWND root, HMENU menu, const std::wstring &name, int depth = 0) {
  if (!menu || depth > 8)
    return {};
  MenuCommand found;
  int count = GetMenuItemCount(menu);
  if (count < 0 || count > 256)
    return {};
  for (int i = 0; i < count; i++) {
    wchar_t label[256]{};
    GetMenuStringW(menu, i, label, 256, MF_BYPOSITION);
    HMENU sub = GetSubMenu(menu, i);
    MenuCommand candidate;
    if (sub) {
      SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(sub), MAKELPARAM(i, FALSE));
      candidate = Command(root, sub, name, depth + 1);
    } else if (Clean(label) == name)
      candidate = {menu, i, GetMenuItemID(menu, i)};
    if (candidate.id) {
      if (found.id)
        return {};
      found = candidate;
    }
  }
  return found;
}
static bool Invoke(HWND root, const wchar_t *label, bool checkedOnly = false,
                   bool *changed = nullptr, UINT *readOnlyCommand = nullptr) {
  HMENU menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  auto command = Command(root, menu, label);
  if (!command.id)
    return false;
  UINT state = GetMenuState(command.menu, command.position, MF_BYPOSITION);
  if (state == UINT(-1) || (state & (MF_DISABLED | MF_GRAYED)))
    return false;
  if (!checkedOnly || !(state & MF_CHECKED)) {
    if (changed)
      *changed = true;
    if (readOnlyCommand) *readOnlyCommand = command.id;
    SendMessageW(root, WM_COMMAND, command.id, 0);
    if (readOnlyCommand) *readOnlyCommand = 0;
  }
  return true;
}
static void Result(LiveDataRequest *b, const std::wstring &s) {
  if (s.size() >= 32768) {
    b->error = 2;
    wcscpy_s(b->result, L"{\"error\":\"LIVE_MEMORY_RESULT_BOUND\"}");
  } else
    wcscpy_s(b->result, s.c_str());
}
static bool Fail(LiveDataRequest *b, const wchar_t *code) {
  b->error = 1;
  Result(b, L"{\"error\":" + Quote(code) + L"}");
  return false;
}
#include "document.inc"
#include "placement.inc"
#include "palette.inc"
#include "terrain_brush.inc"
#include "transfer_paths.inc"
#include "xml_buffer.inc"
static bool InvokeTriggerUsage(const LiveDataRequest *request, HWND root);
static bool InvokeTriggerRawView(HWND root);
static void InvalidateTriggerRawView(HWND root);
static void Dispatch(HWND window, WPARAM atom, HWND triggerDialog = nullptr);
#include "module_inspection.inc"
#include "region_properties.inc"
#include "region_shapes.inc"
#include "camera_properties.inc"
#include "file_dialog.inc"
#include "lighting_current.inc"
enum class RawRowState { Found, Missing, Incomplete, Ambiguous };
struct RawRowResult { RawRowState state; int index = -1; };
static RawRowResult FindRawRow(HWND list, int count, const std::wstring &id) {
  if (!list || count < 0 || count > 10000)
    return {RawRowState::Incomplete};
  int found = -1;
  const auto annotated = id + L" (";
  for (int i = 0; i < count; i++) {
    auto label = Cell(list, i, 0);
    if (label.empty())
      return {RawRowState::Incomplete};
    if (label != id && !(label.rfind(annotated, 0) == 0 && label.back() == L')'))
      continue;
    if (found >= 0)
      return {RawRowState::Ambiguous};
    found = i;
  }
  return {found < 0 ? RawRowState::Missing : RawRowState::Found, found};
}
static int UnitRow(HWND root, const wchar_t *unit) {
  auto list = Control(root, 1025, L"SysListView32");
  return FindRawRow(list, int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0)), unit).index;
}
static std::wstring Raw(std::wstring name) {
  const std::wstring prefix = L"(Basic) ";
  if (name.rfind(prefix, 0) == 0)
    name = name.substr(prefix.size());
  if (name.rfind(L"* ", 0) == 0)
    name = name.substr(2);
  return name;
}
static int FieldRow(HWND root, const wchar_t *field, int &valueColumn) {
  auto names = Control(root, 2025, L"SysListView32"),
       values = Control(root, 2026, L"SysListView32");
  if (!names || !values)
    return -1;
  auto header = reinterpret_cast<HWND>(SendMessageW(values, LVM_GETHEADER, 0, 0));
  if (SendMessageW(header, HDM_GETITEMCOUNT, 0, 0) != 1)
    return -1;
  valueColumn = 0;
  int found = -1, count = int(SendMessageW(names, LVM_GETITEMCOUNT, 0, 0));
  if (count < 0 || count > 2000 || SendMessageW(values, LVM_GETITEMCOUNT, 0, 0) != count)
    return -1;
  auto key = std::wstring(L"CUnit_") + field;
  for (int i = 0; i < count; i++)
    if (Raw(Cell(names, i, 0)) == key ||
        (count == 1 && Text(Control(root, 2020, L"Edit")) == key &&
         Raw(Cell(names, i, 0)).size() >= 3 && key.rfind(Raw(Cell(names, i, 0)), 0) == 0)) {
      if (found >= 0)
        return -1;
      found = i;
    }
  return found;
}
static bool Selected(HWND root, const wchar_t *unit) {
  auto list = Control(root, 1025, L"SysListView32");
  int row = UnitRow(root, unit);
  return row >= 0 && SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) == 1 &&
         SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED) == row;
}
static bool FieldsForUnit(HWND root, const wchar_t *unit) {
  HWND values = Control(root, 2026, L"SysListView32");
  int row = UnitRow(root, unit);
  if (!values || !IsWindowVisible(values) || row < 0)
    return false;
  HWND header = reinterpret_cast<HWND>(SendMessageW(values, LVM_GETHEADER, 0, 0));
  if (SendMessageW(header, HDM_GETITEMCOUNT, 0, 0) != 1)
    return false;
  wchar_t label[8192]{};
  HDITEMW item{};
  item.mask = HDI_TEXT;
  item.pszText = label;
  item.cchTextMax = 8192;
  if (!SendMessageW(header, HDM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)))
    return false;
  return std::wstring(label) == Cell(Control(root, 1025, L"SysListView32"), row, 0);
}
static HWND OwnDialog() {
  HWND found = nullptr;
  for (auto h : Roots())
    if (IsWindowVisible(h) && Class(h) == L"#32770" &&
        std::find(beforeDialogs.begin(), beforeDialogs.end(), h) == beforeDialogs.end()) {
      auto owner = GetWindow(h, GW_OWNER);
      bool ours = false;
      for (int i = 0; owner && i < 16; i++, owner = GetWindow(owner, GW_OWNER))
        if (owner == (activeEdit ? reinterpret_cast<HWND>(activeEdit->window) : boundWindow))
          ours = true;
      if (ours) {
        if (found)
          return nullptr;
        found = h;
      }
    }
  return found;
}
static HWND Inline(HWND root) {
  auto values = Control(root, 2026, L"SysListView32");
  HWND found = nullptr;
  for (auto h : Children(values))
    if (Class(h) == L"Edit" && GetDlgCtrlID(h) == 65535 && IsWindowVisible(h)) {
      if (found)
        return nullptr;
      found = h;
    }
  return found;
}
static bool Numeric(const std::wstring &text, double &number) {
  wchar_t *end = nullptr;
  number = wcstod(text.c_str(), &end);
  return !text.empty() && end && !*end && std::isfinite(number);
}
static bool LocalSource(HWND root, const wchar_t *unit) {
  auto title = Text(root);
  auto end = title.find(L"] - StarCraft II Editor");
  if (end == title.npos)
    return false;
  auto start = title.find_last_of(L"/\\", end);
  if (start == title.npos)
    return false;
  auto file = title.substr(start + 1, end - start - 1);
  if (!file.empty() && file.back() == L'*')
    file.pop_back();
  int row = UnitRow(root, unit);
  return row >= 0 && Cell(Control(root, 1025, L"SysListView32"), row, 1) == file;
}
#include "data_xml.inc"

static void FocusDataFieldCell(HWND root, HWND list, int row, int column) {
  for (HWND table : {list, Control(root, 2025, L"SysListView32")}) {
    LVITEMW item{};
    item.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
    SendMessageW(table, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&item));
    item.state = LVIS_SELECTED | LVIS_FOCUSED;
    SendMessageW(table, LVM_SETITEMSTATE, row, reinterpret_cast<LPARAM>(&item));
    SendMessageW(table, LVM_SETSELECTIONMARK, 0, row);
  }
  NMITEMACTIVATE event{};
  event.hdr = {list, 2026, NM_CLICK};
  event.iItem = row;
  event.iSubItem = column;
  LVITEMW native{};
  native.mask = LVIF_PARAM;
  native.iItem = row;
  SendMessageW(list, LVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&native));
  event.lParam = native.lParam;
  RECT rectangle{};
  rectangle.top = column;
  rectangle.left = LVIR_BOUNDS;
  if (SendMessageW(list, LVM_GETSUBITEMRECT, row, reinterpret_cast<LPARAM>(&rectangle))) {
    event.ptAction.x = (rectangle.left + rectangle.right) / 2;
    event.ptAction.y = (rectangle.top + rectangle.bottom) / 2;
  }
  SendMessageW(GetParent(list), WM_NOTIFY, 2026, reinterpret_cast<LPARAM>(&event));
  SetActiveWindow(root);
  SetFocus(list);
}

static bool UnitAbilityId(const std::wstring &id) {
  if (id.empty() || id.size() > 127) return false;
  auto letter = [](wchar_t c) { return (c >= L'a' && c <= L'z') || (c >= L'A' && c <= L'Z') || c == L'_'; };
  return letter(id[0]) && std::all_of(id.begin(), id.end(), [&](wchar_t c) { return letter(c) || (c >= L'0' && c <= L'9'); });
}

static bool UnitAbilityListChange(const std::wstring &current, const std::wstring &action,
                                  const std::wstring &ability, std::wstring &requested) {
  if ((action != L"attach" && action != L"detach") || !UnitAbilityId(ability)) return false;
  std::vector<std::wstring> values;
  if (!current.empty() && current != L"()") {
    if (current.size() < 3 || current.front() != L'(' || current.back() != L')') return false;
    size_t start = 1;
    while (true) {
      const auto separator = current.find(L'|', start);
      const auto end = separator == current.npos ? current.size() - 1 : separator;
      const auto value = current.substr(start, end - start);
      if (!UnitAbilityId(value)) return false;
      values.push_back(value);
      if (separator == current.npos) break;
      start = separator + 1;
    }
  }
  const auto found = std::find(values.begin(), values.end(), ability);
  if ((action == L"attach" && found != values.end()) || (action == L"detach" && found == values.end())) {
    requested = current;
    return true;
  }
  if (action == L"attach") values.push_back(ability);
  else {
    if (std::find(found + 1, values.end(), ability) != values.end()) return false;
    values.erase(found);
  }
  requested.clear();
  for (const auto &value : values) {
    requested += requested.empty() ? L"(" : L"|";
    requested += value;
  }
  if (!requested.empty()) requested += L")";
  return requested.size() < 4096;
}
#include "data_shortcuts.inc"
#include "trigger_patch_history.inc"
#include "ui_xml.inc"
#include "ui_layout_remove.inc"
#include "catalog.inc"
#include "terrain_region.inc"
#include "placement_current.inc"
#include "region_create.inc"
static uintptr_t CurrentDialogContext(uintptr_t image, HWND dialog, uintptr_t table) {
  if (GetWindowThreadProcessId(dialog, nullptr) != GetCurrentThreadId() ||
      static_cast<uintptr_t>(GetWindowLongPtrW(dialog, DWLP_DLGPROC)) != image + 0x1f25f20 || !TerrainRegionBuild())
    return 0;
  const auto find = reinterpret_cast<TerrainLookup>(image + kViewportLookup);
  const auto widget = reinterpret_cast<uintptr_t>(find(dialog));
  const auto context = TerrainRead<uintptr_t>(widget, 0x20);
  return TerrainRead<uintptr_t>(widget, 0) == image + 0x37d0738 &&
         TerrainRead<uintptr_t>(widget, 0x18) == image + 0x2eecc0 &&
         TerrainRead<uintptr_t>(context, 0) == image + table &&
         TerrainRead<uintptr_t>(context, 8) == widget ? context : 0;
}

struct CurrentCheckItem { HTREEITEM handle; unsigned checked; bool desired; };

static bool CurrentChecklistConfigure(uintptr_t image, HWND tree, uintptr_t list,
                                      const std::vector<CurrentCheckItem>& requested) {
  if (!tree || !IsWindowVisible(tree) || !list || requested.empty() || requested.size() > 32 ||
      !TerrainEntry(image, 0x8b2650, "\x48\x89\x5c\x24\x08\x48\x89\x74\x24\x10\x57\x48\x83\xec\x20\x41\x0f\xb6\xf0\x8b\xfa\x48\x8b\xd9\xe8\x43\xf6\xff\xff") ||
      !TerrainEntry(image, 0x8b1c20, "\x48\x89\x5c\x24\x08\x44\x8b\x49\x70\x33\xdb\x4c\x8b\xd9\x44\x8b\xc3\x45\x85\xc9\x7e\x22"))
    return false;
  const auto lookup = reinterpret_cast<TerrainLookup>(image + kViewportLookup);
  const auto treeWidget = reinterpret_cast<uintptr_t>(lookup(tree));
  const auto rows = TerrainRead<uintptr_t>(list, 0x80);
  if (!treeWidget || TerrainRead<uintptr_t>(list, 0) != image + 0x35c81b0 ||
      TerrainRead<uintptr_t>(list, 0x20) != treeWidget || !rows ||
      TerrainRead<unsigned>(list, 0x70) != requested.size())
    return false;

  std::map<int, bool> desired;
  const auto checked = reinterpret_cast<bool (__fastcall *)(uintptr_t, int)>(image + 0x8b1c20);
  for (size_t index = 0; index < requested.size(); ++index) {
    const auto row = rows + index * 0xc8;
    const auto handle = TerrainRead<HTREEITEM>(row, 8);
    const auto id = TerrainRead<int>(row, 0);
    const auto item = std::find_if(requested.begin(), requested.end(), [&](const CurrentCheckItem& entry) {
      return entry.handle == handle;
    });
    if (item == requested.end() || !handle || id < 0 || id >= 32 || TerrainRead<int>(row, 4) != -1 ||
        (item->checked != 1 && item->checked != 2) || checked(list, id) != (item->checked == 2) ||
        !desired.emplace(id, item->desired).second)
      return false;
  }
  const auto setChecked = reinterpret_cast<void (__fastcall *)(uintptr_t, int, bool)>(image + 0x8b2650);
  for (const auto& entry : desired)
    if (checked(list, entry.first) != entry.second)
      setChecked(list, entry.first, entry.second);
  return std::all_of(desired.begin(), desired.end(), [&](const auto& entry) {
    return checked(list, entry.first) == entry.second;
  });
}

static bool CurrentLocaleConfigure(HWND dialog, HWND tree, const std::vector<ComponentLocale>& locales,
                                   const std::wstring& requested) {
  const auto image = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  const auto context = CurrentDialogContext(image, dialog, 0x35b17e8);
  const auto accept = GetDlgItem(dialog, 11);
  if (!context || !accept || !TerrainRead<uintptr_t>(context, 0x140) ||
      !TerrainEntry(image, 0x79acc0, "\x40\x57\x48\x83\xec\x20\x48\x83\xb9\xd0\x00\x00\x00\x00\x48\x8b\xf9\x74\x6d\x48\x8b\x89\x40\x01\x00\x00"))
    return false;
  const auto lookup = reinterpret_cast<TerrainLookup>(image + kViewportLookup);
  const auto acceptWidget = reinterpret_cast<uintptr_t>(lookup(accept));
  if (!acceptWidget || TerrainRead<uintptr_t>(context, 0xd0) != acceptWidget) return false;
  std::vector<CurrentCheckItem> checks;
  for (const auto& locale : locales)
    checks.push_back({locale.item, locale.checked, locale.code == requested});
  if (!CurrentChecklistConfigure(image, tree, TerrainRead<uintptr_t>(context, 0x148), checks)) return false;
  // The original locale dialog recomputes OK from its own checkbox model.
  reinterpret_cast<void (__fastcall *)(uintptr_t)>(image + 0x79acc0)(context);
  return IsWindowEnabled(accept);
}

static bool CurrentMapOptionsConfigure(HWND dialog, const std::wstring& requested) {
  static const wchar_t* labels[] = {
    L"All Units Use Base Height", L"Disable Observers", L"Disable Recover Game", L"Disable Replay Recording",
    L"Disable Take Command", L"Disable Trigger Preloading", L"Disable View Everyone",
    L"Hide Errors During Online Games", L"Hide Errors During Test Document", L"Show Game Start Countdown",
    L"Stagger Periodic Trigger Events", L"Use Horizontal Field Of View",
  };
  const auto tree = Control(dialog, 36, L"SysTreeView32");
  const auto tabs = Control(dialog, 13, L"SysTabControl32");
  if (!tree || !tabs || !IsWindowVisible(tree) || SendMessageW(tabs, TCM_GETCURSEL, 0, 0) != 1 ||
      requested.size() != std::size(labels) || SendMessageW(tree, TVM_GETCOUNT, 0, 0) != std::size(labels) ||
      std::any_of(requested.begin(), requested.end(), [](wchar_t c) { return c != L'-' && c != L'0' && c != L'1'; }))
    return false;
  const auto image = reinterpret_cast<uintptr_t>(GetModuleHandleW(nullptr));
  const auto context = CurrentDialogContext(image, dialog, 0x35aa5d8);
  const auto page = TerrainRead<uintptr_t>(context, 0x168);
  const auto pageTable = TerrainRead<uintptr_t>(page, 0);
  if (pageTable != image + 0x35e5ac8 || TerrainRead<uintptr_t>(pageTable, 0x1a8) != image + 0x9d7720)
    return false;
  std::vector<CurrentCheckItem> checks;
  auto row = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  for (size_t index = 0; index < std::size(labels); ++index) {
    wchar_t text[96]{};
    TVITEMW item{};
    item.mask = TVIF_TEXT | TVIF_STATE | TVIF_PARAM;
    item.hItem = row;
    item.stateMask = TVIS_STATEIMAGEMASK;
    item.pszText = text;
    item.cchTextMax = std::size(text);
    if (!row || !SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)) ||
        wcscmp(text, labels[index]) || item.lParam != static_cast<LPARAM>(index))
      return false;
    const auto checked = (item.state & TVIS_STATEIMAGEMASK) >> 12;
    const auto desired = requested[index] == L'-' ? checked == 2 : requested[index] == L'1';
    checks.push_back({row, checked, desired});
    row = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(row)));
  }
  return !row && CurrentChecklistConfigure(image, tree, TerrainRead<uintptr_t>(page, 0xf8), checks);
}
static bool OwnInline() {
  return ownInline && IsWindow(ownInline) && Inline(boundWindow) == ownInline &&
         GetPropW(ownInline, kLiveMemoryMessage) == reinterpret_cast<HANDLE>(inlineGeneration);
}
static bool CancelInline() {
  if (!OwnInline() || Text(ownInline) != inlineInitial)
    return false;
  PostMessageW(ownInline, WM_KEYDOWN, VK_ESCAPE, 0);
  PostMessageW(ownInline, WM_KEYUP, VK_ESCAPE, 0);
  return true;
}
static void CALLBACK EditDeadline(HWND, UINT, UINT_PTR, DWORD) {
  if (activeEdit && !deadlineSent && GetTickCount64() - editStarted > 30000) {
    deadlineSent = true;
    CancelInline();
  }
}
static void CurrentHistoryMenu(LiveDataRequest* request, HWND root) {
  const bool stateOnly = !wcscmp(request->field, L"state");
  if (request->pid != GetCurrentProcessId() || !IsWindowEnabled(root) || Text(root) != request->title ||
      request->unit[0] || (!stateOnly && request->field[0]) || request->expected[0] || request->value[0] || request->token[0] ||
      activeEdit || componentDialog.input || triggerTransfer) {
    Fail(request, L"LIVE_HISTORY_CONTEXT_CHANGED");
    return;
  }
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  if (!GetGUIThreadInfo(GetCurrentThreadId(), &input) || input.hwndCapture || input.hwndMenuOwner || input.hwndMoveSize ||
      (input.hwndActive && !IsWindowEnabled(input.hwndActive))) {
    Fail(request, L"LIVE_HISTORY_NATIVE_INPUT_PRESENT");
    return;
  }
  const auto focusClass = Class(input.hwndFocus);
  if (((focusClass == L"Edit" || focusClass == L"RichEdit20W") &&
       !(GetWindowLongPtrW(input.hwndFocus, GWL_STYLE) & ES_READONLY) &&
       (GetDlgCtrlID(input.hwndFocus) == 65535 || SendMessageW(input.hwndFocus, EM_GETMODIFY, 0, 0))) ||
      (focusClass == L"Scintilla" && !SendMessageW(input.hwndFocus, 2140, 0, 0) &&
       SendMessageW(input.hwndFocus, 2159, 0, 0) &&
       (stateOnly || DataXmlOwnedHistorySide(root, input.hwndFocus).empty()))) {
    Fail(request, L"LIVE_HISTORY_NATIVE_INPUT_PRESENT");
    return;
  }
  if (stateOnly && GetActiveWindow() == root && Text(root).find(L"*]") != std::wstring::npos) {
    // Saving a newly imported library can leave Triggers active with its old
    // caption. The original handler refreshes it on the next real activation.
    const auto caption = PlacementTitle(Text(root));
    const auto delimiter = caption.find(L" - [");
    HWND terrain = nullptr;
    if (delimiter != std::wstring::npos) {
      const auto terrainCaption = L"Terrain" + caption.substr(delimiter);
      for (HWND window : Roots())
        if (window != root && IsWindowVisible(window) && IsWindowEnabled(window) &&
            GetWindowThreadProcessId(window, nullptr) == GetCurrentThreadId() &&
            Text(window) == terrainCaption) {
          if (terrain) { Fail(request, L"LIVE_HISTORY_CONTEXT_CHANGED"); return; }
          terrain = window;
        }
    }
    if (!terrain) { Fail(request, L"LIVE_HISTORY_CONTEXT_CHANGED"); return; }
    SetActiveWindow(terrain);
    if (GetActiveWindow() != terrain) { Fail(request, L"LIVE_HISTORY_CONTEXT_CHANGED"); return; }
  }
  if (GetActiveWindow() != root) SetActiveWindow(root);
  if (GetActiveWindow() != root || PlacementTitle(Text(root)) != PlacementTitle(request->title)) {
    Fail(request, L"LIVE_HISTORY_CONTEXT_CHANGED");
    return;
  }
  if (stateOnly) {
    Result(request, L"{\"activated\":true}");
    return;
  }
  const auto menu = GetMenu(root);
  int editIndex = -1;
  for (int index = 0; index < GetMenuItemCount(menu); ++index) {
    wchar_t text[128]{};
    GetMenuStringW(menu, index, text, std::size(text), MF_BYPOSITION);
    if (Clean(text) != L"Edit") continue;
    if (editIndex >= 0) {
      Fail(request, L"LIVE_HISTORY_MENU_AMBIGUOUS");
      return;
    }
    editIndex = index;
  }
  const auto edit = editIndex >= 0 ? GetSubMenu(menu, editIndex) : nullptr;
  if (!edit) {
    Fail(request, L"LIVE_HISTORY_MENU_UNAVAILABLE");
    return;
  }
  TerrainRegionContext terrain{};
  if ((Text(root).rfind(L"Terrain - [", 0) == 0 && TerrainRegionBind(root, terrain) &&
       !TerrainFocusViewport(root, terrain)) || GetActiveWindow() != root ||
      PlacementTitle(Text(root)) != PlacementTitle(request->title)) {
    Fail(request, L"LIVE_HISTORY_CONTEXT_CHANGED");
    return;
  }
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(edit), MAKELPARAM(editIndex, FALSE));
  std::wstring cutsceneHash;
  if (Text(root).rfind(L"Cutscenes - [", 0) == 0) {
    const auto timeline = Control(root, 44, L"SysTreeView32");
    if (timeline && IsWindowVisible(timeline)) cutsceneHash = ModuleTree(timeline, false, 0, true, 12000).hash;
  }
  Result(request, L"{\"menuRefreshed\":true,\"textCreateHistory\":" + Quote(TextCreateHistorySide(root)) +
                  L",\"cutsceneTimelineHash\":" + Quote(cutsceneHash) + L"}");
}
static void Execute(LiveDataRequest *b, HWND root) {
  const bool currentEditor = GetPropW(root, kLiveTerrainProfile) != nullptr;
  const unsigned operation = b->operation;
  const wchar_t textField = operation != 69 ? 0 : !wcscmp(b->field, L"trigger_hint_set") ? L'H' :
                            !wcscmp(b->field, L"trigger_grammar_text") ? L'G' :
                            !wcscmp(b->field, L"trigger_localized_text_set") ? L'L' : 0;
  if (b->token[0] && textField) {
    if (!currentEditor || !TakeTriggerPatchHistoryText(b, root, textField)) {
      Fail(b, L"LIVE_TRIGGER_PATCH_HISTORY_TEXT_CONTEXT_CHANGED");
      return;
    }
  } else if (operation != kLiveTriggerPatchHistory && !ObserveTriggerPatchHistoryOperation(b, root)) return;
  if (currentEditor && operation == kLiveHistoryMenu) {
    CurrentHistoryMenu(b, root);
    return;
  }
  const auto currentTitle = currentEditor ? Text(root) : L"";
  if (operation == kLiveTriggerPatchHistory) {
    TriggerPatchHistoryCommand(b, root, currentEditor);
    return;
  }
  if (operation == kLiveDataShortcuts) {
    DataShortcutCommand(b, root, currentTitle.rfind(L"Data - [", 0) == 0);
    return;
  }
  const bool unitAbilityEdit = currentTitle.rfind(L"Data - [", 0) == 0 && operation >= 3 && operation <= 6 &&
      (operation == 3 ? !wcscmp(b->field, L"AbilArray") : activeEdit && !wcscmp(activeEdit->field, L"AbilArray"));
  const bool currentData = currentTitle.rfind(L"Data - [", 0) == 0 &&
      (operation <= 2 || unitAbilityEdit || (operation >= 40 && operation <= 42) || operation == 64 ||
       (operation >= 91 && operation <= 93));
  const bool currentUi = currentTitle.rfind(L"UI - [", 0) == 0 &&
      ((operation >= 50 && operation <= 56) || (operation >= 60 && operation <= 62) ||
       operation == 64 || operation == 65);
  const bool currentTrigger = currentTitle.rfind(L"Triggers - [", 0) == 0;
  if (currentTrigger && triggerTransfer && operation != 68 && operation != 50 && operation != 55 && operation != 64) {
    Fail(b, L"LIVE_TRIGGER_TRANSFER_PENDING");
    return;
  }
  const bool currentLibrary = currentTrigger && (operation == 64 ||
      (operation == 51 && (!wcscmp(b->field, L"library.import") || !wcscmp(b->field, L"library.export"))) ||
      (operation >= 52 && operation <= 54 &&
       (componentDialog.mode == L"library.import" || componentDialog.mode == L"library.export")));
  const bool memberReceiptRequest = operation == 52 || (operation == 59 && !wcscmp(b->field, L"member_verified"));
  const auto memberMarker = currentTrigger && memberReceiptRequest ? ComponentMemberMarker(b->token) : L"";
  const bool currentMemberReceipt = !memberMarker.empty() && GetPropW(root, memberMarker.c_str());
  const bool currentGui = currentTrigger &&
      (currentMemberReceipt || (operation == 51 && CurrentTriggerAuthoringMode(b->field)) ||
       ((CurrentTriggerAuthoringMode(componentDialog.mode) || componentDialog.literalBinding || componentDialog.presetBinding) &&
        ((operation >= 52 && operation <= 54) || operation == 58 || operation == 59)));
  const bool currentFiles = (currentTitle.rfind(L"Text - [", 0) == 0 || currentTitle.rfind(L"Import - [", 0) == 0) &&
      ((operation >= 50 && operation <= 54) || (operation >= 57 && operation <= 59) || operation == 64 ||
       (operation == 69 && currentTitle.rfind(L"Text - [", 0) == 0 &&
        (!wcscmp(b->field, L"font_style_set") || !wcscmp(b->field, L"font_style_create") || !wcscmp(b->field, L"text_create") ||
         !wcscmp(b->field, L"text_create_continue") || !wcscmp(b->field, L"text_remove") ||
         !wcscmp(b->field, L"text_value_set"))));
  const bool currentSettings = (currentTitle.rfind(L"Terrain - [", 0) == 0 || currentTitle.rfind(L"Data - [", 0) == 0) &&
      ((operation == 51 && SettingsDialogMode(b->field)) ||
       (SettingsDialogMode(componentDialog.mode) &&
        ((operation >= 52 && operation <= 54) || operation == 58 || operation == 59)));
  const bool currentCutsceneFiles = currentTitle.rfind(L"Cutscenes - [", 0) == 0 &&
      (operation == 64 || (operation == 51 && !wcscmp(b->field, L"cutscene.export")) ||
       (operation >= 52 && operation <= 54 && componentDialog.mode == L"cutscene.export"));
  if (currentEditor && !currentData && !currentUi && !currentLibrary && !currentGui && !currentFiles && !currentSettings && !currentCutsceneFiles) {
    const std::wstring field = b->field;
    const bool terrain = currentTitle.rfind(L"Terrain - [", 0) == 0;
    if (operation == kLiveArchiveOpen && currentTitle == L"Terrain - StarCraft II Editor")
      CurrentArchiveOpen(b, root);
    else if ((operation == 50 && field == L"module") || (terrain && operation == 31 && field == L"module") ||
        (operation == 50 && currentTitle.rfind(L"Cutscenes - [", 0) == 0 && CutscenePreviewField(field)) ||
        (currentTrigger && (operation == 50 || operation == 55 || (operation >= 66 && operation <= 68) ||
                            (operation == 69 && (field == L"preflight" || field == L"read" ||
                                                 field == L"prepare_create" || field == L"inspect_create" ||
                                                 field == L"create" || field == L"type" || field == L"subtype" ||
                                                 field == L"constant" || field == L"option" || field == L"array" ||
                                                 field == L"dimensions" || field == L"size" ||
                                                 field == L"default_enabled" || field == L"base_type" ||
                                                 field == L"script_value" || field == L"trigger_state_set" || textField ||
                                                 field == L"trigger_grammar_mode" ||
                                                 field == L"trigger_script_set" || field == L"trigger_script_mode" ||
                                                 field == L"trigger_member_delete")))))
      ModuleInspectExecute(b, root);
    else if (!terrain)
      Fail(b, L"LIVE_MODULE_BUILD_OPERATION_UNSUPPORTED");
    else if (operation == kLiveLightingAmbient)
      CurrentLightingExecute(b, root);
    else if (operation == kLiveRegionCreate)
      CurrentRegionCreateExecute(b, root);
    else if (operation == kLiveTerrainPoint)
      TerrainRegionPoint(b, root);
    else if (operation == kLiveTerrainRaise || operation == kLiveTerrainPaint ||
             operation == kLiveTerrainCliff || operation == kLiveTerrainVision ||
             operation == kLiveTerrainWater || operation == kLiveTerrainPathing || operation == kLiveTerrainVisibility)
      TerrainRegionStroke(b, root);
    else if (operation == kLiveTerrainAttributeHistory)
      TerrainAttributeHistory(b, root);
    else if ((operation == 31 && (field.empty() || field == L"selection")) ||
             operation == 30 || operation == 32 || (operation >= 35 && operation <= 39))
      PlacementExecute(b, root, true);
    else if (operation >= 43 && operation <= 45)
      PaletteExecute(b, root, true);
    else
      Fail(b, L"LIVE_TERRAIN_BUILD_OPERATION_UNSUPPORTED");
    return;
  }
  if (triggerTransfer && b->operation != 68 && b->operation != 50 && b->operation != 55 &&
      b->operation != 64) {
    Fail(b, L"LIVE_TRIGGER_TRANSFER_PENDING");
    return;
  }
  if (b->operation == 64) {
    const auto temporary = LiveTemporaryDirectory(), components = LiveComponentDirectory();
    if (temporary.empty() || components.empty()) {
      Fail(b, L"LIVE_TRANSFER_TEMP_ROOT_INVALID");
      return;
    }
    Result(b, L"{\"temporaryDirectory\":" + Quote(temporary) + L",\"componentDirectory\":" +
                  Quote(components) + L"}");
    return;
  }
  if (b->operation == 63) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    TerrainBrushExecute(b, root);
    return;
  }
  if (operation == 50 && currentUi &&
      (!wcscmp(b->field, L"ui_layout_remove") || !wcscmp(b->field, L"ui_layout_remove_status") ||
       !wcscmp(b->field, L"ui_layout_remove_check"))) {
    if (!currentEditor || activeEdit) {
      Fail(b, L"LIVE_UI_REMOVE_UNAVAILABLE");
      return;
    }
    UiLayoutRemovalExecute(b, root);
    return;
  }
  if ((b->operation >= 60 && b->operation <= 62) || b->operation == 65) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    UiXmlExecute(b, root);
    return;
  }
  if ((b->operation >= 51 && b->operation <= 54) || (b->operation >= 56 && b->operation <= 59)) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    ComponentExecute(b, root, currentEditor);
    return;
  }
  if (b->operation == 50 || b->operation == 55 || b->operation == 66 || b->operation == 67 ||
      b->operation == 68 || b->operation == 69) {
    if ((b->operation == 66 || b->operation == 67 || b->operation == 68 || b->operation == 69 ||
         (b->operation == 50 && !wcscmp(b->field, L"import_remove"))) && activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    ModuleInspectExecute(b, root);
    return;
  }
  if (b->operation >= 43 && b->operation <= 45) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    PaletteExecute(b, root);
    return;
  }
  if (b->operation >= 91 && b->operation <= 93) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    CatalogExecute(b, root);
    return;
  }
  if (b->operation >= 40 && b->operation <= 42) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    DataXmlExecute(b, root, currentEditor);
    return;
  }
  if (b->operation >= 30 && b->operation <= 39) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    PlacementExecute(b, root);
    return;
  }
  if (b->operation >= 24 && b->operation <= 26) {
    if (activeEdit) {
      Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
      return;
    }
    DocumentExecute(b, root);
    return;
  }
  if (activeEdit && !OwnDialog() &&
      (!ownInline || !IsWindow(ownInline) || !IsWindowVisible(ownInline))) {
    if (ownInline &&
        GetPropW(ownInline, kLiveMemoryMessage) == reinterpret_cast<HANDLE>(inlineGeneration))
      RemovePropW(ownInline, kLiveMemoryMessage);
    activeEdit = nullptr;
    ownInline = nullptr;
  }
  if (b->pid != GetCurrentProcessId() || !IsWindow(root) || Text(root) != b->title ||
      Text(root).rfind(L"Data - [", 0) != 0 || (!IsWindowEnabled(root) && b->operation < 4)) {
    Fail(b, L"LIVE_MEMORY_CONTEXT_CHANGED");
    return;
  }
  if (activeEdit && b->operation < 4) {
    Fail(b, L"LIVE_MEMORY_EDIT_BUSY");
    return;
  }
  if (currentData && (operation == 1 || operation == 2) && (Inline(root) || DataXmlPendingManual(root))) {
    Fail(b, L"LIVE_DATA_PENDING_INPUT_PRESERVED");
    return;
  }
  if (b->operation == 0) {
    int readyColumn = 0;
    bool fieldReady = b->unit[0] && b->field[0] && Selected(root, b->unit) &&
                      LocalSource(root, b->unit) && FieldsForUnit(root, b->unit) &&
                      FieldRow(root, b->field, readyColumn) >= 0;
    std::wstring j = L"{\"title\":" + Quote(Text(root)) + L",\"controls\":[";
    bool comma = false;
    for (HWND h : Children(root)) {
      auto c = Class(h);
      if (!IsWindowVisible(h) || (c != L"Edit" && c != L"ComboBox" && c != L"SysListView32"))
        continue;
      if (comma)
        j += L",";
      comma = true;
      j += L"{\"id\":" + std::to_wstring(GetDlgCtrlID(h)) + L",\"type\":" + Quote(c) +
           L",\"text\":" + Quote(Text(h)) + L",\"table\":" +
           (c == L"SysListView32" ? Table(h, 6) : L"null") + L"}";
    }
    Result(b, j + L"],\"objects\":" + Table(Control(root, 1025, L"SysListView32"), 5) +
                  L",\"fields\":" + Table(Control(root, 2025, L"SysListView32"), 10) +
                  L",\"fieldValues\":" + Table(Control(root, 2026, L"SysListView32"), 10) +
                  L",\"unitReady\":" +
                  std::wstring(UnitRow(root, b->unit) >= 0 ? L"true" : L"false") +
                  L",\"fieldOwnerReady\":" +
                  std::wstring(FieldsForUnit(root, b->unit) ? L"true" : L"false") +
                  L",\"fieldReady\":" + std::wstring(fieldReady ? L"true" : L"false") +
                  L",\"mapMutation\":false}");
    return;
  }
  if (b->operation == 1) {
    // MFC menu updates use this GUI thread's active frame. This does not
    // SetForegroundWindow or inject input into the foreground application.
    SetActiveWindow(root);
    bool refresh = false;
    const std::wstring domain = b->value[0] ? b->value : L"Unit";
    const auto menu = DataXmlDomainMenu(domain, currentData);
    if (!menu) { Fail(b, L"LIVE_DATA_XML_DOMAIN_UNSUPPORTED"); return; }
    if ((!DataXmlDomainSelected(root, domain) && !Invoke(root, menu, false, &refresh)) ||
        !Invoke(root, L"Table View", true, &refresh) ||
        !Invoke(root, L"View Raw Data", true, &refresh)) {
      b->error = 3;
      Result(b, L"{\"error\":\"LIVE_MEMORY_NATIVE_VIEW_UNAVAILABLE\"}");
      return;
    }
    auto search = Control(root, 18, L"Edit");
    if (!search) {
      b->error = 4;
      return;
    }
    if (Text(search) != b->unit) {
      refresh = true;
      SendMessageW(search, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(b->unit));
      SendMessageW(GetParent(search), WM_COMMAND, MAKEWPARAM(18, EN_CHANGE),
                   reinterpret_cast<LPARAM>(search));
    }
    Result(b, L"{\"prepared\":true,\"refreshRequired\":" +
                  std::wstring(refresh ? L"true" : L"false") + L",\"mapMutation\":false}");
    return;
  }
  if (b->operation == 2) {
    const std::wstring domain = b->value[0] ? b->value : L"Unit";
    if (!DataXmlDomainMenu(domain, currentData) || (domain != L"Unit" && !DataXmlDomainSelected(root, domain))) {
      Fail(b, L"LIVE_DATA_XML_DOMAIN_UNSUPPORTED"); return;
    }
    auto list = Control(root, 1025, L"SysListView32");
    int row = UnitRow(root, b->unit);
    if (row < 0) {
      Fail(b, L"LIVE_MEMORY_EXACT_UNIT_NOT_READY");
      return;
    }
    bool refresh = !Selected(root, b->unit) || !FieldsForUnit(root, b->unit);
    if (refresh) {
      SendMessageW(list, LVM_ENSUREVISIBLE, row, FALSE);
      SetFocus(list);
      if (currentData) {
        if (!PlacementSelectListRow(list, row)) {
          Fail(b, L"LIVE_MEMORY_UNIT_SELECTION_UNCONFIRMED");
          return;
        }
      } else {
        LVITEMW item{};
        item.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
        SendMessageW(list, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&item));
        RECT rect{};
        rect.left = LVIR_LABEL;
        if (!SendMessageW(list, LVM_GETITEMRECT, row, reinterpret_cast<LPARAM>(&rect))) {
          Fail(b, L"LIVE_MEMORY_UNIT_ROW_NOT_VISIBLE");
          return;
        }
        LPARAM point = MAKELPARAM(rect.left + 4, (rect.top + rect.bottom) / 2);
        PostMessageW(list, WM_MOUSEMOVE, 0, point);
        PostMessageW(list, WM_LBUTTONDOWN, MK_LBUTTON, point);
        PostMessageW(list, WM_LBUTTONUP, 0, point);
      }
    }
    auto search = Control(root, 2020, L"Edit");
    auto key = std::wstring(L"CUnit_") + b->field;
    if (domain == L"Unit" && search && Text(search) != key) {
      refresh = true;
      SendMessageW(search, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(key.c_str()));
      SendMessageW(GetParent(search), WM_COMMAND, MAKEWPARAM(2020, EN_CHANGE),
                   reinterpret_cast<LPARAM>(search));
    }
    Result(b, L"{\"selectionRequested\":true,\"unit\":" + Quote(b->unit) + L",\"source\":" +
                  Quote(Cell(list, row, 1)) + L",\"refreshRequired\":" +
                  std::wstring(refresh ? L"true" : L"false") + L",\"mapMutation\":false}");
    return;
  }
  if (b->operation == 3) {
    if (Inline(root) || (unitAbilityEdit && (DataXmlPendingManual(root) || !DataXmlDomainSelected(root, L"Unit")))) {
      Fail(b, L"LIVE_MEMORY_EXISTING_INLINE_EDIT");
      return;
    }
    if (!Selected(root, b->unit) || !LocalSource(root, b->unit) || !FieldsForUnit(root, b->unit)) {
      Fail(b, L"LIVE_MEMORY_LOCAL_SELECTION_REQUIRED");
      return;
    }
    int column = 0, row = FieldRow(root, b->field, column);
    auto list = Control(root, 2026, L"SysListView32");
    if (row < 0) {
      Fail(b, L"LIVE_MEMORY_FIELD_UNRESOLVED");
      return;
    }
    // Display cells may be clipped. The complete original dialog value is checked before any
    // commit.
    double value = 0;
    if (!unitAbilityEdit && (!Numeric(b->value, value) || value < 0 || value >= 524288)) {
      Fail(b, L"LIVE_MEMORY_SCALAR_INVALID");
      return;
    }
    const std::vector<std::wstring> allowed = {L"LifeMax",      L"LifeStart", L"ShieldsMax",
                                               L"ShieldsStart", L"EnergyMax", L"EnergyStart",
                                               L"Speed",        L"LifeArmor"};
    if (!unitAbilityEdit && std::find(allowed.begin(), allowed.end(), b->field) == allowed.end()) {
      Fail(b, L"LIVE_MEMORY_FIELD_UNSUPPORTED");
      return;
    }
    beforeDialogs = Roots();
    editStorage = *b;
    activeEdit = &editStorage;
    editStarted = GetTickCount64();
    deadlineSent = false;
    FocusDataFieldCell(root, list, row, column);
    if ((unitAbilityEdit && GetFocus() != list) || !Invoke(root, L"Modify Value")) {
      activeEdit = nullptr;
      Fail(b, L"LIVE_MEMORY_MODIFY_UNAVAILABLE");
      return;
    }
    ownInline = Inline(root);
    if (ownInline) {
      inlineInitial = Text(ownInline);
      inlineGeneration++;
      SetPropW(ownInline, kLiveMemoryMessage, reinterpret_cast<HANDLE>(inlineGeneration));
    }
    if (!OwnDialog() && !ownInline)
      activeEdit = nullptr;
    Result(b, L"{\"editOpened\":" + std::wstring(activeEdit ? L"true" : L"false") + L",\"token\":" +
                  Quote(b->token) + L",\"verification\":\"read_back_required\"}");
    return;
  }
  if (b->operation >= 4 && b->operation <= 6) {
    if (!activeEdit || wcscmp(b->token, activeEdit->token) || !b->token[0]) {
      Fail(b, L"LIVE_MEMORY_OWNED_EDIT_REQUIRED");
      return;
    }
    if (OwnInline()) {
      if (b->operation == 4) {
        const auto value = Text(ownInline);
        std::wstring requested;
        std::wstring plan;
        if (unitAbilityEdit) {
          if (GetWindowTextLengthW(ownInline) != value.size() || value.size() >= 4095) {
            Fail(b, L"LIVE_DATA_UNIT_ABILITY_LIST_BOUND");
            return;
          }
          if (activeEdit->expected[0]) {
            if (value != inlineInitial || !UnitAbilityListChange(value, activeEdit->expected, activeEdit->value, requested)) {
              Fail(b, L"LIVE_DATA_UNIT_ABILITY_LIST_UNSUPPORTED");
              return;
            }
            plan = L",\"requestedValue\":" + Quote(requested) + L",\"fingerprint\":" + Quote(PlacementHash(value));
          }
        }
        Result(b, L"{\"editor\":\"inline\",\"unit\":" + Quote(activeEdit->unit) + L",\"field\":" +
                      Quote(activeEdit->field) + L",\"value\":" + Quote(value) + plan + L"}");
        return;
      }
      if (b->operation == 6) {
        if (!CancelInline()) {
          Fail(b, L"LIVE_MEMORY_MANUAL_INLINE_CHANGE_PRESERVED");
          return;
        }
        Result(b, L"{\"cancelRequested\":true}");
        return;
      }
      int column = 0;
      double expected = 0, current = 0;
      const auto inlineValue = Text(ownInline);
      std::wstring requested = activeEdit->value;
      const bool expectedValue = unitAbilityEdit
          ? inlineValue == inlineInitial && GetWindowTextLengthW(ownInline) == inlineValue.size() &&
            inlineValue.size() < 4095 && PlacementHash(inlineValue) == b->expected &&
            UnitAbilityListChange(inlineValue, activeEdit->expected, activeEdit->value, requested) && requested != inlineValue
          : Numeric(activeEdit->expected, expected) && Numeric(inlineValue, current) && current == expected;
      if (!expectedValue || !Selected(root, activeEdit->unit) ||
          !LocalSource(root, activeEdit->unit) || !FieldsForUnit(root, activeEdit->unit) ||
          FieldRow(root, activeEdit->field, column) < 0) {
        Fail(b, L"LIVE_MEMORY_STALE_INLINE_VALUE");
        return;
      }
      SendMessageW(ownInline, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(requested.c_str()));
      if (unitAbilityEdit && Text(ownInline) != requested) {
        Fail(b, L"LIVE_DATA_UNIT_ABILITY_INPUT_UNCONFIRMED");
        return;
      }
      PostMessageW(ownInline, WM_KEYDOWN, VK_RETURN, 0);
      PostMessageW(ownInline, WM_KEYUP, VK_RETURN, 0);
      Result(b, L"{\"commitRequested\":true,\"verification\":\"read_back_required\"}");
      return;
    }
    HWND dialog = OwnDialog();
    if (!dialog) {
      Fail(b, L"LIVE_MEMORY_OWNED_DIALOG_UNRESOLVED");
      return;
    }
    if (b->operation == 4) {
      std::wstring j = L"{\"dialog\":" + Quote(Text(dialog)) + L",\"controls\":[";
      bool comma = false;
      for (auto h : Children(dialog)) {
        auto c = Class(h);
        if (c != L"Edit" && c != L"Button")
          continue;
        if (comma)
          j += L",";
        comma = true;
        j += L"{\"id\":" + std::to_wstring(GetDlgCtrlID(h)) + L",\"type\":" + Quote(c) +
             L",\"text\":" + Quote(Text(h)) + L",\"enabled\":" +
             (IsWindowEnabled(h) ? L"true" : L"false") + L"}";
      }
      Result(b, j + L"]}");
      return;
    }
    if (b->operation == 6) {
      auto cancel = GetDlgItem(dialog, IDCANCEL);
      if (!cancel || !IsWindowEnabled(cancel)) {
        Fail(b, L"LIVE_MEMORY_CANCEL_UNAVAILABLE");
        return;
      }
      PostMessageW(dialog, WM_COMMAND, IDCANCEL, 0);
      Result(b, L"{\"cancelRequested\":true}");
      return;
    }
    Fail(b, L"LIVE_MEMORY_INLINE_ONLY");
    return;
  }
  b->error = 5;
  Result(b, L"{\"error\":\"LIVE_MEMORY_OPERATION_UNSUPPORTED\"}");
}
static void ExecuteSafe(LiveDataRequest *b, HWND window) {
  __try {
    Execute(b, window);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Fail(b, L"LIVE_MEMORY_NATIVE_EXCEPTION_UNCERTAIN");
  }
}
static void Dispatch(HWND window, WPARAM atom, HWND triggerDialog) {
  wchar_t name[256]{};
  if (!GlobalGetAtomNameW(ATOM(atom), name, 256)) {
    SetPropW(boundWindow, L"SC2LiveData.Debug.Error",
             reinterpret_cast<HANDLE>(static_cast<uintptr_t>(GetLastError())));
    return;
  }
  HANDLE map = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, name);
  if (!map) {
    SetPropW(boundWindow, L"SC2LiveData.Debug.Error",
             reinterpret_cast<HANDLE>(static_cast<uintptr_t>(GetLastError())));
    return;
  }
  auto b = static_cast<LiveDataRequest *>(
      MapViewOfFile(map, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(LiveDataRequest)));
  if (b) {
    if (b->magic == kLiveMemoryMagic && b->version == kLiveMemoryVersion &&
        b->window == reinterpret_cast<unsigned long long>(window) &&
        (!triggerDialog || (ComponentTriggerDispatchMatches(window, triggerDialog, b->operation) &&
                         componentDialog.token == b->token)) &&
        InterlockedCompareExchange(&b->state, 1, 0) == 0) {
      ExecuteSafe(b, window);
      InterlockedExchange(&b->state, 2);
    }
    UnmapViewOfFile(b);
  } else
    SetPropW(boundWindow, L"SC2LiveData.Debug.Error",
             reinterpret_cast<HANDLE>(static_cast<uintptr_t>(GetLastError())));
  CloseHandle(map);
}
static LRESULT CALLBACK LiveDataWindow(HWND window, UINT message, WPARAM wp, LPARAM lp) {
  if (message == RegisterWindowMessageW(kLiveMemoryMessage)) {
    Dispatch(window, wp);
    return 0;
  }
  auto found = windowProcedures.find(window);
  if (found == windowProcedures.end())
    return DefWindowProcW(window, message, wp, lp);
  if (TextCreateHistoryMessage(window, message, wp, lp)) return 0;
  auto result = CallWindowProcW(found->second, window, message, wp, lp);
  if (message == WM_NCDESTROY) {
    if (deadlineTimer)
      KillTimer(window, deadlineTimer);
    RemovePropW(window, kLiveMemoryMessage);
    RemovePropW(window, kLiveTerrainProfile);
    liveCommittedXml.erase(window);
    DropDataShortcutLease(window);
    DropCatalogView(window);
    boundWindow = nullptr;
    previousProcedure = nullptr;
    windowProcedures.erase(window);
  }
  return result;
}
static DWORD StartLiveDispatch(void *argument, bool currentEditor, bool terrainOnly = false) {
  HWND target = static_cast<HWND>(argument);
  DWORD pid = 0;
  GetWindowThreadProcessId(target, &pid);
  wchar_t path[32768]{};
  GetModuleFileNameW(nullptr, path, 32768);
  auto name = wcsrchr(path, L'\\');
  name = name ? name + 1 : path;
  const auto title = Text(target);
  const bool emptyTerrain = currentEditor && title == L"Terrain - StarCraft II Editor";
  if (currentEditor && !TerrainRegionBuild())
    return ERROR_BAD_EXE_FORMAT;
  if (terrainOnly && !emptyTerrain && title.rfind(L"Terrain - [", 0) != 0)
    return ERROR_INVALID_WINDOW_HANDLE;
  if (pid != GetCurrentProcessId() || _wcsicmp(name, L"SC2Editor_x64.exe") ||
      (!emptyTerrain && title.rfind(L"Data - [", 0) != 0 && title.rfind(L"Terrain - [", 0) != 0 &&
       title.rfind(L"Triggers - [", 0) != 0 && title.rfind(L"UI - [", 0) != 0 &&
       title.rfind(L"Import - [", 0) != 0 && title.rfind(L"Text - [", 0) != 0 &&
       title.rfind(L"Cutscenes - [", 0) != 0))
    return ERROR_INVALID_PARAMETER;
  if (windowProcedures.count(target) && currentEditor != (GetPropW(target, kLiveTerrainProfile) != nullptr))
    return ERROR_INVALID_STATE;
  if (!windowProcedures.count(target)) {
    if (currentEditor && !SetPropW(target, kLiveTerrainProfile, reinterpret_cast<HANDLE>(1)))
      return GetLastError();
    boundWindow = target;
    SetLastError(0);
    previousProcedure = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(target, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(LiveDataWindow)));
    if (!previousProcedure) {
      const auto error = GetLastError();
      if (currentEditor)
        RemovePropW(target, kLiveTerrainProfile);
      return error;
    }
    windowProcedures[target] = previousProcedure;
    if (!currentEditor)
      deadlineTimer = SetTimer(target, 0, 1000, EditDeadline);
  }
  SetPropW(target, kLiveMemoryMessage, reinterpret_cast<HANDLE>(1));
  return ERROR_SUCCESS;
}
extern "C" __declspec(dllexport) DWORD WINAPI LiveDataStart(void *argument) {
  return StartLiveDispatch(argument, false);
}
extern "C" __declspec(dllexport) DWORD WINAPI LiveTerrainStart(void *argument) {
  return StartLiveDispatch(argument, true, true);
}
extern "C" __declspec(dllexport) DWORD WINAPI LiveControlsStart(void *argument) {
  return StartLiveDispatch(argument, true);
}

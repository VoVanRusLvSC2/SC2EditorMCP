// Original map-local Font Styles controls in the Text module.
struct FontNumberControl {
  const wchar_t *property;
  int editId;
  int spinId;
};
static constexpr FontNumberControl fontNumbers[] = {
  {L"height", 27, 28}, {L"shadowOffset", 43, 44}, {L"outlineWidth", 45, 46},
};

static HWND TextVisibleControl(HWND root, int id, const wchar_t *type) {
  HWND found = nullptr;
  for (const auto hwnd : Children(root)) {
    if (GetDlgCtrlID(hwnd) != id || !IsWindowVisible(hwnd) || Class(hwnd) != type) continue;
    if (found) return nullptr;
    found = hwnd;
  }
  return found;
}

static bool TextSelectTab(HWND root, const wchar_t *name, bool select) {
  const auto tab = TextVisibleControl(root, 13, L"SysTabControl32");
  if (!tab || !IsWindowVisible(tab) || !IsWindowEnabled(tab)) return false;
  const auto count = SendMessageW(tab, TCM_GETITEMCOUNT, 0, 0);
  if (count < 1 || count > 8) return false;
  int target = -1;
  for (int index = 0; index < count; ++index) {
    wchar_t text[64]{};
    TCITEMW item{};
    item.mask = TCIF_TEXT;
    item.pszText = text;
    item.cchTextMax = std::size(text);
    if (!SendMessageW(tab, TCM_GETITEMW, index, reinterpret_cast<LPARAM>(&item))) return false;
    if (Clean(text) != name) continue;
    if (target >= 0) return false;
    target = index;
  }
  if (target < 0) return false;
  if (SendMessageW(tab, TCM_GETCURSEL, 0, 0) == target) return true;
  if (!select || SendMessageW(tab, TCM_SETCURSEL, target, 0) < 0) return false;
  NMHDR changed{tab, static_cast<UINT_PTR>(GetDlgCtrlID(tab)), TCN_SELCHANGE};
  SendMessageW(GetParent(tab), WM_NOTIFY, changed.idFrom, reinterpret_cast<LPARAM>(&changed));
  return SendMessageW(tab, TCM_GETCURSEL, 0, 0) == target;
}

static bool TextChooseLocalSource(HWND root, HWND box) {
  const auto title = PlacementTitle(Text(root));
  const auto start = title.find(L'['), end = title.rfind(L']');
  if (start == title.npos || end == title.npos || end <= start + 1) return false;
  const auto document = title.substr(start + 1, end - start - 1);
  const auto leaf = document.substr(document.find_last_of(L"/\\") + 1);
  const auto count = SendMessageW(box, CB_GETCOUNT, 0, 0);
  if (count < 1 || count > 128) return false;
  int selected = -1;
  for (int index = 0; index < count; ++index) {
    const auto length = SendMessageW(box, CB_GETLBTEXTLEN, index, 0);
    if (length < 0 || length >= 1024) return false;
    wchar_t label[1024]{};
    if (SendMessageW(box, CB_GETLBTEXT, index, reinterpret_cast<LPARAM>(label)) != length) return false;
    const std::wstring source = label;
    if (source.substr(source.find_last_of(L"/\\") + 1) != leaf) continue;
    if (selected >= 0) return false;
    selected = index;
  }
  if (selected < 0 || SendMessageW(box, CB_SETCURSEL, selected, 0) != selected) return false;
  SendMessageW(GetParent(box), WM_COMMAND, MAKEWPARAM(14, CBN_SELCHANGE), reinterpret_cast<LPARAM>(box));
  return TriggerTextLocalSource(root, box);
}

static bool FontStyleIdentifier(const std::wstring &id) {
  return !id.empty() && id.size() <= 96 && std::all_of(id.begin(), id.end(), [](wchar_t c) {
    return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') ||
        (c >= L'0' && c <= L'9') || c == L'_' || c == L'.' || c == L'-';
  });
}

#include "font_style_colors.inc"
#include "font_style_layout.inc"

static void FontStyleExecute(LiveDataRequest *request, HWND root) {
  const std::wstring id = request->unit, property = request->token;
  const bool write = request->operation == 69;
  const auto state = DocumentRefreshInspect(root);
  if (Text(root).rfind(L"Text - [", 0) != 0 || state.dirty || state.pendingXml || state.pendingInput ||
      GetCapture() || !FontStyleIdentifier(id)) {
    Fail(request, L"LIVE_FONT_STYLE_CLEAN_CONTEXT_REQUIRED"); return;
  }
  if (!TextSelectTab(root, L"Font Styles", !write)) {
    Fail(request, L"LIVE_FONT_STYLE_TAB_UNAVAILABLE"); return;
  }
  const auto source = TextVisibleControl(root, 14, L"ComboBox"), search = TextVisibleControl(root, 16, L"Edit"),
      list = TextVisibleControl(root, 24, L"SysListView32");
  if (!source || !search || !list || !IsWindowVisible(source) || !IsWindowVisible(search) ||
      !IsWindowVisible(list) || !IsWindowEnabled(source) || !IsWindowEnabled(search) || !IsWindowEnabled(list)) {
    Fail(request, L"LIVE_FONT_STYLE_VIEW_UNAVAILABLE"); return;
  }
  if (!TriggerTextLocalSource(root, source)) {
    if (write || !TextChooseLocalSource(root, source)) {
      Fail(request, L"LIVE_FONT_STYLE_SOURCE_UNCONFIRMED"); return;
    }
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  if (Text(search) != id) {
    if (write || !TriggerTextFilter(search, id)) {
      Fail(request, L"LIVE_FONT_STYLE_SEARCH_CHANGED"); return;
    }
    SendMessageW(search, EM_SETMODIFY, FALSE, 0);
    Result(request, L"{\"status\":\"pending\"}"); return;
  }
  const auto label = Cell(list, 0, 0);
  if (SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) != 1 || label.empty() || id.rfind(label, 0) != 0) {
    if (!write) { Result(request, L"{\"status\":\"pending\"}"); return; }
    Fail(request, L"LIVE_FONT_STYLE_ROW_UNCONFIRMED"); return;
  }
  if (TriggerTextSelected(list) != 0) {
    if (write || !TriggerTextSelect(list, 0)) {
      Fail(request, L"LIVE_FONT_STYLE_SELECTION_CHANGED"); return;
    }
    Result(request, L"{\"status\":\"pending\"}"); return;
  }

  std::wstring fingerprint = PlacementTitle(Text(root)) + L":" + id + L":" + label;
  std::wstring fields = L"{";
  HWND edit = nullptr, spinner = nullptr;
  for (const auto &number : fontNumbers) {
    const auto field = TextVisibleControl(root, number.editId, L"Edit");
    const auto spin = TextVisibleControl(root, number.spinId, UPDOWN_CLASSW);
    if (!field || !spin || !IsWindowVisible(field) || !IsWindowVisible(spin)) {
      Fail(request, L"LIVE_FONT_STYLE_CONTROL_UNAVAILABLE"); return;
    }
    const auto value = Text(field);
    const bool enabled = IsWindowEnabled(field) && IsWindowEnabled(spin) &&
        !(GetWindowLongW(field, GWL_STYLE) & ES_READONLY);
    fingerprint += L":" + value + (enabled ? L":1" : L":0");
    if (fields.size() > 1) fields += L",";
    fields += Quote(number.property) + L":{\"value\":" + Quote(value) +
        L",\"enabled\":" + (enabled ? L"true}" : L"false}");
    if (enabled && property == number.property) {
      edit = field;
      spinner = spin;
    }
  }
  std::wstring colors = L"{", beforeColor;
  HWND colorButton = nullptr;
  for (const auto &color : fontColors) {
    const auto button = TextVisibleControl(root, color.id, L"Button");
    const auto value = FontSwatchColor(button);
    const bool enabled = !value.empty() && IsWindowEnabled(button);
    fingerprint += L":" + value + (enabled ? L":1" : L":0");
    if (colors.size() > 1) colors += L",";
    colors += Quote(color.property) + L":{\"value\":" + (value.empty() ? L"null" : Quote(value)) +
        L",\"enabled\":" + (enabled ? L"true}" : L"false}");
    if (enabled && property == color.property) {
      colorButton = button;
      beforeColor = value;
    }
  }
  std::wstring choices = L"{";
  FontChoiceView targetChoice;
  for (const auto &choice : fontChoices) {
    auto view = ReadFontChoice(root, choice);
    const auto value = view.selected < 0 ? L"null" : Quote(view.values[view.selected]);
    std::wstring options;
    for (const auto &label : view.values) {
      if (!options.empty()) options += L",";
      options += Quote(label);
    }
    fingerprint += L":" + value + L":" + options;
    if (choices.size() > 1) choices += L",";
    choices += Quote(choice.property) + L":{\"value\":" + value + L",\"enabled\":" +
        (view.box ? L"true" : L"false") + L",\"options\":[" + options + L"]}";
    if (property == choice.property) targetChoice = std::move(view);
  }
  const auto flagTree = TextVisibleControl(root, 29, L"SysTreeView32");
  const bool flagsEnabled = flagTree && IsWindowEnabled(flagTree) && (GetWindowLongW(flagTree, GWL_STYLE) & TVS_CHECKBOXES);
  const auto flagRows = flagsEnabled ? TriggerGraphRows(flagTree, 64) : std::vector<TriggerGraphRow>{};
  const TriggerGraphRow *targetFlag = nullptr;
  std::wstring flags = L"{";
  for (const auto &control : fontFlags) {
    const auto flag = FindFontFlag(flagRows, control.label);
    const auto value = flag ? (flag->stateImage == 2 ? L"true" : L"false") : L"null";
    fingerprint += std::wstring(L":") + value;
    if (flags.size() > 1) flags += L",";
    flags += Quote(control.property) + L":{\"value\":" + value + L",\"enabled\":" + (flag ? L"true}" : L"false}");
    if (property == control.property) targetFlag = flag;
  }
  const auto hash = PlacementHash(fingerprint);
  if (!write) {
    Result(request, L"{\"status\":\"read\",\"styleHash\":" + Quote(hash) + L",\"fields\":" + fields +
        L"},\"colors\":" + colors + L"},\"choices\":" + choices + L"},\"flags\":" + flags + L"}}");
    return;
  }
  if ((!edit && !colorButton && !targetChoice.box && !targetFlag) || hash != request->expected) {
    Fail(request, L"LIVE_FONT_STYLE_STALE_OR_READ_ONLY"); return;
  }
  if (colorButton) { SetFontColor(request, root, colorButton, beforeColor); return; }
  if (targetChoice.box) { SetFontChoice(request, root, targetChoice); return; }
  if (targetFlag) { SetFontFlag(request, root, flagTree, *targetFlag); return; }
  int low = 0, high = 0;
  SendMessageW(spinner, UDM_GETRANGE32, reinterpret_cast<WPARAM>(&low), reinterpret_cast<LPARAM>(&high));
  wchar_t *end = nullptr;
  const long value = wcstol(request->value, &end, 10);
  if (!request->value[0] || !end || *end || low >= high || value < low || value > high ||
      std::to_wstring(value) != request->value) {
    Fail(request, L"LIVE_FONT_STYLE_VALUE_OUT_OF_RANGE"); return;
  }
  if (Text(edit) == request->value) {
    Result(request, L"{\"status\":\"unchanged\"}"); return;
  }
  if (!SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(request->value))) {
    Fail(request, L"LIVE_FONT_STYLE_WRITE_UNCONFIRMED"); return;
  }
  // WM_SETTEXT on these original single-line controls produces EN_CHANGE.
  // Sending another notification would insert an extra native Undo entry.
  if (Text(edit) != request->value || !DocumentRefreshInspect(root).dirty) {
    Fail(request, L"LIVE_FONT_STYLE_WRITE_UNCONFIRMED"); return;
  }
  SendMessageW(edit, EM_SETMODIFY, FALSE, 0);
  Result(request, L"{\"status\":\"applied\"}");
}

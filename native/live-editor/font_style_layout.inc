struct FontChoiceControl {
  const wchar_t *property;
  int id;
};

static constexpr FontChoiceControl fontChoices[] = {
  {L"font", 26}, {L"horizontalJustify", 30}, {L"verticalJustify", 31},
};

struct FontFlagControl {
  const wchar_t *property, *label;
};

static constexpr FontFlagControl fontFlags[] = {
  {L"bold", L"Bold"}, {L"glow", L"Glow"},
  {L"hintStyleLcd", L"Hint Style LCD"}, {L"hintStyleLcdVertical", L"Hint Style LCD Vertical"},
  {L"hintStyleLight", L"Hint Style Light"}, {L"hintStyleNormal", L"Hint Style Normal"},
  {L"hintingAuto", L"Hinting Auto"}, {L"hintingDefault", L"Hinting Default"}, {L"hintingOff", L"Hinting Off"},
  {L"inlineJustification", L"Inline Justification"}, {L"italic", L"Italic"},
  {L"outline", L"Outline"}, {L"shadow", L"Shadow"}, {L"tightGradient", L"Tight Gradient"},
  {L"uppercase", L"Uppercase"},
};

struct FontChoiceView {
  HWND box = nullptr;
  int selected = -1;
  std::vector<std::wstring> values;
};

static FontChoiceView ReadFontChoice(HWND root, const FontChoiceControl &control) {
  const auto box = TextVisibleControl(root, control.id, L"ComboBox");
  if (!box || !IsWindowEnabled(box)) return {};
  const auto count = SendMessageW(box, CB_GETCOUNT, 0, 0), selected = SendMessageW(box, CB_GETCURSEL, 0, 0);
  if (count < 1 || count > 128 || selected < -1 || selected >= count) return {};
  FontChoiceView view{box, int(selected), {}};
  for (int i = 0; i < count; ++i) {
    const auto length = SendMessageW(box, CB_GETLBTEXTLEN, i, 0);
    if (length <= 0 || length >= 512) return {};
    wchar_t text[512]{};
    if (SendMessageW(box, CB_GETLBTEXT, i, reinterpret_cast<LPARAM>(text)) != length) return {};
    view.values.emplace_back(text);
  }
  return view;
}

static void SetFontChoice(LiveDataRequest *request, HWND root, const FontChoiceView &view) {
  const std::wstring target = request->value;
  const auto found = std::find(view.values.begin(), view.values.end(), target);
  if (found == view.values.end() || std::find(found + 1, view.values.end(), target) != view.values.end()) {
    Fail(request, L"LIVE_FONT_STYLE_OPTION_NOT_AVAILABLE"); return;
  }
  const int index = int(found - view.values.begin());
  if (index == view.selected) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
  if (SendMessageW(view.box, CB_GETCURSEL, 0, 0) != view.selected ||
      SendMessageW(view.box, CB_SETCURSEL, index, 0) != index) {
    Fail(request, L"LIVE_FONT_STYLE_SELECTION_CHANGED"); return;
  }
  SendMessageW(GetParent(view.box), WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(view.box), CBN_SELCHANGE),
      reinterpret_cast<LPARAM>(view.box));
  const auto after = ReadFontChoice(root, {L"", GetDlgCtrlID(view.box)});
  if (after.selected < 0 || after.values[after.selected] != target || !DocumentRefreshInspect(root).dirty) {
    Fail(request, L"LIVE_FONT_STYLE_WRITE_UNCONFIRMED"); return;
  }
  Result(request, L"{\"status\":\"applied\"}");
}

static TriggerGraphRow const *FindFontFlag(const std::vector<TriggerGraphRow> &rows, const wchar_t *label) {
  const TriggerGraphRow *flag = nullptr;
  for (const auto &row : rows) {
    if (row.depth != 0 || row.text != label) continue;
    if (flag || (row.stateImage != 1 && row.stateImage != 2)) return nullptr;
    flag = &row;
  }
  return flag;
}

static void SetFontFlag(LiveDataRequest *request, HWND root, HWND tree, const TriggerGraphRow &flag) {
  const std::wstring target = request->value;
  if (target != L"true" && target != L"false") { Fail(request, L"LIVE_FONT_STYLE_FLAG_INVALID"); return; }
  const auto wanted = target == L"true" ? 2u : 1u;
  if (flag.stateImage == wanted) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
  SetActiveWindow(root);
  SetFocus(tree);
  if (GetActiveWindow() != root || GetFocus() != tree) {
    Fail(request, L"LIVE_FONT_STYLE_FLAGS_FOCUS_UNCONFIRMED"); return;
  }
  if (TreeView_GetSelection(tree) != flag.handle) TreeView_SelectItem(tree, flag.handle);
  if (TreeView_GetSelection(tree) != flag.handle) {
    Fail(request, L"LIVE_FONT_STYLE_SELECTION_CHANGED"); return;
  }
  const auto state = TreeView_GetItemState(tree, flag.handle, TVIS_STATEIMAGEMASK) & TVIS_STATEIMAGEMASK;
  if (state != INDEXTOSTATEIMAGEMASK(flag.stateImage)) {
    Fail(request, L"LIVE_FONT_STYLE_FLAG_STATE_CHANGED"); return;
  }
  // The original Space handler updates both the checkbox and the style model.
  const auto key = MAKELPARAM(1, MapVirtualKeyW(VK_SPACE, MAPVK_VK_TO_VSC));
  SendMessageW(tree, WM_KEYDOWN, VK_SPACE, key);
  SendMessageW(tree, WM_KEYUP, VK_SPACE, key | 0xC0000000);
  const auto rows = TriggerGraphRows(tree, 64);
  const auto after = FindFontFlag(rows, flag.text.c_str());
  if (!after || after->stateImage != wanted || !DocumentRefreshInspect(root).dirty) {
    Fail(request, L"LIVE_FONT_STYLE_WRITE_UNCONFIRMED"); return;
  }
  Result(request, L"{\"status\":\"applied\"}");
}

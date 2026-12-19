static void CutsceneObjectCommand(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  const std::wstring name = request->unit;
  const bool rotate = !wcscmp(request->field, L"cutscene_node_rotate");
  const bool heightOffset = !wcscmp(request->field, L"cutscene_node_height_offset");
  const bool actorFlag = !wcscmp(request->field, L"cutscene_actor_flag");
  const auto property = rotate ? L"Object - Rotati" : heightOffset ? L"Object - Hei" : nullptr;
  const auto propertyChanged = rotate ? L"LIVE_CUTSCENE_MODEL_FACING_CHANGED" : L"LIVE_CUTSCENE_HEIGHT_OFFSET_CHANGED";
  const bool move = !wcscmp(request->field, L"cutscene_node_move");
  const auto changed = actorFlag ? L"LIVE_CUTSCENE_ACTOR_FLAG_CONTEXT_CHANGED" : move ? L"LIVE_CUTSCENE_NODE_MOVE_CONTEXT_CHANGED" :
      heightOffset ? L"LIVE_CUTSCENE_HEIGHT_OFFSET_CONTEXT_CHANGED" : L"LIVE_CUTSCENE_NODE_REMOVE_CONTEXT_CHANGED";
  const auto files = Control(root, 33, L"SysTreeView32");
  const auto timeline = Control(root, 44, L"SysTreeView32");
  if (name.empty() || scene != request->value || !timeline || !IsWindowVisible(timeline) ||
      SelectedCutsceneDocumentFile(files) != scene || CutscenePendingInput(root)) {
    Fail(request, changed); return;
  }
  const auto expected = ModuleTree(timeline, false, 0, true, 12000).hash;
  if (expected.empty() || expected != request->expected || TreeView_GetCount(timeline) > 128) {
    Fail(request, L"LIVE_CUTSCENE_TIMELINE_CHANGED"); return;
  }
  const auto rows = TriggerGraphRows(timeline);
  if (rows.empty() || rows.front().text != scene || TreeView_GetNextSibling(timeline, rows.front().handle)) {
    Fail(request, changed); return;
  }
  HTREEITEM target = nullptr;
  for (const auto &row : rows) {
    if (row.depth != 1 || row.text != name) continue;
    if (target) { Fail(request, L"LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS"); return; }
    target = row.handle;
  }
  if (!target) { Fail(request, L"LIVE_CUTSCENE_NODE_NAME_MISSING"); return; }
  SetActiveWindow(root);
  SetFocus(timeline);
  if (!TreeView_SelectItem(timeline, target) || GetActiveWindow() != root || GetFocus() != timeline ||
      TreeView_GetSelection(timeline) != target || !TriggerGraphSingleSelection(timeline)) {
    Fail(request, move ? L"LIVE_CUTSCENE_NODE_MOVE_SELECTION_CHANGED" : L"LIVE_CUTSCENE_NODE_REMOVE_SELECTION_CHANGED"); return;
  }
  if (actorFlag) {
    if (ModuleTree(timeline, false, 0, true, 12000).hash != expected ||
        SelectedCutsceneDocumentFile(files) != scene || CutscenePendingInput(root)) {
      Fail(request, changed); return;
    }
    CutsceneActorFlag(request, root, timeline, target); return;
  }
  const wchar_t *menuLabel = L"Remove Object";
  std::wstring before;
  if (move) {
    const std::wstring direction = request->token;
    if (direction == L"up" && TreeView_GetPrevSibling(timeline, target)) menuLabel = L"Move Up";
    else if (direction == L"down" && TreeView_GetNextSibling(timeline, target)) menuLabel = L"Move Down";
    else { Fail(request, L"LIVE_CUTSCENE_NEIGHBOR_CHANGED"); return; }
  } else if (property) {
    const std::wstring action = request->token;
    before = CutsceneDisplayedModelNumber(root, property);
    if (before.empty() || (rotate && std::abs(wcstod(before.c_str(), nullptr)) > 3600)) {
      Fail(request, rotate ? L"LIVE_CUTSCENE_MODEL_FACING_UNAVAILABLE" : L"LIVE_CUTSCENE_HEIGHT_OFFSET_UNAVAILABLE"); return;
    }
    if (action == L"inspect") {
      Result(request, std::wstring(rotate ? L"{\"facingText\":" : L"{\"heightOffsetText\":") + Quote(before) + L"}"); return;
    }
    if (rotate && action == L"left:" + before) menuLabel = L"Rotate Model Left 45\u00b0";
    else if (rotate && action == L"right:" + before) menuLabel = L"Rotate Model Right 45\u00b0";
    else if (heightOffset && action == L"raise:" + before) menuLabel = L"Raise";
    else if (heightOffset && action == L"lower:" + before) menuLabel = L"Lower";
    else { Fail(request, propertyChanged); return; }
  }
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto object = CutsceneDirectMenuItem(menu, L"Object");
  const auto submenu = object.menu ? GetSubMenu(object.menu, object.position) : nullptr;
  if (submenu) SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(submenu), MAKELPARAM(object.position, FALSE));
  const auto command = CutsceneDirectMenuItem(submenu, menuLabel);
  if (!command.id || command.id >= 65535 || GetSubMenu(command.menu, command.position)) {
    Fail(request, move ? L"LIVE_CUTSCENE_NODE_MOVE_UNAVAILABLE" :
      rotate ? L"LIVE_CUTSCENE_NODE_ROTATE_UNAVAILABLE" :
      heightOffset ? L"LIVE_CUTSCENE_HEIGHT_OFFSET_UNAVAILABLE" : L"LIVE_CUTSCENE_NODE_REMOVE_UNAVAILABLE"); return;
  }
  if (TreeView_GetSelection(timeline) != target || !TriggerGraphSingleSelection(timeline) ||
      SelectedCutsceneDocumentFile(files) != scene || CutscenePendingInput(root) ||
      ModuleTree(timeline, false, 0, true, 12000).hash != expected) {
    Fail(request, changed); return;
  }
  if (property && CutsceneDisplayedModelNumber(root, property) != before) {
    Fail(request, propertyChanged); return;
  }
  SendMessageW(root, WM_COMMAND, command.id, 0);
  Result(request, L"{\"submitted\":true}");
}

static void CutsceneRenameNode(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  const std::wstring from = request->unit, to = request->value;
  const auto timeline = Control(root, 44, L"SysTreeView32");
  if (from.empty() || to.empty() || to.size() > 80 || from == to ||
      std::any_of(to.begin(), to.end(), [](wchar_t c) { return c < 32; }) ||
      !timeline || !IsWindowVisible(timeline) || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_RENAME_INPUT_OR_VIEW_CHANGED"); return;
  }
  if (SelectedCutsceneDocumentFile(Control(root, 33, L"SysTreeView32")) != scene) {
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
  if (!RenameCutsceneTreeItem(timeline, target, from, to)) {
    Fail(request, L"LIVE_CUTSCENE_RENAME_INLINE_UNCONFIRMED"); return;
  }
  Result(request, L"{\"submitted\":true}");
}

static HWND CutsceneCurveWindow(bool &ambiguous) {
  HWND result = nullptr;
  ambiguous = false;
  for (const auto window : Roots()) {
    if (!IsWindowVisible(window) || Text(window) != L"Curve Editor - StarCraft II Editor") continue;
    if (result || GetWindowThreadProcessId(window, nullptr) != GetCurrentThreadId() ||
        Class(window) != L"#32770" || !IsWindowEnabled(window) ||
        !Control(window, 14, L"StaticImageClass") || !Control(window, 16, L"StaticImageClass") ||
        !Control(window, 10, L"ToolbarWindow32")) {
      ambiguous = true;
      return nullptr;
    }
    result = window;
  }
  return result;
}

static void CutsceneOpenCurve(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  const auto files = Control(root, 33, L"SysTreeView32"), timeline = Control(root, 44, L"SysTreeView32");
  const auto properties = TextVisibleControl(root, 41, L"SysListView32");
  if (scene != request->value || SelectedCutsceneDocumentFile(files) != scene ||
      !timeline || !IsWindowVisible(timeline) || !properties || !IsWindowEnabled(properties) || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_CURVE_CONTEXT_CHANGED"); return;
  }
  const auto fingerprint = ModuleTree(timeline, false, 0, true, 12000).hash;
  if (fingerprint.empty() || fingerprint != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_TIMELINE_CHANGED"); return;
  }
  const auto rows = TriggerGraphRows(timeline);
  if (rows.empty() || rows.front().text != scene || TreeView_GetNextSibling(timeline, rows.front().handle)) {
    Fail(request, L"LIVE_CUTSCENE_CURVE_CONTEXT_CHANGED"); return;
  }
  HTREEITEM actor = nullptr, track = nullptr;
  for (const auto &row : rows) {
    if (row.depth == 1 && row.text == request->unit) {
      if (actor) { Fail(request, L"LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS"); return; }
      actor = row.handle;
    }
    if (actor && row.depth == 2 && row.parent >= 0 && rows[row.parent].handle == actor && row.text == request->token) {
      if (track) { Fail(request, L"LIVE_CUTSCENE_CURVE_TRACK_AMBIGUOUS"); return; }
      track = row.handle;
    }
  }
  if (!track) { Fail(request, L"LIVE_CUTSCENE_CURVE_TRACK_MISSING"); return; }
  bool ambiguous = false;
  const auto existing = CutsceneCurveWindow(ambiguous);
  if (ambiguous || (existing && TreeView_GetSelection(timeline) != track)) {
    Fail(request, L"LIVE_CUTSCENE_CURVE_WINDOW_IN_USE"); return;
  }
  SetActiveWindow(root);
  SetFocus(timeline);
  if (!TreeView_SelectItem(timeline, track) || TreeView_GetSelection(timeline) != track ||
      !TriggerGraphSingleSelection(timeline) || GetActiveWindow() != root || GetFocus() != timeline ||
      ModuleTree(timeline, false, 0, true, 12000).hash != fingerprint || SelectedCutsceneDocumentFile(files) != scene) {
    Fail(request, L"LIVE_CUTSCENE_CURVE_SELECTION_CHANGED"); return;
  }
  const auto total = ListView_GetItemCount(properties);
  int propertyRows = 0;
  for (int row = 0; row < total && row < 128; ++row)
    if (Cell(properties, row, 0).rfind(L"Property -", 0) == 0 && !Cell(properties, row, 1).empty()) ++propertyRows;
  if (total > 128 || propertyRows != 1 || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_CURVE_PROPERTY_TRACK_REQUIRED"); return;
  }
  HWND curve = existing;
  if (!curve) {
    const auto toolbar = Control(root, 10, L"ToolbarWindow32");
    TBBUTTON button{};
    RECT rect{}, bounds{};
    // The pinned build's Curve Editor button uses its unmodified toolbar command and image.
    constexpr int command = 30, image = 61;
    const auto index = toolbar ? SendMessageW(toolbar, TB_COMMANDTOINDEX, command, 0) : -1;
    if (!toolbar || !IsWindowVisible(toolbar) || !IsWindowEnabled(toolbar) || index < 0 ||
        !SendMessageW(toolbar, TB_GETBUTTON, index, reinterpret_cast<LPARAM>(&button)) ||
        button.idCommand != command || button.iBitmap != image || (button.fsStyle & BTNS_SEP) ||
        !(button.fsState & TBSTATE_ENABLED) || (button.fsState & TBSTATE_HIDDEN) ||
        !SendMessageW(toolbar, TB_GETITEMRECT, index, reinterpret_cast<LPARAM>(&rect)) ||
        !GetClientRect(toolbar, &bounds) || !IntersectRect(&rect, &rect, &bounds)) {
      Fail(request, L"LIVE_CUTSCENE_CURVE_COMMAND_UNAVAILABLE"); return;
    }
    const auto point = MAKELPARAM((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
    SendMessageW(toolbar, WM_LBUTTONDOWN, MK_LBUTTON, point);
    SendMessageW(toolbar, WM_LBUTTONUP, 0, point);
    curve = CutsceneCurveWindow(ambiguous);
  }
  if (!curve || ambiguous || TreeView_GetSelection(timeline) != track ||
      SelectedCutsceneDocumentFile(files) != scene) {
    Result(request, L"{\"status\":\"unknown\"}"); return;
  }
  SetActiveWindow(curve);
  Result(request, std::wstring(L"{\"status\":\"") + (existing ? L"already_open" : L"opened") +
      L"\",\"curveWindowId\":" + Quote(std::to_wstring(reinterpret_cast<uintptr_t>(curve))) + L"}");
}

static void CutsceneAddActorLayer(LiveDataRequest *request, HWND root, const std::wstring &scene, bool propertyLayer) {
  const std::wstring actor = request->unit, label = request->token;
  const auto delimiter = label.find(L" - ");
  const auto contextChanged = propertyLayer ? L"LIVE_CUTSCENE_PROPERTY_LAYER_CONTEXT_CHANGED" :
                                               L"LIVE_CUTSCENE_ANIMATION_LAYER_CONTEXT_CHANGED";
  const auto files = Control(root, 33, L"SysTreeView32"), timeline = Control(root, 44, L"SysTreeView32");
  GUITHREADINFO input{sizeof(input)};
  if (actor.empty() || label.empty() || label.size() > 80 || iswspace(label.front()) || iswspace(label.back()) ||
      std::any_of(label.begin(), label.end(), [](wchar_t ch) { return ch < 32; }) ||
      (propertyLayer && (delimiter == label.npos || delimiter == 0 || delimiter + 3 >= label.size())) ||
      scene != request->value || SelectedCutsceneDocumentFile(files) != scene ||
      !timeline || !IsWindowVisible(timeline) || TreeView_GetCount(timeline) >= 128 ||
      !GetGUIThreadInfo(GetCurrentThreadId(), &input) || input.hwndMenuOwner || CutscenePendingInput(root)) {
    Fail(request, contextChanged); return;
  }
  const auto fingerprint = ModuleTree(timeline, false, 0, true, 12000).hash;
  if (fingerprint.empty() || fingerprint != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_TIMELINE_CHANGED"); return;
  }
  const auto rows = TriggerGraphRows(timeline);
  if (rows.empty() || rows.front().text != scene || TreeView_GetNextSibling(timeline, rows.front().handle)) {
    Fail(request, contextChanged); return;
  }
  HTREEITEM target = nullptr;
  for (const auto &row : rows) {
    if (row.depth != 1 || row.text != actor) continue;
    if (target) { Fail(request, L"LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS"); return; }
    target = row.handle;
  }
  if (!target) { Fail(request, L"LIVE_CUTSCENE_NODE_NAME_MISSING"); return; }
  const std::wstring defaultName = propertyLayer ? L"Property - " + label.substr(delimiter + 3) : L"Animation Layer";
  const auto &name = propertyLayer ? defaultName : label;
  for (const auto &row : rows)
    if (row.depth == 2 && row.parent >= 0 && rows[row.parent].handle == target &&
        !_wcsicmp(row.text.c_str(), name.c_str())) {
      Fail(request, propertyLayer ? L"LIVE_CUTSCENE_PROPERTY_LAYER_NAME_EXISTS" : L"LIVE_CUTSCENE_ANIMATION_LAYER_NAME_EXISTS"); return;
    }

  SetActiveWindow(root);
  SetFocus(timeline);
  if (!TreeView_SelectItem(timeline, target) || GetActiveWindow() != root || GetFocus() != timeline ||
      TreeView_GetSelection(timeline) != target || !TriggerGraphSingleSelection(timeline) ||
      ModuleTree(timeline, false, 0, true, 12000).hash != fingerprint) {
    Fail(request, contextChanged); return;
  }
  CutsceneActivation operation{root, timeline, target, 0, GetTickCount64() + 1800, false, {},
                               propertyLayer ? L"Add Property Layer" : L"Add Animation Layer"};
  if (propertyLayer) {
    operation.actorOnly = true;
    operation.submenuCommand = label;
  }
  if (!InvokeCutsceneTreePopup(operation)) {
    Fail(request, propertyLayer ? L"LIVE_CUTSCENE_PROPERTY_LAYER_UNAVAILABLE" : L"LIVE_CUTSCENE_ANIMATION_LAYER_UNAVAILABLE"); return;
  }
  const auto after = TriggerGraphRows(timeline);
  const auto selected = TreeView_GetSelection(timeline);
  const auto created = std::find_if(after.begin(), after.end(), [&](const auto &row) {
    return (propertyLayer || row.handle == selected) && row.depth == 2 && row.parent >= 0 &&
           after[row.parent].depth == 1 && after[row.parent].text == actor && row.text == defaultName;
  });
  if (after.size() != rows.size() + 1 || created == after.end()) {
    Result(request, L"{\"status\":\"unknown\"}"); return;
  }
  size_t index = 0;
  for (auto row = after.begin(); row != after.end(); ++row) {
    if (row == created) continue;
    if (row->depth != rows[index].depth || row->text != rows[index].text) {
      Result(request, L"{\"status\":\"unknown\"}"); return;
    }
    ++index;
  }
  if (name != created->text && !RenameCutsceneTreeItem(timeline, created->handle, created->text, name)) {
    Result(request, L"{\"status\":\"layer_created\"}"); return;
  }
  Result(request, L"{\"status\":\"submitted\"}");
}

// The stock Play/Pause command is a toggle. Read its original button glyph
// before invoking it so a repeated Play or Pause cannot invert the state.
static std::optional<bool> CutscenePlaybackRunning(HWND root) {
  const auto button = TextVisibleControl(root, 47, L"Button");
  if (!button || !IsWindowEnabled(button) || !(GetWindowLongW(button, GWL_STYLE) & BS_BITMAP))
    return std::nullopt;
  const auto glyph = reinterpret_cast<HBITMAP>(SendMessageW(button, BM_GETIMAGE, IMAGE_BITMAP, 0));
  BITMAP bitmap{};
  if (!glyph || GetObjectW(glyph, sizeof(bitmap), &bitmap) != sizeof(bitmap) ||
      bitmap.bmWidth < 8 || bitmap.bmWidth > 128 || bitmap.bmHeight < 8 || bitmap.bmHeight > 128)
    return std::nullopt;

  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(info.bmiHeader);
  info.bmiHeader.biWidth = bitmap.bmWidth;
  info.bmiHeader.biHeight = -bitmap.bmHeight;
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  std::vector<RGBQUAD> pixels(size_t(bitmap.bmWidth) * bitmap.bmHeight);
  const auto dc = GetDC(button);
  if (!dc) return std::nullopt;
  const int lines = GetDIBits(dc, glyph, 0, bitmap.bmHeight, pixels.data(), &info, DIB_RGB_COLORS);
  ReleaseDC(button, dc);
  if (lines != bitmap.bmHeight) return std::nullopt;

  std::vector<int> columns(bitmap.bmWidth);
  for (size_t i = 0; i < pixels.size(); ++i) {
    const auto &p = pixels[i];
    if (p.rgbGreen > 45 && 10 * p.rgbGreen > 13 * (std::max)(p.rgbRed, p.rgbBlue))
      ++columns[i % columns.size()];
  }
  std::vector<std::vector<int>> bands;
  bool green = false;
  for (const int height : columns) {
    if (height < 2) { green = false; continue; }
    if (!green) bands.emplace_back();
    bands.back().push_back(height);
    green = true;
  }
  if (bands.size() == 1 && bands[0].size() >= 4 &&
      bands[0].front() >= 6 && 2 * bands[0].back() < bands[0].front()) return false;
  if (bands.size() == 2 && bands[0].size() >= 2 && bands[1].size() >= 2) {
    const auto left = std::minmax_element(bands[0].begin(), bands[0].end());
    const auto right = std::minmax_element(bands[1].begin(), bands[1].end());
    if (*left.first >= 6 && *right.first >= 6 &&
        4 * *left.first >= 3 * *left.second && 4 * *right.first >= 3 * *right.second &&
        std::abs(*left.second - *right.second) <= 2) return true;
  }
  return std::nullopt;
}

#include "cutscene_seek.inc"

static std::optional<long> CutscenePlaybackSpeed(HWND root) {
  std::optional<long> found;
  for (const auto control : Children(root)) {
    if (!IsWindowVisible(control) || Class(control) != L"Static") continue;
    const auto text = Text(control);
    if (text.rfind(L"Speed: ", 0) != 0) continue;
    if (found) return std::nullopt;
    const auto value = text.substr(7);
    const auto decimal = value.find(L'.');
    if (decimal == 0 || decimal > 3 || decimal + 3 != value.size() ||
        !std::all_of(value.begin(), value.begin() + decimal, [](wchar_t ch) { return ch >= L'0' && ch <= L'9'; }) ||
        value[decimal + 1] < L'0' || value[decimal + 1] > L'9' ||
        value[decimal + 2] < L'0' || value[decimal + 2] > L'9') return std::nullopt;
    found = std::stol(value.substr(0, decimal)) * 100 + (value[decimal + 1] - L'0') * 10 +
        value[decimal + 2] - L'0';
  }
  return found;
}

static void CutsceneSpeedCommand(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  if (scene != request->unit || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_SPEED_CONTEXT_CHANGED"); return;
  }
  const auto speed = CutscenePlaybackSpeed(root);
  if (!speed) { Fail(request, L"LIVE_CUTSCENE_SPEED_UNAVAILABLE"); return; }
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto animation = CutsceneDirectMenuItem(menu, L"Animation");
  const auto actions = animation.menu ? GetSubMenu(animation.menu, animation.position) : nullptr;
  if (actions) SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(actions), MAKELPARAM(animation.position, FALSE));
  const auto game = CutsceneDirectMenuItem(actions, L"Game Speed");
  const auto presets = game.menu ? GetSubMenu(game.menu, game.position) : nullptr;
  if (presets) SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(presets), MAKELPARAM(game.position, FALSE));
  const std::wstring action = request->value;
  const auto step = action == L"speed:increase" ? L"Increase Speed" :
                    action == L"speed:decrease" ? L"Decrease Speed" : nullptr;
  MenuCommand command = step ? CutsceneDirectMenuItem(actions, step) : MenuCommand{};
  const wchar_t *currentPreset = nullptr;
  for (const auto &[id, label] : {
         std::pair{L"slower", L"Slower"}, std::pair{L"slow", L"Slow"}, std::pair{L"normal", L"Normal"},
         std::pair{L"fast", L"Fast"}, std::pair{L"faster", L"Faster"}}) {
    const auto entry = CutsceneDirectMenuItem(presets, label);
    if (!entry.id || entry.id >= 65535 || GetSubMenu(presets, entry.position)) {
      Fail(request, L"LIVE_CUTSCENE_SPEED_UNAVAILABLE"); return;
    }
    if (GetMenuState(presets, entry.position, MF_BYPOSITION) & MF_CHECKED) {
      if (currentPreset) { Fail(request, L"LIVE_CUTSCENE_SPEED_UNAVAILABLE"); return; }
      currentPreset = id;
    }
    if (action == std::wstring(L"speed:") + id) command = entry;
  }
  std::wstring currentScene, camera;
  long time = 0;
  if (!currentPreset || !CutscenePreviewStatus(root, currentScene, camera, time) || currentScene != scene ||
      CutscenePendingInput(root) || CutscenePlaybackSpeed(root) != speed) {
    Fail(request, L"LIVE_CUTSCENE_SPEED_CONTEXT_CHANGED"); return;
  }
  if (action == L"speed:read") {
    Result(request, L"{\"speedHundredths\":" + std::to_wstring(*speed) +
        L",\"speedPreset\":" + Quote(currentPreset) + L"}"); return;
  }
  if (std::to_wstring(*speed) != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_SPEED_CHANGED"); return;
  }
  if (!command.id || command.id >= 65535 || GetSubMenu(command.menu, command.position)) {
    Fail(request, L"LIVE_CUTSCENE_SPEED_UNAVAILABLE"); return;
  }
  SendMessageW(root, WM_COMMAND, command.id, 0);
  Result(request, L"{\"submitted\":true}");
}

static void CutscenePreviewExecute(LiveDataRequest *request, HWND root) {
  const bool previewCommand = !wcscmp(request->field, L"cutscene_preview_command");
  const bool previewRead = !wcscmp(request->field, L"cutscene_preview_read");
  if (previewCommand && !wcscmp(request->value, L"seek_status")) {
    if (cutsceneSeek.root != root || cutsceneSeek.id.empty() || cutsceneSeek.id != request->token) {
      Fail(request, L"LIVE_CUTSCENE_SEEK_NOT_FOUND"); return;
    }
    CutsceneSeekReceipt(request, cutsceneSeek); return;
  }
  if (cutsceneSeek.timer && cutsceneSeek.root == root && !previewRead) {
    Fail(request, L"LIVE_CUTSCENE_SEEK_IN_PROGRESS"); return;
  }
  std::wstring scene, camera;
  long milliseconds = 0;
  if (!CutscenePreviewStatus(root, scene, camera, milliseconds)) {
    Fail(request, L"LIVE_CUTSCENE_PREVIEW_VIEW_UNCONFIRMED"); return;
  }
  if (!wcscmp(request->field, L"cutscene_scene_activate") || !wcscmp(request->field, L"cutscene_scene_create")) {
    CutsceneDocumentFileCommand(request, root, !wcscmp(request->field, L"cutscene_scene_create")); return;
  }
  if (!wcscmp(request->field, L"cutscene_model_filter") || !wcscmp(request->field, L"cutscene_model_candidates") ||
      !wcscmp(request->field, L"cutscene_model_add") || !wcscmp(request->field, L"cutscene_sound_filter") ||
      !wcscmp(request->field, L"cutscene_sound_candidates") || !wcscmp(request->field, L"cutscene_sound_add")) {
    CutsceneAssetCommand(request, root, scene); return;
  }
  if (!wcscmp(request->field, L"cutscene_node_add")) {
    CutsceneAddNode(request, root, scene); return;
  }
  if (!wcscmp(request->field, L"cutscene_node_remove") || !wcscmp(request->field, L"cutscene_node_rotate") ||
      !wcscmp(request->field, L"cutscene_node_move") || !wcscmp(request->field, L"cutscene_node_height_offset") ||
      !wcscmp(request->field, L"cutscene_actor_flag")) {
    CutsceneObjectCommand(request, root, scene); return;
  }
  if (!wcscmp(request->field, L"cutscene_node_rename")) {
    CutsceneRenameNode(request, root, scene); return;
  }
  if (!wcscmp(request->field, L"cutscene_curve_open")) {
    CutsceneOpenCurve(request, root, scene); return;
  }
  if (!wcscmp(request->field, L"cutscene_animation_layer_add")) {
    CutsceneAddActorLayer(request, root, scene, false); return;
  }
  if (!wcscmp(request->field, L"cutscene_property_layer_add")) {
    CutsceneAddActorLayer(request, root, scene, true); return;
  }
  if (previewRead) {
    const auto playing = CutscenePlaybackRunning(root);
    const auto speed = CutscenePlaybackSpeed(root);
    const std::wstring clock = L"{\"scene\":" + Quote(scene) + L",\"playing\":" +
        (playing ? (*playing ? L"true" : L"false") : L"null") + L",\"camera\":" + Quote(camera) +
        L",\"timeMs\":" + std::to_wstring(milliseconds);
    const auto readTree = [root](int id) {
      const auto tree = Control(root, id, L"SysTreeView32");
      if (!tree || !IsWindowVisible(tree)) return std::wstring(L"null");
      auto view = ModuleTree(tree, false, 0, true, 12000);
      return view.json.empty() ? std::wstring(L"null") : std::move(view.json);
    };
    const auto documentFile = SelectedCutsceneDocumentFile(Control(root, 33, L"SysTreeView32"));
    Result(request, clock + L",\"playbackSpeed\":" + (speed ? std::to_wstring(*speed / 100.0) : L"null") +
        L",\"selectedDocumentScene\":" +
        (documentFile.empty() ? L"null" : Quote(documentFile)) + L",\"sceneTree\":" + readTree(33) +
        L",\"timeline\":" + readTree(44) + L"}");
    return;
  }
  const std::wstring action = request->value;
  if (previewCommand && action.rfind(L"speed:", 0) == 0) {
    CutsceneSpeedCommand(request, root, scene); return;
  }
  if (previewCommand && action.rfind(L"seek:", 0) == 0) {
    CutsceneStartSeek(request, root, scene, milliseconds); return;
  }
  if (action == L"play" || action == L"pause") {
    if (scene != request->unit || CutscenePendingInput(root)) {
      Fail(request, L"LIVE_CUTSCENE_PREVIEW_CHANGED"); return;
    }
    const auto playing = CutscenePlaybackRunning(root);
    if (!playing) { Fail(request, L"LIVE_CUTSCENE_PLAYBACK_STATE_UNAVAILABLE"); return; }
    if (*playing == (action == L"play")) {
      Result(request, L"{\"submitted\":true,\"changed\":false}"); return;
    }
    const auto menu = GetMenu(root);
    SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
    const auto animation = CutsceneDirectMenuItem(menu, L"Animation");
    const auto submenu = animation.menu ? GetSubMenu(animation.menu, animation.position) : nullptr;
    if (submenu) SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(submenu), MAKELPARAM(animation.position, FALSE));
    const auto toggle = CutsceneDirectMenuItem(submenu, L"Play/Pause Scene");
    if (!toggle.id || toggle.id >= 65535 || GetSubMenu(toggle.menu, toggle.position)) {
      Fail(request, L"LIVE_CUTSCENE_PREVIEW_COMMAND_UNAVAILABLE"); return;
    }
    std::wstring currentScene, currentCamera;
    long currentTime = 0;
    if (!CutscenePreviewStatus(root, currentScene, currentCamera, currentTime) || currentScene != scene ||
        CutscenePendingInput(root) || CutscenePlaybackRunning(root) != playing) {
      Fail(request, L"LIVE_CUTSCENE_PREVIEW_CHANGED"); return;
    }
    SendMessageW(root, WM_COMMAND, toggle.id, 0);
    Result(request, L"{\"submitted\":true,\"changed\":true}"); return;
  }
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

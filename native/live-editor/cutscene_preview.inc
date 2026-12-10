// Original Cutscenes preview controls for a scene bound to an open map.
static bool CutscenePreviewField(const std::wstring &field) {
  const wchar_t *fields[] = {
    L"cutscene_preview_read", L"cutscene_preview_command", L"cutscene_node_rename",
    L"cutscene_node_add", L"cutscene_node_remove", L"cutscene_node_rotate", L"cutscene_node_height_offset",
    L"cutscene_node_move", L"cutscene_model_filter", L"cutscene_model_candidates", L"cutscene_model_add",
    L"cutscene_sound_filter", L"cutscene_sound_candidates", L"cutscene_sound_add", L"cutscene_scene_activate",
    L"cutscene_scene_create", L"cutscene_animation_layer_add", L"cutscene_property_layer_add", L"cutscene_actor_flag",
    L"cutscene_curve_open"
  };
  return std::find(std::begin(fields), std::end(fields), field) != std::end(fields);
}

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

static bool CutscenePendingInput(HWND root) {
  if (GetCapture()) return true;
  for (int id : {25, 33, 44}) {
    const auto tree = Control(root, id, L"SysTreeView32");
    if (tree && IsWindowVisible(tree) && SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0))
      return true;
  }
  const auto state = DocumentRefreshInspect(root);
  if (state.pendingInput || state.pendingXml) return true;
  const auto active = GetActiveWindow();
  if (!active || active == root) return false;
  const auto activeState = DocumentRefreshInspect(active);
  return activeState.pendingInput || activeState.pendingXml;
}

struct CutsceneFileSelection {
  HTREEITEM item = nullptr;
  std::wstring name;
};

static CutsceneFileSelection CutsceneSelectedFile(HWND files, bool allowDescendant = false) {
  if (!files || !IsWindowVisible(files)) return {};
  const auto rows = TriggerGraphRows(files);
  const auto selected = TreeView_GetSelection(files);
  const auto item = std::find_if(rows.begin(), rows.end(), [selected](const auto &row) { return row.handle == selected; });
  if (item == rows.end()) return {};
  const auto *scene = &*item;
  while (allowDescendant && scene->depth > 1 && scene->parent >= 0)
    scene = &rows[scene->parent];
  if (scene->depth != 1 || scene->parent < 0 || rows[scene->parent].text != L"Document Files") return {};
  return {scene->handle, scene->text};
}

static std::wstring SelectedCutsceneDocumentFile(HWND files) {
  return CutsceneSelectedFile(files).name;
}

enum class CutscenePopupAction { Invoke, ReadCheck, SetCheck };

struct CutsceneActivation {
  HWND root, files;
  HTREEITEM item;
  UINT_PTR timer;
  ULONGLONG deadline;
  bool create;
  std::vector<HWND> previousWindows;
  const wchar_t *command;
  bool submitted = false;
  bool confirmed = false;
  CutscenePopupAction action = CutscenePopupAction::Invoke;
  bool desired = false;
  bool actorOnly = false;
  bool lockFromMenu = false;
  std::optional<bool> expected;
  std::optional<bool> checked;
  std::wstring submenuCommand;
  HMENU submenu = nullptr;
};
static thread_local CutsceneActivation *cutsceneActivation = nullptr;

static void CALLBACK CompleteCutsceneActivation(HWND, UINT, UINT_PTR timer, DWORD) {
  auto activation = cutsceneActivation;
  if (!activation || timer != activation->timer) return;
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  if (!GetGUIThreadInfo(GetCurrentThreadId(), &input)) return;
  if (activation->submitted) {
    if (!activation->create || activation->confirmed || IsWindowEnabled(activation->root) ||
        GetTickCount64() >= activation->deadline || input.hwndMenuOwner) return;
    const auto dialog = input.hwndActive;
    if (!dialog || Class(dialog) != L"#32770" || Text(dialog) != L"Warning" || !IsWindowEnabled(dialog) ||
        !IsWindowVisible(dialog) || std::find(activation->previousWindows.begin(), activation->previousWindows.end(), dialog) != activation->previousWindows.end()) return;
    const auto yes = Control(dialog, IDYES, L"Button"), no = Control(dialog, IDNO, L"Button"),
               cancel = Control(dialog, IDCANCEL, L"Button");
    if (!yes || !no || !cancel || !IsWindowEnabled(yes) || Text(yes) != L"&Yes" || Text(no) != L"&No" || Text(cancel) != L"Cancel") return;
    int messages = 0;
    for (auto child : Children(dialog))
      if (Class(child) == L"Static" && Text(child) == L"Do you want to add the new cutscene to your document?") ++messages;
    if (messages == 1) activation->confirmed = PostMessageW(yes, BM_CLICK, 0, 0) != FALSE;
    return;
  }
  if (!input.hwndMenuOwner ||
      input.hwndActive != activation->root || GetAncestor(input.hwndMenuOwner, GA_ROOT) != activation->root)
    return;
  if (GetTickCount64() >= activation->deadline ||
      reinterpret_cast<HTREEITEM>(SendMessageW(activation->files, TVM_GETNEXTITEM, TVGN_CARET, 0)) != activation->item) {
    EndMenu();
    return;
  }
  HWND popup = nullptr;
  HMENU menu = nullptr;
  for (auto window : Roots()) {
    if (!IsWindowVisible(window) || Class(window) != L"#32768") continue;
    MENUBARINFO info{sizeof(MENUBARINFO)};
    if (!GetMenuBarInfo(window, OBJID_CLIENT, 0, &info) || !info.hMenu) continue;
    if (activation->submenu && info.hMenu != activation->submenu) continue;
    if (popup) { EndMenu(); return; }
    popup = window;
    menu = info.hMenu;
  }
  if (!popup) return;
  const bool openSubmenu = !activation->submenuCommand.empty() && !activation->submenu;
  const std::wstring command = activation->submenu ? activation->submenuCommand : activation->command;
  int wanted = -1;
  const int count = GetMenuItemCount(menu);
  if (count < 1 || count > 40) { EndMenu(); return; }
  bool actorMenu = false;
  bool expandMenu = false;
  UINT flags = UINT(-1);
  for (int i = 0; i < count; ++i) {
    wchar_t label[128]{};
    GetMenuStringW(menu, i, label, std::size(label), MF_BYPOSITION);
    const auto name = Clean(label);
    if (name == L"Show Model Data") actorMenu = true;
    if (name == L"Expand/Collapse") expandMenu = true;
    if (name != command) continue;
    flags = GetMenuState(menu, i, MF_BYPOSITION);
    if (wanted >= 0 || flags == UINT(-1) || (GetSubMenu(menu, i) != nullptr) != openSubmenu) {
      EndMenu(); return;
    }
    wanted = i;
  }
  // Locked nodes expose only Toggle Lock and Expand/Collapse. The caller
  // verifies the actor in the Properties pane before accepting this menu.
  const bool lockedMenu = activation->lockFromMenu && count == 2 && expandMenu;
  if (wanted < 0 || (activation->actorOnly && !activation->submenu && !actorMenu && !lockedMenu)) {
    EndMenu(); return;
  }
  if (activation->action != CutscenePopupAction::Invoke) {
    activation->checked = activation->lockFromMenu ? lockedMenu : (flags & MF_CHECKED) != 0;
    if (activation->action == CutscenePopupAction::ReadCheck || activation->checked == activation->desired ||
        activation->checked != activation->expected) {
      EndMenu(); return;
    }
  }
  if (flags & (MF_DISABLED | MF_GRAYED)) { EndMenu(); return; }
  // Select in the Win32 popup's active menu loop. A highlight alone does not set
  // the item that the menu loop returns to the original Editor command handler.
  constexpr UINT popupSelectItem = 0x01E5;
  SendMessageW(popup, popupSelectItem, wanted, 0);
  const auto selected = GetMenuState(menu, wanted, MF_BYPOSITION);
  const auto key = openSubmenu ? VK_RIGHT : VK_RETURN;
  if (selected == UINT(-1) || !(selected & MF_HILITE) ||
      !PostMessageW(input.hwndMenuOwner, WM_KEYDOWN, key, MAKELPARAM(1, MapVirtualKeyW(key, MAPVK_VK_TO_VSC)))) {
    EndMenu(); return;
  }
  if (openSubmenu) {
    activation->submenu = GetSubMenu(menu, wanted);
    return;
  }
  activation->submitted = true;
  if (activation->create) activation->deadline = GetTickCount64() + 4000;
}

static bool RenameCutsceneTreeItem(HWND tree, HTREEITEM item, const std::wstring &from, const std::wstring &to) {
  const auto edit = reinterpret_cast<HWND>(SendMessageW(tree, TVM_EDITLABELW, 0, reinterpret_cast<LPARAM>(item)));
  if (!edit || Class(edit) != L"Edit" || Text(edit) != from ||
      !SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(to.c_str())) || Text(edit) != to) {
    if (edit) SendMessageW(tree, TVM_ENDEDITLABELNOW, TRUE, 0);
    return false;
  }
  SendMessageW(tree, TVM_ENDEDITLABELNOW, FALSE, 0);
  return true;
}

static bool InvokeCutsceneTreePopup(CutsceneActivation &activation) {
  RECT rect{};
  if (cutsceneActivation || !TreeView_GetItemRect(activation.files, activation.item, &rect, TRUE) ||
      rect.right <= rect.left || rect.bottom <= rect.top) return false;
  POINT point{rect.left + (rect.right - rect.left) / 2, rect.top + (rect.bottom - rect.top) / 2};
  if (!ClientToScreen(activation.files, &point)) return false;
  activation.timer = SetTimer(nullptr, 0, 40, CompleteCutsceneActivation);
  if (!activation.timer) return false;
  cutsceneActivation = &activation;
  SendMessageW(activation.files, WM_CONTEXTMENU, reinterpret_cast<WPARAM>(activation.files), MAKELPARAM(point.x, point.y));
  KillTimer(nullptr, activation.timer);
  cutsceneActivation = nullptr;
  return activation.submitted || (activation.checked &&
      (activation.action == CutscenePopupAction::ReadCheck || activation.checked == activation.desired));
}

static std::vector<std::wstring> CutsceneDocumentNames(const std::vector<TriggerGraphRow> &rows) {
  std::vector<std::wstring> names;
  for (const auto &row : rows)
    if (row.depth == 1 && row.parent >= 0 && rows[row.parent].text == L"Document Files") names.push_back(row.text);
  std::sort(names.begin(), names.end());
  return names;
}

static void CutsceneDocumentFileCommand(LiveDataRequest *request, HWND root, bool create) {
  const auto files = Control(root, 33, L"SysTreeView32");
  GUITHREADINFO input{sizeof(GUITHREADINFO)};
  if (!files || !IsWindowVisible(files) || cutsceneActivation || !GetGUIThreadInfo(GetCurrentThreadId(), &input) ||
      input.hwndMenuOwner || input.hwndMoveSize || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_ACTIVATION_BUSY"); return;
  }
  const auto before = ModuleTree(files, false, 0, true, 12000);
  if (before.hash.empty() || before.hash != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_SCENE_LIST_CHANGED"); return;
  }
  const auto rows = TriggerGraphRows(files);
  const std::wstring name = request->unit;
  auto existing = create ? CutsceneDocumentNames(rows) : std::vector<std::wstring>{};
  if (create && (name.empty() || name.size() > 64 || !iswalpha(name.front()) || name.back() == L' ' ||
      std::any_of(name.begin(), name.end(), [](wchar_t c) { return c > 127 || !(iswalnum(c) || c == L'_' || c == L'-' || c == L' '); }) ||
      std::any_of(existing.begin(), existing.end(), [&](const std::wstring &value) { return _wcsicmp(name.c_str(), value.c_str()) == 0; }))) {
    Fail(request, L"LIVE_CUTSCENE_CREATE_NAME_UNAVAILABLE"); return;
  }
  HTREEITEM target = nullptr, firstSceneMenu = nullptr;
  for (const auto &row : rows) {
    if (create && row.depth == 0 && row.text == L"Loose Files") {
      if (firstSceneMenu) { Fail(request, L"LIVE_CUTSCENE_DOCUMENT_SCENE_AMBIGUOUS"); return; }
      firstSceneMenu = row.handle;
    }
    const bool match = create ? row.depth == 0 && row.text == L"Document Files" :
        row.depth == 1 && row.parent >= 0 && rows[row.parent].text == L"Document Files" && row.text == name;
    if (!match) continue;
    if (target) { Fail(request, L"LIVE_CUTSCENE_DOCUMENT_SCENE_AMBIGUOUS"); return; }
    target = row.handle;
  }
  // Maps with no cutscene component expose Add Cutscene under Loose Files.
  // The exact Add-to-document confirmation creates their Document Files group.
  if (!target && create) target = firstSceneMenu;
  if (!target) { Fail(request, L"LIVE_CUTSCENE_DOCUMENT_SCENE_MISSING"); return; }
  SetActiveWindow(root);
  SetFocus(files);
  TreeView_SelectItem(files, target);
  // Selecting the file of an already active scene can rebuild its nested
  // Document Files rows. Confirm the full timeline directly in that case.
  if (!create && GetActiveWindow() == root && IsWindowEnabled(root) &&
      SelectedCutsceneDocumentFile(files) == name && !CutscenePendingInput(root)) {
    std::wstring activeScene, camera;
    long milliseconds = 0;
    const auto timeline = Control(root, 44, L"SysTreeView32");
    const auto item = timeline && IsWindowVisible(timeline) ? TreeView_GetRoot(timeline) : nullptr;
    if (item && !TreeView_GetNextSibling(timeline, item) &&
        CutscenePreviewStatus(root, activeScene, camera, milliseconds) && activeScene == name) {
      const auto activeRows = TriggerGraphRows(timeline);
      if (!activeRows.empty() && activeRows.front().text == name) {
        Result(request, L"{\"submitted\":true}"); return;
      }
    }
  }
  if (GetActiveWindow() != root || GetFocus() != files || TreeView_GetSelection(files) != target ||
      ModuleTree(files, false, 0, true, 12000).hash != before.hash) {
    Fail(request, L"LIVE_CUTSCENE_ACTIVATION_SELECTION_CHANGED"); return;
  }
  CutsceneActivation activation{root, files, target, 0, GetTickCount64() + 1800, create, Roots(),
                               create ? L"Add Cutscene" : L"Activate Cutscene"};
  if (!InvokeCutsceneTreePopup(activation)) { Fail(request, L"LIVE_CUTSCENE_ACTIVATION_UNAVAILABLE"); return; }
  if (create) {
    std::wstring scene, camera;
    long time = 0;
    const auto after = CutsceneDocumentNames(TriggerGraphRows(files));
    if (!activation.confirmed || !CutscenePreviewStatus(root, scene, camera, time) ||
        scene != SelectedCutsceneDocumentFile(files) || std::binary_search(existing.begin(), existing.end(), scene) ||
        after.size() != existing.size() + 1 || !std::includes(after.begin(), after.end(), existing.begin(), existing.end())) {
      Result(request, L"{\"status\":\"unknown\"}"); return;
    }
    const auto timeline = Control(root, 44, L"SysTreeView32");
    const auto item = timeline ? TreeView_GetRoot(timeline) : nullptr;
    if (!timeline || !IsWindowVisible(timeline) || !item || TreeView_GetCount(timeline) != 1 ||
        !TreeView_SelectItem(timeline, item) || !RenameCutsceneTreeItem(timeline, item, scene, name)) {
      Result(request, L"{\"status\":\"draft_created\",\"draft\":" + Quote(scene) + L"}"); return;
    }
  }
  Result(request, L"{\"submitted\":true}");
}

static MenuCommand CutsceneDirectMenuItem(HMENU menu, const wchar_t *name) {
  const int count = menu ? GetMenuItemCount(menu) : -1;
  if (count < 1 || count > 256) return {};
  MenuCommand found;
  for (int i = 0; i < count; ++i) {
    wchar_t text[128]{};
    GetMenuStringW(menu, i, text, std::size(text), MF_BYPOSITION);
    if (Clean(text) != name) continue;
    const auto flags = GetMenuState(menu, i, MF_BYPOSITION);
    if (found.menu || flags == UINT(-1) || (flags & (MF_DISABLED | MF_GRAYED))) return {};
    found = {menu, i, GetMenuItemID(menu, i)};
  }
  return found;
}

static void CutsceneAddNode(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  const std::wstring kind = request->value;
  const wchar_t *light = kind == L"omni_light" ? L"Omni Light" :
    kind == L"spot_light" ? L"Spot Light" : kind == L"environment_light" ? L"Environment" : nullptr;
  const wchar_t *label = light ? light : kind == L"game_camera" ? L"Game Camera" :
    kind == L"target_camera" ? L"Target Camera" : kind == L"director" ? L"Director" :
    kind == L"path" ? L"Path" : kind == L"fog" ? L"Fog" :
    kind == L"render_to_target" ? L"RTT (Render To Target)" :
    kind == L"halo_controller" ? L"Halo Controller" : kind == L"sound_group" ? L"Sound Group" :
    kind == L"text" ? L"Add Text Node" : kind == L"folder" ? L"Add Folder" : nullptr;
  const auto files = Control(root, 33, L"SysTreeView32");
  const auto timeline = Control(root, 44, L"SysTreeView32");
  if (!label || scene != request->unit || !timeline || !IsWindowVisible(timeline) ||
      SelectedCutsceneDocumentFile(files) != scene || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_NODE_ADD_CONTEXT_CHANGED"); return;
  }
  const auto item = TreeView_GetRoot(timeline);
  const auto expected = ModuleTree(timeline, false, 0, true, 12000).hash;
  if (!item || TreeView_GetNextSibling(timeline, item) || TreeView_GetCount(timeline) >= 128 ||
      expected.empty() || expected != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_TIMELINE_CHANGED"); return;
  }
  SetActiveWindow(root);
  SetFocus(timeline);
  if (!TreeView_SelectItem(timeline, item) || TreeView_GetSelection(timeline) != item ||
      GetActiveWindow() != root || GetFocus() != timeline) {
    Fail(request, L"LIVE_CUTSCENE_NODE_ADD_SELECTION_CHANGED"); return;
  }

  auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  for (const auto *name : {L"Object", L"Add Node", light ? L"Add Light" : nullptr}) {
    if (!name) break;
    const auto parent = CutsceneDirectMenuItem(menu, name);
    menu = parent.menu ? GetSubMenu(parent.menu, parent.position) : nullptr;
    if (!menu) break;
    SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(menu), MAKELPARAM(parent.position, FALSE));
  }
  const auto action = CutsceneDirectMenuItem(menu, label);
  if (action.id == 0 || action.id >= 65535 || GetSubMenu(action.menu, action.position)) {
    Fail(request, L"LIVE_CUTSCENE_NODE_ADD_UNAVAILABLE"); return;
  }
  if (TreeView_GetSelection(timeline) != item || SelectedCutsceneDocumentFile(files) != scene ||
      ModuleTree(timeline, false, 0, true, 12000).hash != expected || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_NODE_ADD_CONTEXT_CHANGED"); return;
  }
  SendMessageW(root, WM_COMMAND, action.id, 0);
  // These additions select the object in Document Files and narrow the
  // timeline to that selection. Return to the exact scene for full readback.
  if ((kind == L"sound_group" || kind == L"text" || kind == L"folder") &&
      IsWindowEnabled(root) && !CutscenePendingInput(root)) {
    const auto selected = CutsceneSelectedFile(files, true);
    std::wstring currentScene, camera;
    long milliseconds = 0;
    if (selected.name == scene && selected.item != TreeView_GetSelection(files) &&
        CutscenePreviewStatus(root, currentScene, camera, milliseconds) && currentScene == scene)
      TreeView_SelectItem(files, selected.item);
  }
  Result(request, L"{\"submitted\":true}");
}

static bool CutsceneAssetTab(HWND root, const wchar_t *label, bool select) {
  const auto tabs = Control(root, 44, L"SysTabControl32");
  if (!tabs || !IsWindowVisible(tabs) || !IsWindowEnabled(tabs)) return false;
  const auto count = TabCtrl_GetItemCount(tabs);
  if (count < 1 || count > 16) return false;
  int wanted = -1;
  for (int i = 0; i < count; ++i) {
    wchar_t text[64]{};
    TCITEMW item{};
    item.mask = TCIF_TEXT;
    item.pszText = text;
    item.cchTextMax = std::size(text);
    if (!SendMessageW(tabs, TCM_GETITEMW, i, reinterpret_cast<LPARAM>(&item))) return false;
    if (Clean(text) != label) continue;
    if (wanted >= 0) return false;
    wanted = i;
  }
  if (wanted < 0) return false;
  if (TabCtrl_GetCurSel(tabs) == wanted) return true;
  if (!select || TabCtrl_SetCurSel(tabs, wanted) < 0) return false;
  NMHDR changed{tabs, static_cast<UINT_PTR>(GetDlgCtrlID(tabs)), TCN_SELCHANGE};
  SendMessageW(GetParent(tabs), WM_NOTIFY, changed.idFrom, reinterpret_cast<LPARAM>(&changed));
  return TabCtrl_GetCurSel(tabs) == wanted;
}

static void CutsceneAssetCommand(LiveDataRequest *request, HWND root, const std::wstring &scene) {
  const std::wstring operation = request->field, name = request->value;
  const auto files = Control(root, 33, L"SysTreeView32");
  const auto timeline = Control(root, 44, L"SysTreeView32");
  const bool sound = operation.rfind(L"cutscene_sound_", 0) == 0;
  const bool filter = operation == L"cutscene_model_filter" || operation == L"cutscene_sound_filter";
  const bool lookup = operation == L"cutscene_model_candidates" || operation == L"cutscene_sound_candidates";
  const auto tab = sound ? L"Sounds" : L"Models";
  if (name.empty() || name.size() > 80 ||
      std::any_of(name.begin(), name.end(), [](wchar_t ch) { return ch < 32; }) ||
      scene != request->unit || !timeline || !IsWindowVisible(timeline) ||
      SelectedCutsceneDocumentFile(files) != scene || CutscenePendingInput(root)) {
    Fail(request, L"LIVE_CUTSCENE_MODEL_CONTEXT_CHANGED"); return;
  }
  const auto sceneRoot = TreeView_GetRoot(timeline);
  const auto expected = ModuleTree(timeline, false, 0, true, 12000).hash;
  if (!sceneRoot || TreeView_GetNextSibling(timeline, sceneRoot) || TreeView_GetCount(timeline) >= 128 ||
      expected.empty() || expected != request->expected) {
    Fail(request, L"LIVE_CUTSCENE_TIMELINE_CHANGED"); return;
  }

  if (!CutsceneAssetTab(root, tab, filter && sound)) {
    Fail(request, sound ? L"LIVE_CUTSCENE_SOUNDS_PANE_REQUIRED" : L"LIVE_CUTSCENE_MODELS_PANE_REQUIRED"); return;
  }
  const auto palette = TextVisibleControl(root, sound ? 27 : 25, L"SysTreeView32");
  const auto search = Control(root, 40, L"Edit");
  const auto button = Control(root, 38, L"Button");
  if (!palette || !IsWindowVisible(palette) || !search || !IsWindowVisible(search) || !IsWindowEnabled(search) ||
      !button || !IsWindowVisible(button)) {
    Fail(request, L"LIVE_CUTSCENE_ASSET_PALETTE_REQUIRED"); return;
  }
  if (filter) {
    const bool changed = Text(search) != name;
    if (changed && (!SetWindowTextW(search, name.c_str()) || Text(search) != name)) {
      Fail(request, L"LIVE_CUTSCENE_MODEL_FILTER_UNCONFIRMED"); return;
    }
    Result(request, changed ? L"{\"filterChanged\":true}" : L"{\"filterChanged\":false}");
    return;
  }
  if (Text(search) != name) { Fail(request, L"LIVE_CUTSCENE_MODEL_FILTER_CHANGED"); return; }

  const auto count = TreeView_GetCount(palette);
  constexpr size_t catalogLimit = 32768;
  if (count > catalogLimit) {
    if (lookup) { Result(request, L"{\"ready\":false}"); return; }
    Fail(request, L"LIVE_CUTSCENE_MODEL_CHOICES_CHANGED"); return;
  }
  // With no filter matches, the Editor can keep the full palette visible.
  // Read its bounded original tree to distinguish that state from an exact choice.
  const auto rows = TriggerGraphRows(palette, catalogLimit);
  if (rows.size() != count) { Fail(request, L"LIVE_CUTSCENE_MODEL_CHOICES_CHANGED"); return; }
  struct Candidate {
    int index;
    std::wstring path;
  };
  std::vector<Candidate> candidates;
  std::wstring identity = std::to_wstring(reinterpret_cast<uintptr_t>(palette)) + L":" + std::to_wstring(count);
  for (int i = 0; i < int(rows.size()); ++i) {
    const auto &row = rows[i];
    if (row.text != name || TreeView_GetChild(palette, row.handle)) continue;
    std::wstring path;
    for (int index = i; index >= 0; index = rows[index].parent)
      path = Quote(rows[index].text) + (path.empty() ? L"" : L"," + path);
    identity += L"\x1e" + std::to_wstring(i) + L":" +
      std::to_wstring(reinterpret_cast<uintptr_t>(row.handle)) + L":" + path;
    candidates.push_back({i, std::move(path)});
  }
  const auto catalog = PlacementHash(identity);
  const auto matches = candidates.size();
  std::wstring choices = L"[";
  int emitted = 0;
  HTREEITEM chosen = nullptr;
  for (const auto &candidate : candidates) {
    const auto ticket = catalog + L":" + std::to_wstring(candidate.index);
    if (!lookup) {
      if (ticket == request->token) chosen = rows[candidate.index].handle;
      continue;
    }
    if (emitted == 16 || choices.size() + candidate.path.size() > 9000) continue;
    if (emitted++) choices += L",";
    choices += L"{\"ticket\":" + Quote(ticket) + L",\"path\":[" + candidate.path + L"]}";
  }
  if (lookup) {
    Result(request, L"{\"ready\":true,\"fingerprint\":" + Quote(catalog) +
      L",\"totalMatches\":" + std::to_wstring(matches) + L",\"choices\":" + choices + L"]}");
    return;
  }
  if (!chosen) { Fail(request, L"LIVE_CUTSCENE_MODEL_CHOICES_CHANGED"); return; }

  SetActiveWindow(root);
  SetFocus(timeline);
  if (!TreeView_SelectItem(timeline, sceneRoot) || !TreeView_SelectItem(palette, chosen) ||
      TreeView_GetSelection(timeline) != sceneRoot || TreeView_GetSelection(palette) != chosen ||
      GetActiveWindow() != root || !IsWindowEnabled(button) || Text(search) != name ||
      SelectedCutsceneDocumentFile(files) != scene || CutscenePendingInput(root) ||
      ModuleTree(timeline, false, 0, true, 12000).hash != expected || TreeView_GetCount(palette) != count) {
    Fail(request, L"LIVE_CUTSCENE_MODEL_SELECTION_CHANGED"); return;
  }
  SendMessageW(button, BM_CLICK, 0, 0);
  Result(request, L"{\"submitted\":true}");
}

static std::wstring CutsceneDisplayedModelNumber(HWND root, const wchar_t *prefix) {
  const auto properties = TextVisibleControl(root, 41, L"SysListView32");
  if (!properties || !IsWindowEnabled(properties)) return {};
  const int count = ListView_GetItemCount(properties);
  if (count < 1 || count > 128) return {};
  int field = -1;
  bool isModel = false;
  for (int row = 0; row < count; ++row) {
    const auto name = Cell(properties, row, 0);
    if (name.rfind(L"Actor Model", 0) == 0) isModel = true;
    // The owner-data property list reports only a prefix of each label.
    if (name != prefix) continue;
    if (field >= 0) return {};
    field = row;
  }
  if (!isModel || field < 0) return {};
  const auto value = Cell(properties, field, 1);
  const auto point = value.find(L'.');
  if (point == value.npos || point + 1 >= value.size()) return {};
  wchar_t *tail = nullptr;
  const auto number = wcstod(value.c_str(), &tail);
  if (!tail || *tail || !std::isfinite(number)) return {};
  return value;
}

static void CutsceneActorFlag(LiveDataRequest *request, HWND root, HWND timeline, HTREEITEM item) {
  const std::wstring token = request->token;
  const auto separator = token.find(L':');
  if (separator == token.npos) { Fail(request, L"LIVE_CUTSCENE_ACTOR_FLAG_INVALID"); return; }
  const auto property = token.substr(0, separator), operation = token.substr(separator + 1);
  const wchar_t *action = property == L"enabled" ? L"Enabled" : property == L"locked" ? L"Toggle Lock" :
      property == L"followTerrain" ? L"Toggle Follow Terrain" : nullptr;
  if (!action || (operation != L"inspect" && operation != L"false:true" && operation != L"true:false")) {
    Fail(request, L"LIVE_CUTSCENE_ACTOR_FLAG_INVALID"); return;
  }
  if (property == L"locked" && CutsceneDisplayedModelNumber(root, L"Object - Rotati").empty()) {
    Fail(request, L"LIVE_CUTSCENE_ACTOR_PROPERTIES_UNAVAILABLE"); return;
  }
  CutsceneActivation popup{root, timeline, item, 0, GetTickCount64() + 1800, false, {}, action};
  popup.actorOnly = true;
  popup.lockFromMenu = property == L"locked";
  popup.action = operation == L"inspect" ? CutscenePopupAction::ReadCheck : CutscenePopupAction::SetCheck;
  if (popup.action == CutscenePopupAction::SetCheck) {
    popup.desired = operation == L"false:true";
    popup.expected = !popup.desired;
  }
  const bool handled = InvokeCutsceneTreePopup(popup);
  if (!handled || !popup.checked) {
    Fail(request, popup.checked && popup.expected != popup.checked ?
        L"LIVE_CUTSCENE_ACTOR_FLAG_CHANGED" : L"LIVE_CUTSCENE_ACTOR_FLAG_UNAVAILABLE");
    return;
  }
  Result(request, L"{\"value\":" + std::wstring(*popup.checked ? L"true" : L"false") +
      L",\"submitted\":" + (popup.submitted ? L"true" : L"false") + L"}");
}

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

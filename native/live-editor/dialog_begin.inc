static void ComponentBegin(LiveDataRequest *b, HWND root, bool currentEditor, std::wstring mode,
                           const ComponentCommand *spec, bool literalBinding, bool presetBinding,
                           bool textLiteralRead, bool textBinding, bool renameLayout, bool ui) {
  const bool exportingScene = mode == L"cutscene.export";
  if (exportingScene && (!currentEditor || !CutsceneExportName(b->value) ||
      !CutsceneExportContext(root, b->value, b->expected) || CutscenePendingInput(root) ||
      CutscenePlaybackRunning(root) != std::optional<bool>(false))) {
    Fail(b, L"LIVE_CUTSCENE_EXPORT_CONTEXT_CHANGED"); return;
  }
  if (renameLayout && !currentEditor) {
    Fail(b, L"LIVE_UI_RENAME_BUILD_UNSUPPORTED"); return;
  }
  if (SettingsDialogMode(mode) && !currentEditor) {
    Fail(b, L"LIVE_SETTINGS_BUILD_UNSUPPORTED");
    return;
  }
  const bool reusableGuard = (CurrentTriggerAuthoringMode(mode) && CurrentTriggerAuthoringMode(componentDialog.mode)) ||
      (mode == L"settings.player" && componentDialog.mode == mode);
  if (reusableGuard &&
      componentDialog.input && componentDialog.root == root &&
      componentDialog.deferred && componentDialog.opened && !componentDialog.manual &&
      !componentDialog.parent && !componentDialog.transition &&
      componentDialog.active && !IsWindowVisible(componentDialog.active) &&
      IsWindowEnabled(root) && !ComponentDialogWindow()) {
    // The original modal has closed. Its timer can still be queued while
    // the next guarded operation reaches the same Editor window.
    ComponentFinish();
  }
  if (componentDialog.input || ComponentDialogWindow() || !b->token[0]) {
    Fail(b, L"LIVE_COMPONENT_DIALOG_BUSY");
    return;
  }
  int playerRow = -1, regionShapeRow = -1;
  if (DataAddMode(mode) && !DataAddListReady(root, mode, b->unit)) {
    Fail(b, DataAddViewError(mode)); return;
  }
  if (mode == L"settings.player") {
    for (int row = 1; row <= 14; ++row)
      if (std::to_wstring(row) == b->unit) playerRow = row;
    if (playerRow < 1) { Fail(b, L"LIVE_SETTINGS_PLAYER_INVALID"); return; }
  }
  if (RegionSettingsMode(mode)) {
    const auto phase = std::wstring(b->expected);
    const bool multiple = mode != L"settings.region";
    if (auto reason = SelectCurrentRegion(root, b->unit, phase == L"select")) { Fail(b, reason); return; }
    if (phase == L"select") {
      Result(b, L"{\"selected\":true,\"mapMutation\":false}"); return;
    }
    if (phase == L"ready") {
      Result(b, SelectCurrentRegionShape(root, true, multiple) && TerrainPropertiesCommand(root, false)
          ? L"{\"ready\":true}" : L"{\"ready\":false}");
      return;
    }
    if (!phase.empty()) { Fail(b, L"LIVE_SETTINGS_REGION_CONTEXT_CHANGED"); return; }
    if (!SelectCurrentRegionShape(root, false, multiple)) { Fail(b, L"LIVE_SETTINGS_REGION_SELECTION_UNCONFIRMED"); return; }
    if (mode == L"settings.region_shapes" && b->value[0]) {
      wchar_t* end = nullptr;
      const auto row = wcstol(b->value, &end, 10);
      if (!end || *end || row < 1 || row > kMaxRegionShapes) { Fail(b, L"LIVE_REGION_SHAPES_INVALID_INDEX"); return; }
      regionShapeRow = static_cast<int>(row - 1);
    }
    if (mode == L"settings.region_name" && (!b->value[0] || CurrentRegionListHash(CurrentTerrainList(root, 1142)) != b->value)) {
      Fail(b, L"LIVE_REGION_RENAME_STALE_LIST"); return;
    }
  }
  if (mode == L"settings.camera") {
    const auto phase = std::wstring(b->expected);
    auto list = CurrentCameraList(root);
    const auto fingerprint = CameraSceneHash(list);
    if (fingerprint.empty()) { Fail(b, L"LIVE_CAMERA_LIST_UNAVAILABLE"); return; }
    if (phase == L"list") {
      Result(b, L"{\"fingerprint\":" + Quote(fingerprint) + L",\"table\":" + Table(list, 128) + L"}");
      return;
    }
    if (phase == L"capture") {
      auto create = CameraCaptureButton(root);
      if (!create || fingerprint != b->value || SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) >= 128) {
        Fail(b, L"LIVE_CAMERA_CAPTURE_CONTEXT_CHANGED"); return;
      }
      if (!PostMessageW(root, WM_COMMAND, MAKEWPARAM(921, BN_CLICKED), reinterpret_cast<LPARAM>(create))) {
        Fail(b, L"LIVE_CAMERA_CAPTURE_UNCONFIRMED"); return;
      }
      Result(b, L"{\"captureRequested\":true,\"retryMutation\":false}");
      return;
    }
    if (!SelectCurrentCamera(root, b->unit, phase == L"select")) {
      Fail(b, L"LIVE_CAMERA_SELECTION_UNCONFIRMED"); return;
    }
    if (phase == L"select") {
      Result(b, L"{\"selected\":true,\"mapMutation\":false}"); return;
    }
    if (phase == L"ready") {
      Result(b, TerrainPropertiesCommand(root, false) ? L"{\"ready\":true}" : L"{\"ready\":false}"); return;
    }
    if (!phase.empty()) { Fail(b, L"LIVE_CAMERA_SELECTION_CONTEXT_CHANGED"); return; }
  }
  if (std::wstring(spec->module) == L"Triggers" && TriggerPendingUserInput(root)) {
    Fail(b, L"LIVE_TRIGGER_MANUAL_INLINE_PRESERVED"); return;
  }
  HWND declarationControl = nullptr;
  HWND memberTree = nullptr;
  std::wstring memberName;
  std::vector<TriggerGraphRow> memberBefore;
  const auto memberPane = ComponentTriggerMemberPane(mode);
  if (memberPane.id) {
    HWND leftTree = Control(root, 28, L"SysTreeView32");
    memberTree = TriggerControlTree(root, memberPane.id);
    const auto left = leftTree ? ModuleTree(leftTree) : ModuleTreeView{}, right = memberTree ? ModuleTree(memberTree) : ModuleTreeView{};
    const auto value = std::wstring(b->value);
    const auto a = value.find(L':'), bpos = a == std::wstring::npos ? a : value.find(L':', a + 1);
    auto owner = leftTree ? reinterpret_cast<HTREEITEM>(SendMessageW(leftTree, TVM_GETNEXTITEM, TVGN_CARET, 0)) : nullptr;
    auto insertion = memberTree ? reinterpret_cast<HTREEITEM>(SendMessageW(memberTree, TVM_GETNEXTITEM, TVGN_CARET, 0)) : nullptr;
    if (a == std::wstring::npos || bpos == std::wstring::npos || !owner || !insertion ||
        left.hash.empty() || right.hash.empty() || std::wstring(b->expected) != left.hash + L":" + right.hash ||
        value.substr(0, a) != std::to_wstring(reinterpret_cast<uintptr_t>(owner)) ||
        value.substr(a + 1, bpos - a - 1) != std::to_wstring(reinterpret_cast<uintptr_t>(insertion))) {
      Fail(b, L"LIVE_TRIGGER_MEMBER_SELECTION_CHANGED"); return;
    }
    memberName = value.substr(bpos + 1);
    if (memberName.empty() || memberName.size() > 63 || std::any_of(memberName.begin(), memberName.end(), [](wchar_t c) { return c < 32 || c == L'*' || c == L'/'; })) {
      Fail(b, L"LIVE_TRIGGER_MEMBER_NAME_INVALID"); return;
    }
    memberBefore = TriggerGraphRows(memberTree);
    auto selected = std::find_if(memberBefore.begin(), memberBefore.end(), [&](const TriggerGraphRow &r) { return r.handle == insertion; });
    const auto groupName = memberPane.group;
    if (selected == memberBefore.end() || (selected->text != groupName &&
        (selected->parent < 0 || memberBefore[selected->parent].text != groupName)) ||
        !TriggerGraphSingleSelection(memberTree) || SendMessageW(memberTree, TVM_GETEDITCONTROL, 0, 0)) {
      Fail(b, L"LIVE_TRIGGER_MEMBER_GROUP_REQUIRED"); return;
    }
  }
  if (mode == L"trigger.declaration") {
    const auto fingerprint = TriggerDeclarationSnapshot(root, false);
    const auto value = std::wstring(b->value);
    const auto split = value.find(L':');
    HWND tree = Control(root, 28, L"SysTreeView32");
    auto selected = tree ? reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0)) : nullptr;
    if (fingerprint.empty() || fingerprint != b->expected || split == std::wstring::npos ||
        value.substr(0, split) != std::to_wstring(reinterpret_cast<uintptr_t>(selected))) {
      Fail(b, L"LIVE_TRIGGER_DECLARATION_CHANGED"); return;
    }
    const auto id = value.substr(split + 1);
    const auto layout = TriggerDeclarationControls(root);
    if (layout.initial && id == std::to_wstring(layout.initial)) {
      for (HWND h : Children(root)) if (Class(h) == L"Button" && IsWindowVisible(h) && GetDlgCtrlID(h) == layout.initial) {
        if (declarationControl) { Fail(b, L"LIVE_TRIGGER_DECLARATION_VALUE_AMBIGUOUS"); return; }
        declarationControl = h;
      }
    }
    else if (id == std::to_wstring(layout.type + 16) || id == std::to_wstring(layout.type + 18) ||
             id == std::to_wstring(layout.type + 20) || id == std::to_wstring(layout.type + 22)) {
      // Dimension three shares ID 340 with Defines Default Value in another
      // pane. Reject ambiguity; never resolve a duplicated ID arbitrarily.
      for (HWND h : Children(root)) if (Class(h) == L"Button" && IsWindowVisible(h) &&
          std::to_wstring(GetDlgCtrlID(h)) == id && Text(h) != L"Defines Default Value" &&
          Clean(Text(h)) != L"Minimum Value:" && Clean(Text(h)) != L"Maximum Value:" && Clean(Text(h)) != L"Default Value:") {
        if (declarationControl) { Fail(b, L"LIVE_TRIGGER_DECLARATION_VALUE_AMBIGUOUS"); return; }
        declarationControl = h;
      }
    }
    if (!declarationControl || !IsWindowVisible(declarationControl) || !IsWindowEnabled(declarationControl)) {
      Fail(b, L"LIVE_TRIGGER_DECLARATION_VALUE_UNAVAILABLE"); return;
    }
  }
  if (TriggerPickerMode(mode)) {
    HWND rootTree = Control(root, 28, L"SysTreeView32"),
         detailTree = TriggerControlTree(root, 134);
    auto left = rootTree ? ModuleTree(rootTree) : ModuleTreeView{},
         right = detailTree ? ModuleTree(detailTree) : ModuleTreeView{};
    auto trigger =
        rootTree
            ? reinterpret_cast<HTREEITEM>(SendMessageW(rootTree, TVM_GETNEXTITEM, TVGN_CARET, 0))
            : nullptr;
    auto action = detailTree ? reinterpret_cast<HTREEITEM>(
                                   SendMessageW(detailTree, TVM_GETNEXTITEM, TVGN_CARET, 0))
                             : nullptr;
    auto selected = std::to_wstring(reinterpret_cast<uintptr_t>(trigger)) + L":" +
                    std::to_wstring(reinterpret_cast<uintptr_t>(action));
    if (!trigger || !action || left.hash.empty() || right.hash.empty() ||
        std::wstring(b->expected) != left.hash + L":" + right.hash || selected != b->value) {
      Fail(b, L"LIVE_TRIGGER_ACTION_SELECTION_CHANGED");
      return;
    }
  }
  if ((mode == L"trigger.real" || mode == L"trigger.choice") &&
      !ComponentSelectedParameter(root, b->expected, b->value)) {
    Fail(b, L"LIVE_TRIGGER_PARAMETER_SELECTION_CHANGED");
    return;
  }
  if (ui) {
    HWND edit = Control(root, 19, L"Scintilla");
    if (edit && SendMessageW(edit, 2159, 0, 0) && !SendMessageW(edit, 2140, 0, 0)) {
      Fail(b, L"LIVE_UI_PENDING_BUFFER_PRESERVED");
      return;
    }
  }
  if (renameLayout) {
    const auto tree = Control(root, 18, L"SysTreeView32"), source = Control(root, 16, L"ComboBox"),
        search = Control(root, 15, L"Edit");
    const auto item = tree ? TreeView_GetSelection(tree) : nullptr;
    if (!tree || !source || !search || !item || !IsWindowVisible(tree) || !IsWindowVisible(source) ||
        !Text(search).empty() || TreeView_GetParent(tree, item) || TreeView_GetEditControl(tree) ||
        !LayoutComponentName(b->unit) || !_wcsicmp(b->unit, L"DescIndex") || !b->value[0] ||
        Text(source) != b->value || UiSelectedLayout(tree) != b->unit || !b->expected[0] ||
        ModuleTree(tree, true).hash != b->expected || !DocumentRefreshInspect(root).ready || GetCapture()) {
      Fail(b, L"LIVE_UI_RENAME_TARGET_CHANGED"); return;
    }
  }
  const bool needsPath = !SettingsDialogMode(mode) && !renameLayout;
  std::wstring path = !needsPath ? L"" :
      ComponentLibraryPath(b->unit, exportingScene ? L"" : mode.rfind(L"locale.", 0) == 0 ? L".txt" : L".SC2Lib");
  if (path.empty() && needsPath) {
    Fail(b, L"LIVE_COMPONENT_OPERATION_UNSUPPORTED");
    return;
  }
  if (exportingScene) {
    const auto filename = std::wstring(b->value) + L".SC2Cutscene";
    if (path.size() + 1 + filename.size() >= MAX_PATH) {
      Fail(b, L"LIVE_CUTSCENE_EXPORT_PATH_TOO_LONG"); return;
    }
    if (!CreateDirectoryW(LiveFilePath(path).c_str(), nullptr)) {
      Fail(b, L"LIVE_CUTSCENE_EXPORT_DIRECTORY_UNAVAILABLE"); return;
    }
    path += L"\\" + filename;
  }
  DWORD attrs = path.empty() ? INVALID_FILE_ATTRIBUTES : GetFileAttributesW(LiveFilePath(path).c_str());
  bool exporting = exportingScene || mode == L"library.export" || mode == L"locale.export",
       importing = mode == L"library.import" || mode == L"locale.import";
  if ((exporting && attrs != INVALID_FILE_ATTRIBUTES) ||
      (importing && (attrs == INVALID_FILE_ATTRIBUTES ||
                     (attrs & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))))) {
    Fail(b, L"LIVE_COMPONENT_TRANSFER_FILE_INVALID");
    return;
  }
  if (importing) {
    componentDialog.source = ComponentImportSource(path, b->expected);
    if (componentDialog.source == INVALID_HANDLE_VALUE) {
      Fail(b, L"LIVE_COMPONENT_SOURCE_CHANGED");
      return;
    }
    if (mode == L"locale.import") {
      std::wstring locale = b->value;
      if (locale.size() != 4 || !iswlower(locale[0]) || !iswlower(locale[1]) ||
          !iswupper(locale[2]) || !iswupper(locale[3])) {
        CloseHandle(componentDialog.source);
        componentDialog.source = INVALID_HANDLE_VALUE;
        Fail(b, L"LIVE_LOCALE_INVALID");
        return;
      }
      const auto localized = path.substr(0, path.size() - 4) + L"_" + locale + L".txt";
      componentDialog.localeSource = ComponentImportSource(localized, b->expected);
      if (componentDialog.localeSource == INVALID_HANDLE_VALUE) {
        CloseHandle(componentDialog.source);
        componentDialog.source = INVALID_HANDLE_VALUE;
        Fail(b, L"LIVE_COMPONENT_SOURCE_CHANGED");
        return;
      }
    }
  }
  if (mode == L"import.files" && !ImportPinSources(path, b->expected)) {
    ComponentFinish();
    Fail(b, L"LIVE_IMPORT_SOURCE_INVALID");
    return;
  }
  componentDialog.root = root;
  componentDialog.layoutName = renameLayout ? b->unit : L"";
  componentDialog.token = b->token;
  componentDialog.mode = mode == L"trigger.declaration" ? L"trigger.choice" : mode;
  componentDialog.path = path;
  componentDialog.cutsceneScene = exportingScene ? b->value : L"";
  componentDialog.cutsceneTimeline = exportingScene ? b->expected : L"";
  componentDialog.chosenPath.clear();
  componentDialog.locale = mode == L"locale.import" ? b->value : L"";
  componentDialog.historyReplay = !wcscmp(b->value, L"history_replay");
  componentDialog.before = Roots();
  if (currentEditor && (exportingScene || renameLayout || mode == L"import.files" || mode == L"trigger.real" || mode == L"trigger.choice" ||
                        TriggerLibraryFileMode(mode))) {
    auto& before = componentDialog.before;
    // The Editor can reuse a previously hidden window for a native chooser.
    before.erase(std::remove_if(before.begin(), before.end(), [](HWND dialog) {
      return !IsWindowVisible(dialog);
    }), before.end());
  }
  componentDialog.initial.clear();
  componentDialog.manual = false;
  componentDialog.active = nullptr;
  componentDialog.parent = nullptr;
  componentDialog.transition = 0;
  componentDialog.fileSubmitted = false;
  componentDialog.settingsConfigured = false;
  componentDialog.literalBinding = currentEditor && literalBinding;
  componentDialog.presetBinding = currentEditor && presetBinding;
  componentDialog.textBinding = textBinding;
  componentDialog.textLiteralRead = textLiteralRead;
  componentDialog.exposeTriggerEndpoint = currentEditor && (mode == L"trigger.choice" || TriggerPickerMode(mode) || TriggerLibraryFileMode(mode));
  componentDialog.playerRow = playerRow;
  componentDialog.regionShapeRow = regionShapeRow;
  componentDialog.regionListFingerprint = mode == L"settings.region_name" ? b->value : L"";
  componentDialog.renameTarget.clear();
  componentDialog.placementName = (RegionSettingsMode(mode) || mode == L"settings.camera" || DataAddMode(mode)) ? b->unit : L"";
  componentDialog.regionReadyPolls = 0;
  componentDialog.deferred = spec->deferred;
  componentDialog.opened = false;
  // Native dialogs may enumerate their lists before becoming visible.
  componentDialog.expires = GetTickCount64() + (mode == L"import.files" ? 125000 : DataAddMode(mode) ||
      renameLayout || mode == L"settings.player" || mode == L"settings.region_shapes" || mode == L"settings.region_name" || mode == L"trigger.real" ||
      literalBinding || presetBinding || textBinding || exportingScene || TriggerPickerMode(mode) || TriggerLibraryFileMode(mode) ? 30000 : 5000);
  componentDialog.input =
      SetWindowsHookExW(WH_GETMESSAGE, ComponentInput, nullptr, GetCurrentThreadId());
  // The modal loop may filter timers addressed to its disabled parent.
  componentDialog.timerOwner = componentDialog.exposeTriggerEndpoint || exportingScene || renameLayout || mode == L"settings.player" ? nullptr : root;
  componentDialog.timer = SetTimer(componentDialog.timerOwner, 0, 50, ComponentInitial);
  if (!componentDialog.input || !componentDialog.timer) {
    ComponentFinish();
    Fail(b, L"LIVE_COMPONENT_DIALOG_GUARD_UNAVAILABLE");
    return;
  }
  SetActiveWindow(root);
  bool invoked = false;
  if (declarationControl) {
    invoked = PostMessageW(declarationControl, BM_CLICK, 0, 0);
  } else if (memberTree) {
    SetFocus(memberTree);
    invoked = GetFocus() == memberTree && Invoke(root, spec->command);
    HWND edit = reinterpret_cast<HWND>(SendMessageW(memberTree, TVM_GETEDITCONTROL, 0, 0));
    auto created = reinterpret_cast<HTREEITEM>(SendMessageW(memberTree, TVM_GETNEXTITEM, TVGN_CARET, 0));
    const bool isNew = created && std::none_of(memberBefore.begin(), memberBefore.end(), [&](const TriggerGraphRow &r) { return r.handle == created; });
    if (invoked && isNew && edit && Class(edit) == L"Edit") {
      wchar_t text[512]{};
      TVITEMW item{};
      item.mask = TVIF_TEXT;
      item.hItem = created;
      item.pszText = text;
      item.cchTextMax = std::size(text);
      const auto initialLabel = SendMessageW(memberTree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)) &&
          wcslen(text) < std::size(text) - 1 ? std::wstring(text) : L"";
      std::wstring initialGrammar;
      if (mode == L"trigger.parameter") {
        for (const auto &row : TriggerGraphRows(memberTree)) {
          if (row.depth != 1 || row.text.rfind(L"Grammar Text:", 0) != 0) continue;
          if (!initialGrammar.empty()) { initialGrammar.clear(); break; }
          initialGrammar = row.text;
        }
      }
      SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(memberName.c_str()));
      bool named = Text(edit) == memberName;
      if (named) SendMessageW(memberTree, TVM_ENDEDITLABELNOW, FALSE, 0);
      const auto completedMarker = ComponentMemberMarker(componentDialog.token.c_str());
      if (!completedMarker.empty()) SetPropW(root, completedMarker.c_str(), reinterpret_cast<HANDLE>(static_cast<uintptr_t>(named ? 1 : 2)));
      if (componentMemberReceipts.size() >= 32) componentMemberReceipts.erase(componentMemberReceipts.begin());
      componentMemberReceipts[componentDialog.token] = {root, PlacementTitle(Text(root)), memberName, initialLabel, initialGrammar, named};
      ComponentFinish();
      Result(b, L"{\"status\":\"created\",\"nameSubmitted\":" + std::wstring(named ? L"true" : L"false") + L",\"retryMutation\":false}"); return;
    }
  } else if (mode == L"trigger.real" || mode == L"trigger.choice") {
    HWND tree = TriggerControlTree(root, 468);
    if (tree && GetFocus() == tree) {
      if (currentEditor) {
        HWND parent = GetParent(tree);
        const auto control = GetDlgCtrlID(tree);
        if ((parent == root || IsChild(root, parent)) && (control == 468 || control == 774)) {
          // Ask the original parameter pane to activate its guarded caret.
          if (mode == L"trigger.choice") {
            componentDialog.parameterLaunch = tree;
            componentDialog.parameterFingerprint = b->expected;
            componentDialog.parameterSelection = b->value;
          } else {
            NMHDR activation{tree, UINT_PTR(control), NM_DBLCLK};
            SendMessageW(parent, WM_NOTIFY, control, reinterpret_cast<LPARAM>(&activation));
          }
          invoked = true;
        }
      } else {
        invoked = PostMessageW(tree, WM_KEYDOWN, VK_RETURN, 0) &&
                  PostMessageW(tree, WM_KEYUP, VK_RETURN, 0);
      }
    }
  } else if (exportingScene || mode == L"settings.player" || renameLayout) {
    const auto menu = GetMenu(root);
    SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
    const auto command = Command(root, menu, spec->command);
    const auto flags = command.id ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
    invoked = command.id < 0xffff && flags != UINT(-1) && !(flags & (MF_DISABLED | MF_GRAYED)) &&
              (!exportingScene || CutsceneExportContext(root, b->value, b->expected)) &&
              PostMessageW(root, WM_COMMAND, command.id, 0);
  } else if (RegionSettingsMode(mode) || mode == L"settings.camera")
    invoked = TerrainPropertiesCommand(root, true);
  else
    invoked = Invoke(root, spec->command, false, nullptr,
                     componentDialog.historyReplay ? &componentDialog.historyCommand : nullptr);
  if (spec->deferred && invoked) {
    Result(b, L"{\"status\":\"pending\",\"token\":" + Quote(componentDialog.token) +
                  L",\"retryMutation\":false}");
    return;
  }
  ComponentFinish();
  if (!invoked) {
    Fail(b, L"LIVE_COMPONENT_COMMAND_UNAVAILABLE");
    return;
  }
  Result(b, L"{\"dialogClosed\":true,\"mapMutation\":" +
                std::wstring(mode != L"library.export" ? L"true" : L"false") + L"}");
  return;
}

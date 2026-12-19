static std::wstring TriggerNumberDialogType(HWND dialog) {
  const auto title = Text(dialog);
  return title == L"Any Compare" ? ComponentComboChoice(Control(dialog, 15, L"ComboBox"), true) : title;
}

static bool TriggerLibraryFileMode(const std::wstring &mode) {
  return mode == L"library.import" || mode == L"library.export";
}

static bool CutsceneExportContext(HWND root, const std::wstring &scene, const std::wstring &fingerprint) {
  std::wstring active, camera;
  long time = 0;
  const auto timeline = Control(root, 44, L"SysTreeView32");
  const auto files = Control(root, 33, L"SysTreeView32");
  return timeline && IsWindowVisible(timeline) && !fingerprint.empty() &&
         CutscenePreviewStatus(root, active, camera, time) && active == scene &&
         SelectedCutsceneDocumentFile(files) == scene &&
         ModuleTree(timeline, false, 0, true, 12000).hash == fingerprint;
}

static bool CutsceneExportName(const std::wstring &name) {
  if (name.empty() || name.size() > 127 || iswspace(name.back()) || name.back() == L'.' ||
      name.find_first_of(L"<>:\"/\\|?*") != name.npos ||
      std::any_of(name.begin(), name.end(), [](wchar_t ch) { return ch < 32; })) return false;
  auto stem = name.substr(0, name.find(L'.'));
  stem.resize(stem.find_last_not_of(L' ') + 1);
  std::transform(stem.begin(), stem.end(), stem.begin(), [](wchar_t ch) { return towupper(ch); });
  if (stem == L"CON" || stem == L"PRN" || stem == L"AUX" || stem == L"NUL" || stem == L"CONIN$" || stem == L"CONOUT$") return false;
  return stem.size() != 4 || (stem.compare(0, 3, L"COM") && stem.compare(0, 3, L"LPT")) ||
         std::wstring(L"123456789\u00b9\u00b2\u00b3").find(stem.back()) == stem.npos;
}

static HWND ComponentDialogWindow() {
  if (!componentDialog.input)
    return nullptr;
  HWND found = nullptr;
  for (HWND h : Roots()) {
    if (!IsWindowVisible(h) || Class(h) != L"#32770" || h == componentDialog.root ||
        std::find(componentDialog.before.begin(), componentDialog.before.end(), h) !=
            componentDialog.before.end())
      continue;
    bool ours = false;
    HWND owner = GetWindow(h, GW_OWNER);
    for (int i = 0; owner && i < 16; i++, owner = GetWindow(owner, GW_OWNER))
      if (owner == componentDialog.root)
        ours = true;
    if (ours) {
      if (TriggerLibraryFileMode(componentDialog.mode)) {
        const auto accept = GetDlgItem(h, IDOK);
        const auto expected = componentDialog.mode == L"library.import" ? L"Open" : L"Save";
        if (!accept || Class(accept) != L"Button" || Clean(Text(accept)) != expected) continue;
      }
      if (componentDialog.mode == L"cutscene.export" &&
          (Text(h) != L"Save Scene As..." || GetWindow(h, GW_OWNER) != componentDialog.root ||
           !Control(h, 1001, L"Edit") || Clean(Text(Control(h, IDOK, L"Button"))) != L"Save")) continue;
      if (componentDialog.mode == L"settings.options" &&
          (Text(h) != L"Map Properties" || !Control(h, 36, L"SysTreeView32")))
        continue;
      if (componentDialog.mode == L"settings.player" && !PlayerSettingsList(h)) continue;
      if (componentDialog.mode == L"settings.variants" && !GameVariantsList(h)) continue;
      if (RegionSettingsMode(componentDialog.mode) && !RegionPropertiesDialog(h, componentDialog.placementName) &&
          !(componentDialog.mode == L"settings.region_name" && h == componentDialog.active && RegionPropertiesDialog(h, componentDialog.renameTarget))) continue;
      if (componentDialog.mode == L"settings.camera" && !CameraDialogName(h, componentDialog.placementName)) continue;
      if (DataAddMode(componentDialog.mode) && !DataAddDialog(h, componentDialog.mode)) continue;
      if (componentDialog.mode == L"import.files" && !componentDialog.active &&
          !ImportParent(componentDialog.root, h))
        continue;
      if ((componentDialog.mode == L"layout.add" || componentDialog.mode == L"layout.rename") &&
          (Text(h) != (componentDialog.mode == L"layout.rename" ? L"Rename Layout File" : L"Enter Layout File Name") ||
           !Control(h, 13, L"Edit") || !GetDlgItem(h, 11) || !GetDlgItem(h, 12)))
        continue;
      if (componentDialog.mode == L"trigger.real" &&
          ((Text(h) != L"Real" && Text(h) != L"Integer" &&
            (Text(h) != L"Any Compare" || !Control(h, 15, L"ComboBox"))) || !GetDlgItem(h, 11) ||
           !GetDlgItem(h, 12)))
        continue;
      if (componentDialog.mode == L"trigger.choice" && (!GetDlgItem(h, 11) || !GetDlgItem(h, 12)))
        continue;
      if (TriggerPickerMode(componentDialog.mode) &&
          (Text(h) != TriggerPickerTitle(componentDialog.mode) || !TriggerPickerList(h, componentDialog.mode)))
        continue;
      if ((componentDialog.mode == L"trigger.local" || componentDialog.mode == L"trigger.parameter") &&
          (!GetDlgItem(h, 11) || !GetDlgItem(h, 12) ||
           (Text(h) != L"Variable" && Text(h) != L"Parameter"))) continue;
      if (found && !ComponentDescendant(found, h) && !ComponentDescendant(h, found))
        return nullptr;
      if (!found || ComponentDescendant(h, found))
        found = h;
    }
  }
  return found;
}

static bool ComponentTriggerDispatchMatches(HWND root, HWND dialog, uint32_t operation) {
  return (operation == 52 || operation == 54 || operation == 58 || operation == 59) &&
         componentDialog.root == root && componentDialog.exposeTriggerEndpoint &&
         componentDialog.triggerEndpoint == dialog && ComponentDialogWindow() == dialog;
}

static std::wstring ComponentTriggerEndpointProperty() {
  return std::wstring(kLiveMemoryMessage) + L".TriggerDialog." + componentDialog.token;
}

static LRESULT CALLBACK ComponentTriggerDispatch(HWND dialog, UINT message, WPARAM wp, LPARAM lp,
                                                 UINT_PTR id, DWORD_PTR owner) {
  HWND root = reinterpret_cast<HWND>(owner);
  if (message == RegisterWindowMessageW(kLiveMemoryMessage)) {
    Dispatch(root, wp, dialog);
    return 0;
  }
  if (message == WM_NCDESTROY) {
    if (componentDialog.root == root && componentDialog.triggerEndpoint == dialog) {
      RemovePropW(root, ComponentTriggerEndpointProperty().c_str());
      componentDialog.triggerEndpoint = nullptr;
    }
    RemoveWindowSubclass(dialog, ComponentTriggerDispatch, id);
  }
  return DefSubclassProc(dialog, message, wp, lp);
}

static void ResolveComponentTriggerEndpoint(HWND dialog) {
  auto &state = componentDialog;
  if (!state.exposeTriggerEndpoint || state.triggerEndpoint ||
      (state.textBinding && (Text(dialog) != L"Text" || !Control(dialog, 111, L"RichEdit20W")))) return;
  const auto property = ComponentTriggerEndpointProperty();
  const auto id = reinterpret_cast<UINT_PTR>(state.root);
  if (!SetWindowSubclass(dialog, ComponentTriggerDispatch, id, id)) return;
  if (!SetPropW(state.root, property.c_str(), dialog)) {
    RemoveWindowSubclass(dialog, ComponentTriggerDispatch, id);
    return;
  }
  state.triggerEndpoint = dialog;
}
static bool ComponentReadsTree(HWND dialog, int id) {
  if (componentDialog.mode == L"import.files")
    return id == 15 && componentDialog.fileSubmitted && Text(dialog) == L"Import Files";
  if (componentDialog.mode == L"settings.options") return id == 36;
  return id == 14 || id == 15 || (componentDialog.mode == L"trigger.condition" && id == 455);
}

static std::wstring ComponentDialogFingerprint(HWND dialog) {
  if (componentDialog.mode == L"settings.region_shapes")
    return RegionShapesDialogFingerprint(dialog, componentDialog.placementName);
  std::wstring text = Text(dialog);
  for (HWND h : Children(dialog))
    if (IsWindowVisible(h)) {
      auto c = Class(h);
      // The action description is an asynchronous read-only preview of the
      // selected row, not an input; it may update after selection returns.
      if (c == L"Edit" ||
          (c == L"RichEdit20W" && !TriggerPickerMode(componentDialog.mode) &&
           (componentDialog.mode != L"trigger.choice" || (GetDlgCtrlID(h) == 111 && Text(dialog) == L"Text"))) ||
          c == L"ComboBox" || (c == L"Static" && componentDialog.mode != L"trigger.choice"))
        text += L"\x1e" + std::to_wstring(GetDlgCtrlID(h)) + L":" + c + L":" + Text(h);
      if (c == L"Button" && componentDialog.mode == L"trigger.condition")
        text += L"\x1e" + std::to_wstring(GetDlgCtrlID(h)) + L":button:" + Text(h);
      if (c == L"Button")
        text += L"\x1e" + std::to_wstring(GetDlgCtrlID(h)) + L":check:" +
                std::to_wstring(SendMessageW(h, BM_GETCHECK, 0, 0));
      if (c == L"msctls_trackbar32")
        text += L"\x1e" + std::to_wstring(GetDlgCtrlID(h)) + L":position:" +
                std::to_wstring(SendMessageW(h, TBM_GETPOS, 0, 0));
      if (c == L"SysTreeView32" && ComponentReadsTree(dialog, GetDlgCtrlID(h)))
        text += L"\x1e" + ModuleTree(h).hash;
      if (componentDialog.mode == L"settings.player" && c == L"SysListView32" && GetDlgCtrlID(h) == 15)
        text += L"\x1e" + Table(h, 16);
      if (componentDialog.mode == L"settings.player" && c == L"ComboBox" && GetDlgCtrlID(h) == 17)
        text += L"\x1e" + ComponentComboChoice(h);
      if (componentDialog.mode == L"settings.variants") {
        const auto id = GetDlgCtrlID(h);
        if (c == L"SysListView32" && id == 16) text += L"\x1e" + Table(h, 16);
        if (c == L"ComboBox" && GameVariantCombo(id))
          text += L"\x1e" + std::to_wstring(id) + L":" + ComponentComboChoice(h);
      }
      if (DataAddMode(componentDialog.mode) && c == L"ComboBox")
        text += L"\x1e" + std::to_wstring(GetDlgCtrlID(h)) + L":" + ComponentComboChoice(h);
      if (componentDialog.mode == L"settings.region" && c == L"SysListView32" && GetDlgCtrlID(h) == 496)
        text += L"\x1e" + Table(h, 16);
      if (c == L"SysListView32" &&
          (TriggerPickerMode(componentDialog.mode) || componentDialog.mode == L"trigger.choice")) {
        auto selected = SendMessageW(h, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED);
        text += L"\x1e" + std::to_wstring(GetDlgCtrlID(h)) + L":list:" +
                std::to_wstring(SendMessageW(h, LVM_GETITEMCOUNT, 0, 0)) + L":" +
                std::to_wstring(selected);
        if (selected >= 0) {
          text += L":" + Cell(h, int(selected), 0) + L":" + Cell(h, int(selected), 1) + L":" +
                  Cell(h, int(selected), 2);
          if (componentDialog.mode == L"trigger.choice" && GetDlgCtrlID(h) == 157)
            text += L":" + Cell(h, int(selected), 3);
        }
      }
    }
  return PlacementHash(text);
}

static bool StageTriggerValueSource(HWND dialog, const wchar_t* implicitFunction = nullptr,
                                    const wchar_t* alternateFunction = nullptr) {
  HWND value = TriggerSourceButton(dialog, L"value"), preset = TriggerSourceButton(dialog, L"preset");
  if (!value || !IsWindowEnabled(value)) return false;
  if (SendMessageW(value, BM_GETCHECK, 0, 0) == BST_CHECKED) return true;
  bool implicit = preset && SendMessageW(preset, BM_GETCHECK, 0, 0) == BST_CHECKED;
  if (!implicit && implicitFunction) {
    HWND function = TriggerSourceButton(dialog, L"function"), functions = Control(dialog, 43, L"SysListView32");
    const auto row = functions ? SendMessageW(functions, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED) : -1;
    if (function && SendMessageW(function, BM_GETCHECK, 0, 0) == BST_CHECKED &&
        row >= 0 && SendMessageW(functions, LVM_GETSELECTEDCOUNT, 0, 0) == 1 &&
        Cell(functions, int(row), 2) == L"Built-In") {
      const auto name = Cell(functions, int(row), 0);
      implicit = name == implicitFunction || (alternateFunction && name == alternateFunction);
    }
  }
  if (!implicit) return false;
  SendMessageW(value, BM_CLICK, 0, 0);
  componentDialog.initial = ComponentDialogFingerprint(dialog);
  return SendMessageW(value, BM_GETCHECK, 0, 0) == BST_CHECKED;
}

static int FindTriggerPlacedUnit(HWND list, int count, const std::wstring &requested) {
  const auto typeEnd = requested.find(L'\t');
  const auto nameEnd = typeEnd == std::wstring::npos ? typeEnd : requested.find(L'\t', typeEnd + 1);
  const auto ownerEnd = nameEnd == std::wstring::npos ? nameEnd : requested.find(L'\t', nameEnd + 1);
  const auto header = reinterpret_cast<HWND>(SendMessageW(list, LVM_GETHEADER, 0, 0));
  if (typeEnd == 0 || ownerEnd == std::wstring::npos || requested.find(L'\t', ownerEnd + 1) != std::wstring::npos ||
      !header || SendMessageW(header, HDM_GETITEMCOUNT, 0, 0) != 4) return -1;
  const auto type = requested.substr(0, typeEnd);
  const auto name = requested.substr(typeEnd + 1, nameEnd - typeEnd - 1);
  const auto owner = requested.substr(nameEnd + 1, ownerEnd - nameEnd - 1);
  const auto position = requested.substr(ownerEnd + 1);
  if (owner.size() < 3 || owner.front() != L'(' || owner.back() != L')' || position.empty()) return -1;
  const auto label = (name.empty() ? type : name) + L" " + position;
  int match = -1, matchingLabels = 0;
  for (int row = 0; row < count; ++row) {
    const auto rowType = Cell(list, row, 0), rowName = Cell(list, row, 1), rowPosition = Cell(list, row, 3);
    if ((rowName.empty() ? rowType : rowName) + L" " + rowPosition != label) continue;
    ++matchingLabels;
    if (rowType == type && rowName == name && rowPosition == position && Cell(list, row, 2).rfind(owner, 0) == 0)
      match = row;
  }
  // The graph uses the displayed unit label. It must identify this exact row during history readback.
  return match >= 0 && matchingLabels != 1 ? -2 : match;
}

static LRESULT CALLBACK ComponentInput(int code, WPARAM wp, LPARAM lp) {
  if (code >= 0 && wp == PM_REMOVE) {
    auto message = reinterpret_cast<MSG *>(lp);
    auto m = message->message;
    if (m == WM_CHAR || m == WM_KEYDOWN || m == WM_LBUTTONDOWN || m == WM_LBUTTONDBLCLK ||
        (componentDialog.mode == L"settings.region_shapes" && (m == WM_RBUTTONDOWN || m == WM_MOUSEWHEEL))) {
      HWND dialog = ComponentDialogWindow();
      if (dialog && (message->hwnd == dialog || IsChild(dialog, message->hwnd)))
        componentDialog.manual = true;
      // The original undo warning is a thread-owned top-level window without
      // an owner. Never race a human interacting with that warning.
      if (componentDialog.mode == L"terrain.heightfield" && componentDialog.heightCommitSubmitted) {
        HWND top = GetAncestor(message->hwnd, GA_ROOT);
        if (top && Text(top) == L"Warning" &&
            std::find(componentDialog.before.begin(), componentDialog.before.end(), top) ==
                componentDialog.before.end())
          componentDialog.manual = true;
      }
    }
  }
  return CallNextHookEx(componentDialog.input, code, wp, lp);
}
static void ComponentFinish() {
  if (componentDialog.timer)
    KillTimer(componentDialog.timerOwner, componentDialog.timer);
  componentDialog.timer = 0;
  if (componentDialog.triggerEndpoint) {
    RemovePropW(componentDialog.root, ComponentTriggerEndpointProperty().c_str());
    RemoveWindowSubclass(componentDialog.triggerEndpoint, ComponentTriggerDispatch,
                         reinterpret_cast<UINT_PTR>(componentDialog.root));
    componentDialog.triggerEndpoint = nullptr;
  }
  if (componentDialog.input)
    UnhookWindowsHookEx(componentDialog.input);
  componentDialog.input = nullptr;
  if (componentDialog.source != INVALID_HANDLE_VALUE)
    CloseHandle(componentDialog.source);
  componentDialog.source = INVALID_HANDLE_VALUE;
  if (componentDialog.localeSource != INVALID_HANDLE_VALUE)
    CloseHandle(componentDialog.localeSource);
  componentDialog.localeSource = INVALID_HANDLE_VALUE;
  for (auto file : componentDialog.importSources)
    CloseHandle(file);
  componentDialog.importSources.clear();
  componentDialog.importNames.clear();
  componentDialog.importPrefix.clear();
  componentDialog.importReplacePending = false;
  componentDialog.deferred = false;
  componentDialog.historyReplay = false;
  componentDialog.historyCommand = 0;
  componentDialog.literalBinding = false;
  componentDialog.presetBinding = false;
  componentDialog.textBinding = false;
  componentDialog.textLiteralRead = false;
  componentDialog.exposeTriggerEndpoint = false;
  componentDialog.conditionSelection.clear();
  componentDialog.conditionSnapshot.clear();
  componentDialog.parameterFingerprint.clear();
  componentDialog.parameterSelection.clear();
  componentDialog.parameterLaunch = nullptr;
  componentDialog.heightCommitSubmitted = false;
  componentDialog.active = nullptr;
  componentDialog.parent = nullptr;
  componentDialog.transition = 0;
}
static HWND ComponentSelectedParameter(HWND root, const std::wstring &expected, const std::wstring &selection) {
  const HWND rootTree = Control(root, 28, L"SysTreeView32");
  const HWND detail = TriggerControlTree(root, 134), parameters = TriggerControlTree(root, 468);
  if (!rootTree || !detail || !parameters) return nullptr;
  const auto left = ModuleTree(rootTree), middle = ModuleTree(detail), right = ModuleTree(parameters);
  if (left.hash.empty() || middle.hash.empty() || right.hash.empty() ||
      expected != left.hash + L":" + middle.hash + L":" + right.hash) return nullptr;
  const auto caret = [](HWND tree) {
    return static_cast<uintptr_t>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0));
  };
  const auto trigger = caret(rootTree), item = caret(detail), param = caret(parameters);
  if (!trigger || !item || !param ||
      selection != std::to_wstring(trigger) + L":" + std::to_wstring(item) + L":" + std::to_wstring(param))
    return nullptr;
  return parameters;
}

static void CALLBACK ComponentInitial(HWND, UINT, UINT_PTR timer, DWORD) {
  if (componentDialog.parameterLaunch) {
    // Open the original modal after the bridge request has returned. A
    // synchronous notification inside that request can delay the owned
    // modal endpoint from becoming reachable in a cold Editor.
    if (!timer || timer != componentDialog.timer) return;
    const auto root = componentDialog.root, tree = componentDialog.parameterLaunch;
    componentDialog.parameterLaunch = nullptr;
    if (componentDialog.manual || !IsWindowEnabled(root) || GetActiveWindow() != root || GetFocus() != tree ||
        GetTickCount64() > componentDialog.expires ||
        ComponentSelectedParameter(root, componentDialog.parameterFingerprint, componentDialog.parameterSelection) != tree) {
      ComponentFinish();
      return;
    }
    const auto parent = GetParent(tree);
    const auto control = GetDlgCtrlID(tree);
    if ((parent != root && !IsChild(root, parent)) || (control != 468 && control != 774)) {
      ComponentFinish();
      return;
    }
    NMHDR activation{tree, UINT_PTR(control), NM_DBLCLK};
    SendMessageW(parent, WM_NOTIFY, control, reinterpret_cast<LPARAM>(&activation));
    return;
  }
  if (componentDialog.mode == L"terrain.heightfield" && componentDialog.heightCommitSubmitted &&
      !componentDialog.manual && componentDialog.active && IsWindow(componentDialog.active) &&
      !IsWindowEnabled(componentDialog.active)) {
    HWND found = nullptr, yes = nullptr;
    bool ambiguous = false;
    for (HWND h : Roots()) {
      if (!IsWindowVisible(h) || Class(h) != L"#32770" || Text(h) != L"Warning" ||
          std::find(componentDialog.before.begin(), componentDialog.before.end(), h) !=
              componentDialog.before.end())
        continue;
      HWND y = GetDlgItem(h, IDYES), n = GetDlgItem(h, IDNO);
      bool message = false;
      for (HWND child : Children(h))
        if (Class(child) == L"Static" &&
            Text(child) ==
                L"This operation cannot be undone, and all existing undo information will be cleared.  Continue?")
          message = true;
      if (y && n && Clean(Text(y)) == L"Yes" && Clean(Text(n)) == L"No" && message &&
          IsWindowEnabled(y)) {
        if (found) {
          ambiguous = true;
          break;
        }
        found = h;
        yes = y;
      }
    }
    if (found && !ambiguous) {
      componentDialog.heightCommitSubmitted = false; // Single submission; never repeat Yes.
      PostMessageW(found, WM_COMMAND, MAKEWPARAM(IDYES, BN_CLICKED), reinterpret_cast<LPARAM>(yes));
      return;
    }
  }
  HWND dialog = ComponentDialogWindow();
  if (!dialog) {
    if (componentDialog.deferred &&
        (componentDialog.opened || GetTickCount64() > componentDialog.expires))
      ComponentFinish();
    return;
  }
  componentDialog.opened = true;
  ResolveComponentTriggerEndpoint(dialog);
  if (!componentDialog.active) {
    componentDialog.active = dialog;
    if (componentDialog.mode == L"settings.player") {
      // List activation updates the rest of the original pane after dispatch.
      if (!componentDialog.manual && !SelectPlayerSettingsRow(dialog, componentDialog.playerRow))
        componentDialog.manual = true;
    } else if (componentDialog.mode == L"settings.region") {
      if (!componentDialog.manual) SelectRegionPropertyTab(dialog, 1);
      auto shapes = CurrentRegionShape(dialog, componentDialog.placementName);
      if (!CurrentRegionFieldCount(shapes) || componentDialog.manual || !SelectRegionRow(shapes, 0))
        componentDialog.initial = ComponentDialogFingerprint(dialog);
    } else if (componentDialog.mode == L"settings.region_shapes" && componentDialog.regionShapeRow >= 0) {
      if (!componentDialog.manual) SelectRegionPropertyTab(dialog, 1);
      auto shapes = CurrentRegionShape(dialog, componentDialog.placementName);
      const auto count = shapes ? SendMessageW(shapes, LVM_GETITEMCOUNT, 0, 0) : 0;
      if (componentDialog.regionShapeRow >= count || componentDialog.manual ||
          !SelectRegionRow(shapes, componentDialog.regionShapeRow))
        componentDialog.initial = ComponentDialogFingerprint(dialog);
    } else if (componentDialog.mode == L"settings.region_name") {
      if (!componentDialog.manual) SelectRegionPropertyTab(dialog, 0);
    } else {
      if (componentDialog.mode == L"settings.region_shapes" && !componentDialog.manual) SelectRegionPropertyTab(dialog, 1);
      componentDialog.initial = ComponentDialogFingerprint(dialog);
    }
  } else if (componentDialog.active != dialog) {
    if (componentDialog.transition == 1 && ComponentDescendant(dialog, componentDialog.active) &&
        std::find(componentDialog.childBefore.begin(), componentDialog.childBefore.end(), dialog) ==
            componentDialog.childBefore.end()) {
      componentDialog.parent = componentDialog.active;
    } else if (componentDialog.transition == 2 && dialog == componentDialog.parent) {
      componentDialog.parent = nullptr;
    } else
      return; // Never adopt a manually opened or unrelated replacement modal.
    componentDialog.active = dialog;
    componentDialog.initial = ComponentDialogFingerprint(dialog);
    componentDialog.transition = 0;
  }
  if (componentDialog.mode == L"settings.player" && componentDialog.initial.empty() &&
      !componentDialog.manual && PlayerSettingsControl(dialog, componentDialog.playerRow))
    componentDialog.initial = ComponentDialogFingerprint(dialog);
  if (componentDialog.mode == L"settings.region" && componentDialog.initial.empty() &&
      (++componentDialog.regionReadyPolls >= 20 ||
       !CurrentRegionEdits(dialog, componentDialog.placementName).empty()))
    componentDialog.initial = ComponentDialogFingerprint(dialog);
  if (componentDialog.mode == L"settings.region_shapes" && componentDialog.initial.empty()) {
    auto shapes = CurrentRegionShape(dialog, componentDialog.placementName);
    const auto row = componentDialog.regionShapeRow;
    if (++componentDialog.regionReadyPolls >= 20 || componentDialog.manual ||
        (shapes && row >= 0 && RegionRowSelected(shapes, row) && RegionPolarityControl(dialog) &&
         !RegionGeometryEdits(dialog, Cell(shapes, row, 0) == L"Circle" ? 3 : 4).empty()))
      componentDialog.initial = ComponentDialogFingerprint(dialog);
  }
  if (componentDialog.mode == L"settings.region_name" && componentDialog.initial.empty() &&
      (RegionNameEdit(dialog) || componentDialog.manual || ++componentDialog.regionReadyPolls >= 20))
    componentDialog.initial = ComponentDialogFingerprint(dialog);
  if (!componentDialog.deferred) {
    KillTimer(componentDialog.timerOwner, componentDialog.timer);
    componentDialog.timer = 0;
  }
}
static bool ComponentOwned(LiveDataRequest *b, HWND root) {
  return componentDialog.input && componentDialog.root == root && b->token[0] &&
         componentDialog.token == b->token && componentDialog.active &&
         ComponentDialogWindow() == componentDialog.active;
}
struct ComponentLocale {
  HTREEITEM item;
  std::wstring code;
  unsigned checked;
  bool available;
};
static bool CurrentLocaleConfigure(HWND dialog, HWND tree, const std::vector<ComponentLocale>& locales,
                                   const std::wstring& requested);
static bool CurrentMapOptionsConfigure(HWND dialog, const std::wstring& requested);
static std::vector<ComponentLocale> ComponentLocales(HWND dialog) {
  HWND tree = Control(dialog, 14, L"SysTreeView32");
  std::vector<ComponentLocale> result;
  if (!tree || SendMessageW(tree, TVM_GETCOUNT, 0, 0) > 32)
    return result;
  auto item = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  while (item && result.size() < 32) {
    wchar_t text[256]{};
    TVITEMW value{};
    value.mask = TVIF_TEXT | TVIF_STATE;
    value.stateMask = TVIS_STATEIMAGEMASK;
    value.hItem = item;
    value.pszText = text;
    value.cchTextMax = 256;
    if (!SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&value)))
      return {};
    std::wstring name = text;
    auto p = name.rfind(L'<');
    if (p == std::wstring::npos || name.size() < p + 6 || name[p + 5] != L'>' ||
        (name.substr(p + 6) != L"" && name.substr(p + 6) != L" (Not Found)"))
      return {};
    auto code = name.substr(p + 1, 4);
    if (std::any_of(result.begin(), result.end(),
                    [&](const ComponentLocale &entry) { return entry.code == code; }))
      return {};
    result.push_back({item, code, (value.state & TVIS_STATEIMAGEMASK) >> 12, name.size() == p + 6});
    item = reinterpret_cast<HTREEITEM>(
        SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(item)));
  }
  if (item || result.size() != SendMessageW(tree, TVM_GETCOUNT, 0, 0))
    return {};
  return result;
}
#include "import_dialog.inc"

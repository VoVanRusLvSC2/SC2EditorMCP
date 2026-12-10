// Owned original component dialogs. Paths belong to tool storage, never map archives.
#include <bcrypt.h>
#pragma comment(lib, "bcrypt.lib")
struct ComponentDialogState {
  HWND root = nullptr;
  HWND active = nullptr, parent = nullptr;
  std::wstring token, mode, path, chosenPath, locale, initial, importPrefix, placementName;
  std::wstring regionListFingerprint, renameTarget, layoutName;
  std::wstring conditionSelection, conditionSnapshot;
  std::wstring parameterFingerprint, parameterSelection;
  std::wstring cutsceneScene, cutsceneTimeline;
  HWND parameterLaunch = nullptr;
  std::vector<std::wstring> importNames;
  std::vector<HANDLE> importSources;
  std::vector<HWND> before;
  HHOOK input = nullptr;
  HWND timerOwner = nullptr, triggerEndpoint = nullptr;
  UINT_PTR timer = 0;
  bool manual = false;
  bool historyReplay = false;
  UINT historyCommand = 0;
  bool settingsConfigured = false;
  bool literalBinding = false;
  bool presetBinding = false;
  bool textBinding = false;
  bool textLiteralRead = false;
  bool exposeTriggerEndpoint = false;
  int playerRow = -1;
  int regionShapeRow = -1;
  unsigned regionReadyPolls = 0;
  bool heightCommitSubmitted = false;
  bool importReplacePending = false;
  bool deferred = false, opened = false;
  bool fileSubmitted = false;
  int transition = 0; // 1: our Browse child; 2: return from our submitted/cancelled child.
  std::vector<HWND> childBefore;
  ULONGLONG expires = 0;
  HANDLE source = INVALID_HANDLE_VALUE;
  HANDLE localeSource = INVALID_HANDLE_VALUE;
};
static ComponentDialogState componentDialog;
struct ComponentMemberReceipt { HWND root; std::wstring title, name, initialLabel, initialGrammar; bool named; };
static std::map<std::wstring, ComponentMemberReceipt> componentMemberReceipts;
static std::wstring ComponentMemberMarker(const wchar_t *token) {
  const std::wstring id = token;
  if (id.size() != 36 || std::any_of(id.begin(), id.end(), [](wchar_t c) {
    return !(c >= L'0' && c <= L'9') && !(c >= L'a' && c <= L'f') && c != L'-';
  })) return L"";
  return L"SC2EditorToolkit.TriggerMember.Completed." + id;
}
// Function definitions insert a Parameter radio and shift all subsequent IDs.
// The semantic source must match its original visible caption, never an index.
static HWND TriggerSourceButton(HWND dialog, const std::wstring &source) {
  const wchar_t *label = source == L"function" ? L"Function" : source == L"preset" ? L"Preset"
                        : source == L"parameter" ? L"Parameter" : source == L"variable" ? L"Variable"
                        : source == L"value" ? L"Value" : nullptr;
  if (!label) return nullptr;
  HWND match = nullptr;
  for (HWND h : Children(dialog)) if (Class(h) == L"Button" && IsWindowVisible(h) && Clean(Text(h)) == label) {
    if (match) return nullptr;
    match = h;
  }
  return match;
}
struct ComponentCommand {
  const wchar_t *mode, *module, *command;
  bool deferred;
};
static std::wstring UiSelectedLayout(HWND tree);

static bool LayoutComponentName(const std::wstring &name) {
  return !name.empty() && name.size() <= 80 && !(name.front() >= L'0' && name.front() <= L'9') &&
      std::all_of(name.begin(), name.end(), [](wchar_t c) {
        return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') ||
               (c >= L'0' && c <= L'9') || c == L'_';
      });
}
static bool TriggerPickerMode(const std::wstring &mode) {
  return mode == L"trigger.action" || mode == L"trigger.event" || mode == L"trigger.condition";
}
struct TriggerMemberPane { int id; const wchar_t *group; };
static TriggerMemberPane ComponentTriggerMemberPane(const std::wstring &mode) {
  if (mode == L"trigger.local") return {134, L"Local Variables"};
  if (mode == L"trigger.parameter") return {134, L"Parameters"};
  if (mode == L"trigger.preset_value") return {234, L"Values"};
  if (mode == L"trigger.record_field") return {274, L"Variables"};
  return {0, nullptr};
}
static std::wstring SelectedCondition(HWND dialog) {
  HWND list = Control(dialog, 147, L"SysListView32");
  if (!list || SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1) return L"";
  int row = int(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED));
  if (row < 0) return L"";
  return Cell(list, row, 0) + L"\x1e" + Cell(list, row, 1) + L"\x1e" + Cell(list, row, 2);
}
static bool CurrentTriggerAuthoringMode(const std::wstring &mode) {
  return TriggerPickerMode(mode) || mode == L"trigger.real" || mode == L"trigger.choice_literal" ||
         mode == L"trigger.choice_preset" || mode == L"trigger.choice" || mode == L"trigger.declaration" ||
         mode == L"trigger.choice_text" || mode == L"trigger.choice_text_read" ||
         ComponentTriggerMemberPane(mode).id != 0;
}
static bool RegionSettingsMode(const std::wstring &mode) {
  return mode == L"settings.region" || mode == L"settings.region_shapes" || mode == L"settings.region_name";
}
static bool DataAddMode(const std::wstring &mode) {
  return mode == L"data.unit_add" || mode == L"data.effect_add" ||
         mode == L"data.ability_add" || mode == L"data.actor_add";
}
static const wchar_t* DataAddDisplay(const std::wstring &mode) {
  return mode == L"data.ability_add" ? L"Ability" : mode == L"data.actor_add" ? L"Actor"
       : mode == L"data.effect_add" ? L"Effect" : L"Unit";
}
static const wchar_t* DataAddViewError(const std::wstring &mode) {
  return mode == L"data.unit_add" ? L"LIVE_DATA_UNIT_ADD_ID_OR_VIEW_UNAVAILABLE"
       : mode == L"data.effect_add" ? L"LIVE_DATA_EFFECT_ADD_ID_OR_VIEW_UNAVAILABLE"
       : L"LIVE_DATA_TYPED_ADD_ID_OR_VIEW_UNAVAILABLE";
}
static bool SettingsDialogMode(const std::wstring &mode) {
  return mode == L"settings.options" || mode == L"settings.player" || mode == L"settings.variants" ||
         RegionSettingsMode(mode) || mode == L"settings.camera" || DataAddMode(mode);
}
static const wchar_t* SettingsDialogTitle(const std::wstring &mode) {
  return mode == L"settings.player" ? L"Player Properties"
       : mode == L"settings.variants" ? L"Game Variants"
       : RegionSettingsMode(mode) ? L"Region Properties"
       : mode == L"settings.camera" ? L"Camera Properties"
       : mode == L"data.effect_add" ? L"Effect Properties"
       : mode == L"data.ability_add" ? L"Ability Properties"
       : mode == L"data.actor_add" ? L"Actor Properties"
       : mode == L"data.unit_add" ? L"Unit Properties" : L"Map Properties";
}
static const wchar_t *TriggerPickerTitle(const std::wstring &mode) {
  return mode == L"trigger.condition" ? L"Configure Condition"
         : mode == L"trigger.event"   ? L"Event"
                                      : L"Action";
}
static HWND TriggerPickerList(HWND dialog, const std::wstring &mode) {
  return Control(dialog, mode == L"trigger.condition" ? 147 : 20, L"SysListView32");
}
static void ReadNativeTriggerChoices(LiveDataRequest *request, HWND list, int count, long offset,
                                     const wchar_t *filter) {
  const auto lower = [](std::wstring text) {
    for (auto &character : text) character = towlower(character);
    return text;
  };
  const auto query = lower(filter);
  const auto matches = [&](const std::wstring &text) { return lower(text).find(query) != std::wstring::npos; };
  std::wstring rows;
  int total = query.empty() ? count : 0, returned = 0;
  bool pageFull = false;
  for (int row = query.empty() ? int(offset) : 0; row < count; ++row) {
    const auto name = Cell(list, row, 0), category = Cell(list, row, 1), origin = Cell(list, row, 2);
    if (!query.empty() && !matches(name) && !matches(category) && !matches(origin)) continue;
    if (!query.empty() && total++ < offset) continue;
    if (pageFull) continue;
    const auto entry = L"{\"name\":" + Quote(name) + L",\"category\":" + Quote(category) +
                       L",\"origin\":" + Quote(origin) + L"}";
    if (rows.size() + entry.size() > 24000 || returned == 32) {
      if (!returned) { Fail(request, L"LIVE_TRIGGER_PICKER_ENTRY_TOO_LARGE"); return; }
      if (query.empty()) break;
      pageFull = true;
      continue;
    }
    if (returned++) rows += L",";
    rows += entry;
  }
  Result(request, L"{\"items\":[" + rows + L"],\"total\":" + std::to_wstring(total) +
                 L",\"nextOffset\":" + (offset + returned < total ? std::to_wstring(offset + returned) : L"null") + L"}");
}
static void ReadTriggerPickerChoices(LiveDataRequest *request, HWND list) {
  wchar_t *end = nullptr;
  const long offset = wcstol(request->unit, &end, 10);
  if (!request->unit[0] || !end || *end || offset < 0 || offset > 10000) {
    Fail(request, L"LIVE_TRIGGER_PICKER_OFFSET_INVALID"); return;
  }
  const int count = list ? int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0)) : -1;
  HWND header = list ? reinterpret_cast<HWND>(SendMessageW(list, LVM_GETHEADER, 0, 0)) : nullptr;
  if (count < 0 || count > 10000 || !header || SendMessageW(header, HDM_GETITEMCOUNT, 0, 0) < 3) {
    Fail(request, L"LIVE_TRIGGER_ACTION_LIST_UNAVAILABLE"); return;
  }
  ReadNativeTriggerChoices(request, list, count, offset, request->value);
}
static const ComponentCommand *ComponentCommandFor(const std::wstring &mode) {
  static const ComponentCommand commands[] = {
      {L"library.export", L"Triggers", L"Export Library...", false},
      {L"library.import", L"Triggers", L"Import Library...", false},
      {L"cutscene.export", L"Cutscenes", L"Export Cutscene...", true},
      {L"trigger.action", L"Triggers", L"New Action", true},
      {L"trigger.event", L"Triggers", L"New Event", true},
      {L"trigger.condition", L"Triggers", L"New Condition", true},
      {L"trigger.real", L"Triggers", L"", true},
      {L"trigger.choice", L"Triggers", L"", true},
      {L"trigger.declaration", L"Triggers", L"", true},
      {L"trigger.local", L"Triggers", L"New Variable", true},
      {L"trigger.parameter", L"Triggers", L"New Parameter", true},
      {L"trigger.preset_value", L"Triggers", L"New Preset Value", true},
      {L"trigger.record_field", L"Triggers", L"New Variable", true},
      {L"layout.add", L"UI", L"Add Layout...", true},
      {L"layout.rename", L"UI", L"Rename Layout...", true},
      {L"terrain.heightfield", L"Terrain", L"Modify Height Field...", true},
      {L"settings.options", L"Terrain", L"Map Options...", true},
      {L"settings.player", L"Terrain", L"Player Properties...", true},
      {L"settings.variants", L"Terrain", L"Game Variants...", true},
      {L"settings.region", L"Terrain", L"Modify Properties...", true},
      {L"settings.region_shapes", L"Terrain", L"Modify Properties...", true},
      {L"settings.region_name", L"Terrain", L"Modify Properties...", true},
      {L"settings.camera", L"Terrain", L"Modify Properties...", true},
      {L"data.unit_add", L"Data", L"Add Unit...", true},
      {L"data.effect_add", L"Data", L"Add Effect...", true},
      {L"data.ability_add", L"Data", L"Add Ability...", true},
      {L"data.actor_add", L"Data", L"Add Actor...", true},
      {L"import.files", L"Import", L"Import Files...", true},
      {L"locale.export", L"Text", L"Export Locales...", true},
      {L"locale.import", L"Text", L"Import Locales...", true},
  };
  for (const auto &command : commands)
    if (mode == command.mode)
      return &command;
  return nullptr;
}

static HANDLE ComponentImportSource(const std::wstring &path, const std::wstring &expected,
                                    DWORD limit = 1024 * 1024) {
  if (expected.size() != 64)
    return INVALID_HANDLE_VALUE;
  HANDLE file = CreateFileW(LiveFilePath(path).c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
                            OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (file == INVALID_HANDLE_VALUE)
    return file;
  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(file, &info) ||
      (info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) ||
      info.nFileSizeHigh || !info.nFileSizeLow || info.nFileSizeLow > limit) {
    CloseHandle(file);
    return INVALID_HANDLE_VALUE;
  }
  std::vector<BYTE> bytes(info.nFileSizeLow);
  DWORD read = 0;
  if (!ReadFile(file, bytes.data(), DWORD(bytes.size()), &read, nullptr) || read != bytes.size()) {
    CloseHandle(file);
    return INVALID_HANDLE_VALUE;
  }
  BCRYPT_ALG_HANDLE algorithm = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  BYTE digest[32]{};
  bool ok = BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) >= 0 &&
            BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0) >= 0 &&
            BCryptHashData(hash, bytes.data(), ULONG(bytes.size()), 0) >= 0 &&
            BCryptFinishHash(hash, digest, 32, 0) >= 0;
  if (hash)
    BCryptDestroyHash(hash);
  if (algorithm)
    BCryptCloseAlgorithmProvider(algorithm, 0);
  std::wstring actual;
  const wchar_t *hex = L"0123456789abcdef";
  for (BYTE value : digest) {
    actual += hex[value >> 4];
    actual += hex[value & 15];
  }
  if (!ok || actual != expected) {
    CloseHandle(file);
    return INVALID_HANDLE_VALUE;
  }
  return file; // Denies writes/deletion until the native import command returns.
}

static std::wstring ComponentLibraryPath(const wchar_t *token, const wchar_t *suffix = L".SC2Lib") {
  std::wstring id = token;
  if (id.size() != 36 || std::any_of(id.begin(), id.end(), [](wchar_t c) {
        return !(c >= L'0' && c <= L'9') && !(c >= L'a' && c <= L'f') && c != L'-';
      }))
    return L"";
  const auto directory = LiveComponentDirectory();
  if (directory.empty())
    return L"";
  if (!LiveEnsureTransferDirectory(directory))
    return L"";
  return directory + L"\\" + id + suffix;
}

static bool ComponentDescendant(HWND child, HWND parent) {
  HWND owner = GetWindow(child, GW_OWNER);
  for (int i = 0; owner && i < 16; i++, owner = GetWindow(owner, GW_OWNER))
    if (owner == parent)
      return true;
  return false;
}

static bool ImportParent(HWND root, HWND dialog) {
  return Class(dialog) == L"#32770" && Text(dialog) == L"Import Files" &&
         GetWindow(dialog, GW_OWNER) == root && Control(dialog, 13, L"Edit") &&
         Control(dialog, 14, L"Button") && Control(dialog, 15, L"SysTreeView32");
}

static HWND PlayerSettingsList(HWND dialog) {
  HWND list = Control(dialog, 15, L"SysListView32"), tabs = Control(dialog, 13, L"SysTabControl32");
  if (Text(dialog) != L"Player Properties" || !list || !tabs ||
      !IsWindowVisible(list) || SendMessageW(tabs, TCM_GETCURSEL, 0, 0) != 0 ||
      SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) != 16) return nullptr;
  return list;
}

static bool SelectPlayerSettingsRow(HWND dialog, int row) {
  HWND list = PlayerSettingsList(dialog);
  if (!list || row < 1 || row > 14) return false;
  for (int candidate = 0; candidate <= 15; candidate++)
    if (Cell(list, candidate, 0) != std::to_wstring(candidate)) return false;
  if (!PlacementSelectListRow(list, row)) return false;
  NMITEMACTIVATE selection{};
  selection.hdr = {list, 15, NM_CLICK};
  selection.iItem = row;
  selection.uNewState = LVIS_SELECTED | LVIS_FOCUSED;
  SendMessageW(dialog, WM_NOTIFY, 15, reinterpret_cast<LPARAM>(&selection));
  return true;
}

static HWND PlayerSettingsControl(HWND dialog, int row, int id = 19) {
  HWND list = PlayerSettingsList(dialog), combo = Control(dialog, id, L"ComboBox");
  if (!list || !combo || row < 1 || row > 14 || !IsWindowEnabled(combo) || !IsWindowVisible(combo) ||
      SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 ||
      SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED) != row ||
      Cell(list, row, 0) != std::to_wstring(row)) return nullptr;
  return combo;
}

struct PlayerChoiceField { int id, column; };
static constexpr PlayerChoiceField kPlayerChoices[]{{19, 4}, {17, 2}, {18, 3}, {21, 5}};

static bool PlayerChoiceCellMatches(int controlId, const std::wstring &cell, const std::wstring &choice) {
  // The list paints concrete colors as swatches and has no text for those cells.
  return cell == choice || (controlId == 17 && cell.empty() && choice != L"(Any)" && !choice.empty());
}

static std::vector<std::wstring> PlayerChoiceLabels(HWND combo) {
  if (!combo) return {};
  const auto style = GetWindowLongPtrW(combo, GWL_STYLE);
  if ((style & (CBS_OWNERDRAWFIXED | CBS_OWNERDRAWVARIABLE)) && !(style & CBS_HASSTRINGS)) return {};
  const auto entries = SendMessageW(combo, CB_GETCOUNT, 0, 0);
  if (entries < 1 || entries > 128) return {};
  std::vector<std::wstring> labels;
  size_t characters = 0;
  for (int entry = 0; entry < entries; ++entry) {
    wchar_t label[128]{};
    const auto length = SendMessageW(combo, CB_GETLBTEXTLEN, entry, 0);
    if (length <= 0 || length >= _countof(label) || (characters += length) > 4096 ||
        SendMessageW(combo, CB_GETLBTEXT, entry, reinterpret_cast<LPARAM>(label)) != length) return {};
    labels.emplace_back(label);
  }
  return labels;
}

static int PlayerChoiceIndex(HWND combo, const std::wstring &before, const std::wstring &value) {
  const auto labels = PlayerChoiceLabels(combo);
  const auto selected = combo ? SendMessageW(combo, CB_GETCURSEL, 0, 0) : CB_ERR;
  if (selected < 0 || static_cast<size_t>(selected) >= labels.size() ||
      !PlayerChoiceCellMatches(GetDlgCtrlID(combo), before, labels[selected]) ||
      std::count(labels.begin(), labels.end(), value) != 1) return -1;
  return static_cast<int>(std::find(labels.begin(), labels.end(), value) - labels.begin());
}

static bool ConfigurePlayerSettings(HWND dialog, int row, const std::wstring &packet, std::wstring &error) {
  constexpr auto fields = std::size(kPlayerChoices);
  std::wstring desired[fields];
  const bool legacy = packet.find(L'|') == std::wstring::npos;
  size_t offset = 0;
  std::optional<std::wstring> name;
  for (size_t index = 0; index < (legacy ? 1 : fields); ++index) {
    auto separator = packet.find(L'|', offset);
    if (!legacy && index + 1 < fields && separator == std::wstring::npos) return false;
    desired[index] = packet.substr(offset, separator == std::wstring::npos ? separator : separator - offset);
    if (index + 1 == fields && separator != std::wstring::npos) name = packet.substr(separator + 1);
    offset = separator + 1;
  }
  if (!desired[0].empty() && desired[0] != L"User" && desired[0] != L"Computer") return false;
  auto list = PlayerSettingsList(dialog);
  if (!list) return false;
  HWND nameEdit = name ? Control(dialog, 16, L"RichEdit20W") : nullptr;
  if (name && (name->size() > 80 || std::any_of(name->begin(), name->end(), [](wchar_t c) { return c < 32 || c == L'|'; }) ||
      !nameEdit || !IsWindowVisible(nameEdit) || !IsWindowEnabled(nameEdit) ||
      (GetWindowLongPtrW(nameEdit, GWL_STYLE) & ES_READONLY))) {
    error = L"LIVE_SETTINGS_PLAYER_NAME_UNAVAILABLE";
    return false;
  }
  for (size_t index = 0; index < fields; ++index) {
    const auto &field = kPlayerChoices[index];
    if (!desired[index].empty() && PlayerChoiceIndex(PlayerSettingsControl(dialog, row, field.id),
        Cell(list, row, field.column), desired[index]) < 0) {
      error = L"LIVE_SETTINGS_PLAYER_CHOICE_STALE_" + std::to_wstring(field.id);
      return false;
    }
  }
  bool changed = false;
  for (size_t index = 0; index < fields; ++index) {
    const auto &field = kPlayerChoices[index];
    if (desired[index].empty() || Cell(list, row, field.column) == desired[index]) continue;
    auto combo = PlayerSettingsControl(dialog, row, field.id);
    const auto choice = PlayerChoiceIndex(combo, Cell(list, row, field.column), desired[index]);
    if (choice < 0 || SendMessageW(combo, CB_SETCURSEL, choice, 0) != choice) {
      error = L"LIVE_SETTINGS_PLAYER_SELECTION_UNCONFIRMED_" + std::to_wstring(field.id);
      return false;
    }
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(field.id, CBN_SELCHANGE), reinterpret_cast<LPARAM>(combo));
    if (SendMessageW(combo, CB_GETCURSEL, 0, 0) != choice ||
        !PlayerChoiceCellMatches(field.id, Cell(list, row, field.column), desired[index])) {
      error = L"LIVE_SETTINGS_PLAYER_READBACK_UNCONFIRMED_" + std::to_wstring(field.id);
      return false;
    }
    changed = true;
  }
  if (name && Cell(list, row, 1) != *name) {
    if (!SendMessageW(nameEdit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(name->c_str()))) {
      error = L"LIVE_SETTINGS_PLAYER_NAME_UNCONFIRMED";
      return false;
    }
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(16, EN_CHANGE), reinterpret_cast<LPARAM>(nameEdit));
    if (Text(nameEdit) != *name || Cell(list, row, 1) != *name) {
      error = L"LIVE_SETTINGS_PLAYER_NAME_UNCONFIRMED";
      return false;
    }
    changed = true;
  }
  return changed;
}

static HWND GameVariantsList(HWND dialog) {
  HWND list = Control(dialog, 16, L"SysListView32"), tabs = Control(dialog, 13, L"SysTabControl32");
  HWND defaults = Control(dialog, 21, L"Button");
  if (Text(dialog) != L"Game Variants" || !list || !tabs || !defaults ||
      Clean(Text(defaults)) != L"Use Default Variants" || !IsWindowVisible(list) ||
      SendMessageW(tabs, TCM_GETCURSEL, 0, 0) != 0) return nullptr;
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  return count >= 0 && count <= 16 ? list : nullptr;
}

static bool GameVariantCombo(int id) { return id == 14 || id == 30 || id == 33; }

static std::wstring ComponentComboChoice(HWND combo, bool includeDisabled = false) {
  if (!combo || !IsWindowVisible(combo) || (!includeDisabled && !IsWindowEnabled(combo))) return L"";
  const auto selection = SendMessageW(combo, CB_GETCURSEL, 0, 0);
  if (selection < 0 || selection >= SendMessageW(combo, CB_GETCOUNT, 0, 0)) return L"";
  wchar_t text[96]{};
  const auto length = SendMessageW(combo, CB_GETLBTEXTLEN, selection, 0);
  if (length <= 0 || length >= _countof(text) ||
      SendMessageW(combo, CB_GETLBTEXT, selection, reinterpret_cast<LPARAM>(text)) != length) return L"";
  return text;
}

static bool DataAddDialog(HWND dialog, const std::wstring &mode) {
  const auto disabled = Control(dialog, 13, L"ComboBox");
  const auto definesDefaults = Control(dialog, 18, L"Button");
  if (Text(dialog) != SettingsDialogTitle(mode) || !disabled || IsWindowEnabled(disabled) ||
      ComponentComboChoice(disabled, true) != DataAddDisplay(mode) ||
      !definesDefaults || SendMessageW(definesDefaults, BM_GETCHECK, 0, 0) != BST_UNCHECKED ||
      !Control(dialog, 14, L"RichEdit20W") || !Control(dialog, 15, L"Edit")) return false;
  const auto type = ComponentComboChoice(Control(dialog, 17, L"ComboBox"));
  const auto parent = ComponentComboChoice(Control(dialog, 19, L"ComboBox"), true);
  if (mode == L"data.ability_add") return type.rfind(L"CAbil", 0) == 0 && !parent.empty();
  if (mode == L"data.actor_add") return type.rfind(L"CActor", 0) == 0 && !parent.empty();
  if (mode == L"data.effect_add")
    return (type == L"CEffectAddTrackedUnit" && parent == L"CEffect") ||
           (type == L"CEffectDamage" && parent == L"CEffectDamage");
  return type == L"CUnit" && parent == L"CUnit";
}

static bool DataAddListReady(HWND root, const std::wstring &mode, const std::wstring &id) {
  auto list = Control(root, 1025, L"SysListView32");
  auto header = list ? ListView_GetHeader(list) : nullptr;
  wchar_t label[64]{};
  HDITEMW column{};
  column.mask = HDI_TEXT;
  column.pszText = label;
  column.cchTextMax = _countof(label);
  const std::wstring domain = DataAddDisplay(mode);
  if (id.empty() || !header || !SendMessageW(header, HDM_GETITEMW, 0, reinterpret_cast<LPARAM>(&column)) ||
      label != domain + L" Name" || Text(Control(root, 21, L"ComboBox")) != domain ||
      Text(Control(root, 19, L"ComboBox")) != L"All Data" || Text(Control(root, 18, L"Edit")) != id)
    return false;
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  if (count < 0 || count > 10000) return false;
  for (int row = 0; row < count; ++row) {
    const auto value = Cell(list, row, 0);
    if (value.size() < id.size()) continue;
    if (CompareStringOrdinal(value.c_str(), static_cast<int>(id.size()), id.c_str(), static_cast<int>(id.size()), TRUE) == CSTR_EQUAL &&
        (value.size() == id.size() || value.substr(id.size(), 2) == L" (")) return false;
  }
  return true;
}

static bool DataAddIdentity(const std::wstring &name, const std::wstring &id, const std::wstring &requestedId) {
  const auto latin = [](wchar_t c) { return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') || c == L'_'; };
  return !name.empty() && name.size() <= 48 &&
      std::none_of(name.begin(), name.end(), [](wchar_t c) { return c < L' '; }) &&
      !id.empty() && id == requestedId && id.size() <= 48 && latin(id[0]) &&
      std::all_of(id.begin(), id.end(), [&](wchar_t c) { return latin(c) || (c >= L'0' && c <= L'9'); });
}

static const wchar_t *ConfigureUnitAdd(HWND dialog, const std::wstring &requestedId, const std::wstring &value) {
  if (!DataAddDialog(dialog, L"data.unit_add")) return L"LIVE_DATA_UNIT_ADD_DIALOG_CHANGED";
  const auto first = value.find(L'|'), second = first == value.npos ? value.npos : value.find(L'|', first + 1);
  if (!first || second == value.npos || value.find(L'|', second + 1) != value.npos)
    return L"LIVE_DATA_UNIT_ADD_ARGUMENT_UNCONFIRMED";
  const auto name = value.substr(0, first), id = value.substr(first + 1, second - first - 1), race = value.substr(second + 1);
  if (!DataAddIdentity(name, id, requestedId) ||
      (race != L"Terran" && race != L"Protoss" && race != L"Zerg" && race != L"Neutral"))
    return L"LIVE_DATA_UNIT_ADD_ARGUMENT_UNCONFIRMED";
  const auto nameEdit = Control(dialog, 14, L"RichEdit20W"), idEdit = Control(dialog, 15, L"Edit");
  const auto combo = Control(dialog, 31, L"ComboBox");
  const auto raceCode = race == L"Terran" ? L"Terr" : race == L"Protoss" ? L"Prot" : race == L"Neutral" ? L"Neut" : L"Zerg";
  if (!combo || !IsWindowEnabled(combo) || !IsWindowEnabled(nameEdit) || !IsWindowEnabled(idEdit))
    return L"LIVE_DATA_UNIT_ADD_CONTROL_UNAVAILABLE";
  const auto selection = SendMessageW(combo, CB_FINDSTRINGEXACT, WPARAM(-1), reinterpret_cast<LPARAM>(raceCode));
  if (selection < 0 || SendMessageW(combo, CB_SETCURSEL, selection, 0) != selection)
    return L"LIVE_DATA_UNIT_ADD_RACE_SELECTION_UNAVAILABLE";
  SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(31, CBN_SELCHANGE), reinterpret_cast<LPARAM>(combo));
  SendMessageW(nameEdit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(name.c_str()));
  SendMessageW(idEdit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(id.c_str()));
  SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(15, EN_CHANGE), reinterpret_cast<LPARAM>(idEdit));
  if (!DataAddDialog(dialog, L"data.unit_add")) return L"LIVE_DATA_UNIT_ADD_TYPE_CHANGED";
  if (Text(nameEdit) != name) return L"LIVE_DATA_UNIT_ADD_NAME_READBACK_UNCONFIRMED";
  if (Text(idEdit) != id) return L"LIVE_DATA_UNIT_ADD_ID_READBACK_UNCONFIRMED";
  if (ComponentComboChoice(combo) != raceCode) return L"LIVE_DATA_UNIT_ADD_RACE_READBACK_UNCONFIRMED";
  return nullptr;
}

static const wchar_t *ConfigureTypedDataAdd(HWND dialog, const std::wstring &mode,
                                           const std::wstring &requestedId, const std::wstring &value) {
  const bool effect = mode == L"data.effect_add";
  const auto argumentError = effect ? L"LIVE_DATA_EFFECT_ADD_ARGUMENT_UNCONFIRMED" : L"LIVE_DATA_TYPED_ADD_ARGUMENT_UNCONFIRMED";
  if (!DataAddDialog(dialog, mode)) return effect ? L"LIVE_DATA_EFFECT_ADD_DIALOG_CHANGED" : L"LIVE_DATA_TYPED_ADD_DIALOG_CHANGED";
  const auto separator = value.find(L'|');
  if (separator == value.npos || value.find(L'|', separator + 1) != value.npos)
    return argumentError;
  const auto name = value.substr(0, separator), id = value.substr(separator + 1);
  if (!DataAddIdentity(name, id, requestedId)) return argumentError;
  const wchar_t *className = mode == L"data.ability_add" ? L"CAbilEffectTarget"
      : mode == L"data.actor_add" ? L"CActorModel" : L"CEffectDamage";
  const wchar_t *parentName = mode == L"data.actor_add" ? L"ModelAddition" : className;
  const auto type = Control(dialog, 17, L"ComboBox");
  const auto nameEdit = Control(dialog, 14, L"RichEdit20W"), idEdit = Control(dialog, 15, L"Edit");
  if (!type || !IsWindowEnabled(type) || !IsWindowEnabled(nameEdit) || !IsWindowEnabled(idEdit))
    return effect ? L"LIVE_DATA_EFFECT_ADD_CONTROL_UNAVAILABLE" : L"LIVE_DATA_TYPED_ADD_CONTROL_UNAVAILABLE";
  const auto selection = SendMessageW(type, CB_FINDSTRINGEXACT, WPARAM(-1), reinterpret_cast<LPARAM>(className));
  if (selection < 0 || SendMessageW(type, CB_SETCURSEL, selection, 0) != selection)
    return effect ? L"LIVE_DATA_EFFECT_ADD_TYPE_UNAVAILABLE" : L"LIVE_DATA_TYPED_ADD_TYPE_UNAVAILABLE";
  SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(17, CBN_SELCHANGE), reinterpret_cast<LPARAM>(type));
  SendMessageW(nameEdit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(name.c_str()));
  SendMessageW(idEdit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(id.c_str()));
  SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(15, EN_CHANGE), reinterpret_cast<LPARAM>(idEdit));
  if (!DataAddDialog(dialog, mode) || ComponentComboChoice(type) != className ||
      ComponentComboChoice(Control(dialog, 19, L"ComboBox"), true) != parentName)
    return effect ? L"LIVE_DATA_EFFECT_ADD_TYPE_CHANGED" : L"LIVE_DATA_TYPED_ADD_TYPE_CHANGED";
  if (Text(nameEdit) != name || Text(idEdit) != id)
    return effect ? L"LIVE_DATA_EFFECT_ADD_READBACK_UNCONFIRMED" : L"LIVE_DATA_TYPED_ADD_READBACK_UNCONFIRMED";
  return nullptr;
}

static bool ConfigureFirstCustomVariant(HWND dialog, const std::wstring &value) {
  HWND list = GameVariantsList(dialog), add = Control(dialog, 17, L"Button");
  HWND defaults = Control(dialog, 21, L"Button");
  if (value != L"add_custom" || !list || !add || !defaults ||
      !IsWindowEnabled(list) || !IsWindowEnabled(add) || Clean(Text(add)) != L"Add" ||
      SendMessageW(defaults, BM_GETCHECK, 0, 0) != BST_UNCHECKED ||
      SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) != 0 ||
      ComponentComboChoice(Control(dialog, 14, L"ComboBox")) != L"Other") return false;
  SendMessageW(add, BM_CLICK, 0, 0);
  return IsWindow(dialog) && IsWindowEnabled(dialog) &&
      SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) == 1 && Cell(list, 0, 0) == L"Other - Custom" &&
      ComponentComboChoice(Control(dialog, 30, L"ComboBox")) == L"Custom" &&
      ComponentComboChoice(Control(dialog, 33, L"ComboBox")) == L"12";
}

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
static void ComponentExecute(LiveDataRequest *b, HWND root, bool currentEditor) {
  const auto marker = ComponentMemberMarker(b->token);
  const auto markerState = marker.empty() ? 0 : reinterpret_cast<uintptr_t>(GetPropW(root, marker.c_str()));
  if ((b->operation == 52 && markerState) || (b->operation == 59 && std::wstring(b->field) == L"member_verified")) {
    if (b->pid != GetCurrentProcessId() || Text(root).rfind(L"Triggers - [", 0) != 0 ||
        PlacementTitle(Text(root)) != PlacementTitle(b->title) || marker.empty() || (markerState != 1 && markerState != 2)) {
      Fail(b, L"LIVE_TRIGGER_MEMBER_CONTEXT_CHANGED"); return;
    }
    if (b->operation == 59) {
      RemovePropW(root, marker.c_str());
      componentMemberReceipts.erase(b->token);
      Result(b, L"{\"released\":true,\"mapMutation\":false}"); return;
    }
    // Window properties outlive a particular immutable adapter DLL. The MCP
    // journal still verifies archive identity and both complete GUI graphs.
    const auto recorded = componentMemberReceipts.find(b->token);
    const bool sameWindow = recorded != componentMemberReceipts.end() && recorded->second.root == root &&
        recorded->second.title == PlacementTitle(Text(root));
    const auto initialLabel = sameWindow ? recorded->second.initialLabel : L"";
    const auto initialGrammar = sameWindow ? recorded->second.initialGrammar : L"";
    Result(b, L"{\"status\":\"created\",\"nameSubmitted\":" + std::wstring(markerState == 1 ? L"true" : L"false") +
        L",\"initialLabel\":" + Quote(initialLabel) + L",\"initialGrammar\":" + Quote(initialGrammar) +
        L",\"retryMutation\":false}"); return;
  }
  // The C# transport may return pending while the original inline rename is
  // still executing. Retain completion before releasing its dialog guard.
  if (b->operation == 52) {
    auto completed = componentMemberReceipts.find(b->token);
    if (completed != componentMemberReceipts.end()) {
      const auto &receipt = completed->second;
      if (b->pid != GetCurrentProcessId() || receipt.root != root ||
          receipt.title != PlacementTitle(Text(root)) || receipt.title != PlacementTitle(b->title)) {
        Fail(b, L"LIVE_TRIGGER_MEMBER_CONTEXT_CHANGED"); return;
      }
      Result(b, L"{\"status\":\"created\",\"nameSubmitted\":" + std::wstring(receipt.named ? L"true" : L"false") +
                    L",\"name\":" + Quote(receipt.name) + L",\"initialLabel\":" + Quote(receipt.initialLabel) +
                    L",\"initialGrammar\":" + Quote(receipt.initialGrammar) + L",\"retryMutation\":false}"); return;
    }
  }
  if (currentEditor && b->operation == 52 && componentDialog.mode == L"import.files" &&
      componentDialog.root == root && componentDialog.token == b->token && componentDialog.input &&
      ((!componentDialog.active && GetTickCount64() <= componentDialog.expires) || componentDialog.transition) &&
      ComponentDialogWindow())
    ComponentInitial(root, 0, 0, 0);
  if (currentEditor && b->operation == 52 && (DataAddMode(componentDialog.mode) ||
      componentDialog.mode == L"settings.player" || componentDialog.mode == L"settings.region_shapes" ||
      componentDialog.mode == L"settings.region_name" ||
      componentDialog.mode == L"trigger.real" || componentDialog.mode == L"trigger.choice" ||
      TriggerLibraryFileMode(componentDialog.mode)) &&
      componentDialog.root == root && componentDialog.token == b->token && !componentDialog.opened &&
      GetTickCount64() <= componentDialog.expires && ComponentDialogWindow())
    ComponentInitial(root, 0, 0, 0);
  bool owned = ComponentOwned(b, root);
  // Synchronous library commands enter a nested modal loop too. Its filename
  // dialog may be visible before the initialization timer has observed it.
  // A matching read must wait, rather than misclassify our disabled frame as a
  // changed context. Token/root/deadline checks still reject unrelated dialogs.
  bool awaiting = componentDialog.input && componentDialog.root == root &&
                  componentDialog.token == b->token &&
                  ((!componentDialog.opened && GetTickCount64() <= componentDialog.expires) ||
                   componentDialog.transition != 0);
  std::wstring mode = b->operation == 51 ? b->field : componentDialog.mode;
  const bool literalBinding = mode == L"trigger.choice_literal";
  const bool presetBinding = mode == L"trigger.choice_preset";
  const bool textLiteralRead = mode == L"trigger.choice_text_read";
  const bool textBinding = textLiteralRead || mode == L"trigger.choice_text";
  if (literalBinding || presetBinding || textBinding) mode = L"trigger.choice";
  const auto spec = ComponentCommandFor(mode);
  if (!spec) {
    Fail(b, L"LIVE_COMPONENT_OPERATION_UNSUPPORTED");
    return;
  }
  const bool renameLayout = mode == L"layout.rename", ui = mode == L"layout.add" || renameLayout;
  if (b->pid != GetCurrentProcessId() || !IsWindow(root) ||
      PlacementTitle(Text(root)) != PlacementTitle(b->title) ||
      Text(root).rfind(std::wstring(spec->module) + L" - [", 0) != 0 ||
      (!IsWindowEnabled(root) && !owned && !awaiting)) {
    Fail(b, L"LIVE_COMPONENT_CONTEXT_CHANGED");
    return;
  }
  if (b->operation == 51) {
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
  if (!owned) {
    Fail(b, awaiting && b->operation == 52 ? L"LIVE_COMPONENT_DIALOG_NOT_READY"
                                           : L"LIVE_COMPONENT_OWNED_DIALOG_REQUIRED");
    return;
  }
  HWND dialog = ComponentDialogWindow();
  if (componentDialog.initial.empty()) {
    Fail(b, L"LIVE_COMPONENT_DIALOG_NOT_READY");
    return;
  }
  auto fingerprint = ComponentDialogFingerprint(dialog);
  if (!componentDialog.conditionSelection.empty()) {
    if (b->operation == 58) {
      Fail(b, L"LIVE_COMPONENT_DIALOG_NOT_READY");
      return;
    }
    if (b->operation == 52 && !componentDialog.manual) {
      if (SelectedCondition(dialog) != componentDialog.conditionSelection) {
        Fail(b, L"LIVE_TRIGGER_CONDITION_SELECTION_CHANGED");
        return;
      }
      // The selected row rebuilds the native parameter buttons asynchronously.
      if (componentDialog.conditionSnapshot != fingerprint) {
        componentDialog.conditionSnapshot = fingerprint;
        Fail(b, L"LIVE_COMPONENT_DIALOG_NOT_READY");
        return;
      }
      componentDialog.initial = fingerprint;
      componentDialog.conditionSelection.clear();
      componentDialog.conditionSnapshot.clear();
    }
  }
  if (b->operation == 52 && std::wstring(b->field) == L"picker_choices") {
    if (!TriggerPickerMode(mode) || componentDialog.parent || componentDialog.transition ||
        Text(dialog) != TriggerPickerTitle(mode) || componentDialog.manual ||
        fingerprint != componentDialog.initial || fingerprint != b->expected) {
      Fail(b, L"LIVE_TRIGGER_PICKER_DIALOG_CHANGED"); return;
    }
    ReadTriggerPickerChoices(b, TriggerPickerList(dialog, mode));
    return;
  }
  if (b->operation == 52) {
    std::wstring out =
        L"{\"title\":" + Quote(Text(dialog)) + L",\"fingerprint\":" + Quote(fingerprint) +
        L",\"initial\":" + Quote(componentDialog.initial) + L",\"manualInput\":" +
        std::wstring(componentDialog.manual ? L"true" : L"false") + L",\"controls\":[";
    bool comma = false;
    for (HWND h : Children(dialog))
      if (IsWindowVisible(h)) {
        if (comma)
          out += L",";
        comma = true;
        out += L"{\"id\":" + std::to_wstring(GetDlgCtrlID(h)) + L",\"type\":" + Quote(Class(h)) +
               L",\"text\":" + Quote(Text(h)) + L",\"enabled\":" +
               std::wstring(IsWindowEnabled(h) ? L"true" : L"false");
        if (Class(h) == L"Button")
          out += L",\"checked\":" + std::to_wstring(SendMessageW(h, BM_GETCHECK, 0, 0));
        if (Class(h) == L"msctls_trackbar32")
          out += L",\"position\":" + std::to_wstring(SendMessageW(h, TBM_GETPOS, 0, 0));
        if (Class(h) == L"SysListView32" &&
            (TriggerPickerMode(componentDialog.mode) || componentDialog.mode == L"trigger.choice" ||
             (componentDialog.mode == L"settings.player" && GetDlgCtrlID(h) == 15) ||
             (componentDialog.mode == L"settings.variants" && GetDlgCtrlID(h) == 16) ||
             (RegionSettingsMode(componentDialog.mode) && GetDlgCtrlID(h) == 496)))
          out += L",\"table\":" + Table(h, componentDialog.mode == L"settings.region_shapes" ? kMaxRegionShapes : 16);
        if (componentDialog.mode == L"settings.variants" && Class(h) == L"ComboBox" && GameVariantCombo(GetDlgCtrlID(h)))
          out += L",\"selection\":" + Quote(ComponentComboChoice(h));
        if (mode == L"settings.player" && Class(h) == L"ComboBox" && IsWindowEnabled(h) &&
            std::any_of(std::begin(kPlayerChoices), std::end(kPlayerChoices), [&](const auto &field) { return field.id == GetDlgCtrlID(h); })) {
          auto labels = PlayerChoiceLabels(h);
          const auto selected = SendMessageW(h, CB_GETCURSEL, 0, 0);
          if (selected >= 0 && static_cast<size_t>(selected) < labels.size())
            out += L",\"selection\":" + Quote(labels[selected]);
          out += L",\"choices\":[";
          for (size_t index = 0; index < labels.size(); ++index) {
            if (index) out += L",";
            out += Quote(labels[index]);
          }
          out += L"]";
        }
        if (DataAddMode(componentDialog.mode) && Class(h) == L"ComboBox")
          out += L",\"selection\":" + Quote(ComponentComboChoice(h));
        if (Class(h) == L"SysTreeView32" && ComponentReadsTree(dialog, GetDlgCtrlID(h))) {
          auto tree = ModuleTree(h);
          if (tree.json.empty()) {
            Fail(b, L"LIVE_COMPONENT_TREE_UNAVAILABLE");
            return;
          }
          out += L",\"tree\":" + tree.json;
        }
        out += L"}";
      }
    out += L"]";
    if (mode == L"trigger.real")
      out += L",\"numericType\":" + Quote(TriggerNumberDialogType(dialog));
    if (mode == L"settings.region_shapes")
      out += L",\"shapeFingerprint\":" + Quote(RegionShapeFingerprint(ReadRegionShapeRows(CurrentRegionShape(dialog, componentDialog.placementName))));
    Result(b, out + L",\"mapMutation\":false}");
    return;
  }
  if (componentDialog.manual || fingerprint != componentDialog.initial ||
      fingerprint != b->expected) {
    Fail(b, L"LIVE_COMPONENT_MANUAL_DIALOG_CHANGED");
    return;
  }
  if (componentDialog.textLiteralRead && b->operation != 54) {
    Fail(b, L"LIVE_TRIGGER_TEXT_READ_ONLY");
    return;
  }
  if (componentDialog.literalBinding && (b->operation == 58 || b->operation == 59)) {
    const std::wstring field = b->field, value = b->value;
    const bool configure = b->operation == 59 &&
        ((field == L"source" && value == L"value") || (field == L"type" && value == L"Integer"));
    if (field != L"binding_value" && !configure) {
      Fail(b, L"LIVE_TRIGGER_LITERAL_BINDING_REQUIRED");
      return;
    }
  }
  if (componentDialog.presetBinding && (b->operation == 58 || b->operation == 59)) {
    const std::wstring field = b->field, value = b->value;
    const bool configure = b->operation == 59 &&
        ((field == L"source" && value == L"preset") || (field == L"choices" && value == L"preset") ||
         field == L"type");
    if (field != L"preset" && !configure) {
      Fail(b, L"LIVE_TRIGGER_PRESET_BINDING_REQUIRED");
      return;
    }
  }
  if (mode == L"import.files" && (b->operation == 58 || b->operation == 59)) {
    ImportDialogExecute(b, dialog);
    return;
  }
  if (SettingsDialogMode(mode) && (b->operation == 58 || b->operation == 59)) {
    auto apply = GetDlgItem(dialog, 11);
    if (!currentEditor || Text(dialog) != SettingsDialogTitle(mode) ||
        !apply || Clean(Text(apply)) != L"OK" ||
        !IsWindowEnabled(apply)) {
      Fail(b, L"LIVE_SETTINGS_DIALOG_CHANGED");
      return;
    }
    if (b->operation == 59) {
      if (DataAddMode(mode)) {
        const auto error = mode == L"data.unit_add" ? ConfigureUnitAdd(dialog, componentDialog.placementName, b->value)
                                                   : ConfigureTypedDataAdd(dialog, mode, componentDialog.placementName, b->value);
        if (error) {
          if (!componentDialog.manual && ComponentDialogWindow() == dialog)
            componentDialog.initial = ComponentDialogFingerprint(dialog);
          Fail(b, error);
          return;
        }
      }
      if (mode == L"settings.region_shapes") {
        if (const auto error = ConfigureRegionShapes(dialog, componentDialog.placementName, b->value)) {
          if (!componentDialog.manual && ComponentDialogWindow() == dialog)
            componentDialog.initial = ComponentDialogFingerprint(dialog);
          Fail(b, error);
          return;
        }
      }
      if (mode == L"settings.region_name") {
        const auto edit = RegionNameEdit(dialog);
        if (!edit || Text(edit) != componentDialog.placementName ||
            !RegionRenameAvailable(root, b->value, componentDialog.regionListFingerprint)) {
          Fail(b, L"LIVE_REGION_RENAME_UNAVAILABLE"); return;
        }
        componentDialog.renameTarget = b->value;
        SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(b->value));
        SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(14, EN_CHANGE), reinterpret_cast<LPARAM>(edit));
        if (Text(edit) != componentDialog.renameTarget) {
          if (!componentDialog.manual && ComponentDialogWindow() == dialog)
            componentDialog.initial = ComponentDialogFingerprint(dialog);
          Fail(b, L"LIVE_REGION_RENAME_READBACK_UNCONFIRMED"); return;
        }
      }
      std::wstring configurationError = L"LIVE_SETTINGS_CONFIGURATION_UNCONFIRMED";
      const bool configured = mode == L"settings.player" ? ConfigurePlayerSettings(dialog, componentDialog.playerRow, b->value, configurationError)
          : mode == L"settings.variants" ? ConfigureFirstCustomVariant(dialog, b->value)
          : mode == L"settings.region" ? ConfigureCurrentRegion(dialog, componentDialog.placementName, b->value)
          : mode == L"settings.camera" ? ConfigureCameraPose(dialog, componentDialog.placementName, b->value)
          : (DataAddMode(mode) || mode == L"settings.region_shapes" || mode == L"settings.region_name") ? true
          : CurrentMapOptionsConfigure(dialog, b->value);
      if (!configured) {
        if ((mode == L"settings.camera" || mode == L"settings.player") && !componentDialog.manual && ComponentDialogWindow() == dialog)
          componentDialog.initial = ComponentDialogFingerprint(dialog);
        Fail(b, configurationError.c_str());
        return;
      }
      componentDialog.settingsConfigured = true;
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) + L"}");
    } else if (componentDialog.settingsConfigured) {
      if (DataAddMode(mode) && !DataAddListReady(root, mode, componentDialog.placementName)) {
        Fail(b, DataAddViewError(mode)); return;
      }
      if (mode == L"settings.region_name" &&
          (!RegionRenameAvailable(root, componentDialog.renameTarget, componentDialog.regionListFingerprint) ||
           Text(RegionNameEdit(dialog)) != componentDialog.renameTarget)) {
        Fail(b, L"LIVE_REGION_RENAME_STALE_LIST"); return;
      }
      componentDialog.settingsConfigured = false;
      if (!PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(11, BN_CLICKED), reinterpret_cast<LPARAM>(apply))) {
        Fail(b, L"LIVE_SETTINGS_CLOSE_UNCONFIRMED");
        return;
      }
      Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":true}");
    } else {
      Fail(b, L"LIVE_SETTINGS_NOT_CONFIGURED");
    }
    return;
  }
  if (mode == L"trigger.choice" && (b->operation == 58 || b->operation == 59) &&
      std::wstring(b->field) == L"array_size") {
    HWND edit = Control(dialog, 16, L"Edit"), literal = Control(dialog, 14, L"Button");
    const auto value = std::wstring(b->value);
    wchar_t *end = nullptr;
    long size = wcstol(value.c_str(), &end, 10);
    if (Text(dialog) != L"Array Size" || !edit || !literal || !IsWindowEnabled(edit) ||
        SendMessageW(literal, BM_GETCHECK, 0, 0) != BST_CHECKED || value.empty() ||
        !end || *end || size < 1 || size > 8192) {
      Fail(b, L"LIVE_TRIGGER_ARRAY_SIZE_INVALID"); return;
    }
    if (b->operation == 59) {
      SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(value.c_str()));
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) + L",\"mapMutation\":false}");
      return;
    }
    HWND accept = GetDlgItem(dialog, 11);
    if (Text(edit) != value || !accept || !IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_TRIGGER_ARRAY_SIZE_UNCONFIRMED"); return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false}");
    return;
  }
  if (mode == L"trigger.choice" && b->operation == 59 && std::wstring(b->field) == L"source") {
    const auto source = std::wstring(b->value);
    HWND radio = TriggerSourceButton(dialog, source);
    if (componentDialog.parent || componentDialog.transition || !radio || !IsWindowEnabled(radio) ||
        !Control(dialog, 15, L"ComboBox") || !Control(dialog, 11, L"Button") ||
        !Control(dialog, 12, L"Button")) {
      Fail(b, L"LIVE_TRIGGER_PARAMETER_SOURCE_UNAVAILABLE");
      return;
    }
    SendMessageW(radio, BM_CLICK, 0, 0);
    if (SendMessageW(radio, BM_GETCHECK, 0, 0) != BST_CHECKED) {
      Fail(b, L"LIVE_TRIGGER_PARAMETER_SOURCE_UNCONFIRMED");
      return;
    }
    componentDialog.initial = ComponentDialogFingerprint(dialog);
    Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                  L",\"mapMutation\":false}");
    return;
  }
  if (mode == L"trigger.choice" && b->operation == 59 && std::wstring(b->field) == L"type") {
    HWND type = Control(dialog, 15, L"ComboBox");
    if (componentDialog.parent || componentDialog.transition || !type || !IsWindowEnabled(type) ||
        !b->value[0]) {
      Fail(b, L"LIVE_TRIGGER_PARAMETER_TYPE_UNAVAILABLE");
      return;
    }
    int count = int(SendMessageW(type, CB_GETCOUNT, 0, 0)), match = -1;
    if (count < 1 || count > 512) {
      Fail(b, L"LIVE_TRIGGER_PARAMETER_TYPE_BOUND");
      return;
    }
    for (int i = 0; i < count; i++) {
      wchar_t label[256]{};
      if (SendMessageW(type, CB_GETLBTEXTLEN, i, 0) >= 256)
        continue;
      SendMessageW(type, CB_GETLBTEXT, i, reinterpret_cast<LPARAM>(label));
      if (std::wstring(label) == b->value) {
        if (match >= 0) {
          Fail(b, L"LIVE_TRIGGER_PARAMETER_TYPE_AMBIGUOUS");
          return;
        }
        match = i;
      }
    }
    if (match < 0) {
      Fail(b, L"LIVE_TRIGGER_PARAMETER_TYPE_MISSING");
      return;
    }
    SendMessageW(type, CB_SETCURSEL, match, 0);
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(15, CBN_SELCHANGE), reinterpret_cast<LPARAM>(type));
    if (Text(type) != b->value) {
      Fail(b, L"LIVE_TRIGGER_PARAMETER_TYPE_UNCONFIRMED");
      return;
    }
    componentDialog.initial = ComponentDialogFingerprint(dialog);
    Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                  L",\"mapMutation\":false}");
    return;
  }
  if (mode == L"trigger.choice" && (b->operation == 59 || b->operation == 58) &&
      (std::wstring(b->field) == L"function" || std::wstring(b->field) == L"variable" ||
       std::wstring(b->field) == L"preset" || std::wstring(b->field) == L"parameter" || std::wstring(b->field) == L"choices")) {
    const auto kind =
        std::wstring(b->field) == L"choices" ? std::wstring(b->value) : std::wstring(b->field);
    int listId = kind == L"function" ? 43 : kind == L"variable" ? 67 : kind == L"preset" ? 59 : kind == L"parameter" ? 51 : 0;
    HWND radio = TriggerSourceButton(dialog, kind),
         list = Control(dialog, listId, L"SysListView32"), accept = Control(dialog, 11, L"Button");
    if (componentDialog.parent || componentDialog.transition || !radio || !list ||
        !IsWindowVisible(list) || SendMessageW(radio, BM_GETCHECK, 0, 0) != BST_CHECKED ||
        !accept) {
      Fail(b, L"LIVE_TRIGGER_BINDING_SOURCE_REQUIRED");
      return;
    }
    int count = int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0));
    if (count < 0 || count > 10000) {
      Fail(b, L"LIVE_TRIGGER_BINDING_LIST_BOUND");
      return;
    }
    if (std::wstring(b->field) == L"choices") {
      wchar_t *end = nullptr;
      const long offset = b->unit[0] ? wcstol(b->unit, &end, 10) : 0;
      if (offset < 0 || offset > 10000 ||
          (b->unit[0] && (!end || end == b->unit || (*end && *end != L':')))) {
        Fail(b, L"LIVE_TRIGGER_BINDING_OFFSET_INVALID");
        return;
      }
      ReadNativeTriggerChoices(b, list, count, offset, end && *end == L':' ? end + 1 : L"");
      return;
    }
    int match = -1;
    for (int row = 0; row < count; row++) {
      auto label = Cell(list, row, 0), name = label;
      if (kind == L"variable" || kind == L"parameter") {
        const auto valueAt = name.find(L" = "), typeAt = name.find(L" <");
        name = name.substr(0, (std::min)(valueAt, typeAt));
      }
      if ((label == b->value || name == b->value) &&
          (!b->unit[0] || Cell(list, row, 2) == b->unit)) {
        if (match >= 0) {
          Fail(b, L"LIVE_TRIGGER_BINDING_AMBIGUOUS");
          return;
        }
        match = row;
      }
    }
    if (match < 0) {
      Fail(b, L"LIVE_TRIGGER_BINDING_NOT_FOUND");
      return;
    }
    if (b->operation == 59) {
      LVITEMW item{};
      item.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
      SendMessageW(list, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&item));
      item.state = LVIS_SELECTED | LVIS_FOCUSED;
      SendMessageW(list, LVM_SETITEMSTATE, match, reinterpret_cast<LPARAM>(&item));
      SendMessageW(list, LVM_ENSUREVISIBLE, match, FALSE);
      SetFocus(list);
    }
    if (int(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED)) != match ||
        SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 || !IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_TRIGGER_BINDING_SELECTION_UNCONFIRMED");
      return;
    }
    if (b->operation == 59) {
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"name\":" + Quote(Cell(list, match, 0)) + L",\"origin\":" +
                    Quote(Cell(list, match, 2)) + L",\"fingerprint\":" +
                    Quote(componentDialog.initial) + L",\"mapMutation\":false}");
      return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  const bool localizedText = std::wstring(b->field) == L"localized_text";
  if (mode == L"trigger.choice" && (b->operation == 59 || b->operation == 58) &&
      (std::wstring(b->field) == L"binding_value" || localizedText)) {
    const auto type = Text(Control(dialog, 15, L"ComboBox"));
    if (localizedText && (type != L"Text" || componentDialog.parent || componentDialog.transition)) {
      Fail(b, L"LIVE_TRIGGER_TEXT_VALUE_UNAVAILABLE"); return;
    }
    if (type == L"String" || localizedText) {
      const auto editId = localizedText ? 111 : 100;
      HWND literal = TriggerSourceButton(dialog, L"value"),
           edit = Control(dialog, editId, localizedText ? L"RichEdit20W" : L"Edit"),
           accept = GetDlgItem(dialog, 11);
      const auto requested = std::wstring(b->value);
      if (Text(dialog) != type || !literal || SendMessageW(literal, BM_GETCHECK, 0, 0) != BST_CHECKED ||
          !edit || !IsWindowVisible(edit) || !IsWindowEnabled(edit) || !accept || Clean(Text(accept)) != L"OK" ||
          std::any_of(requested.begin(), requested.end(), [](wchar_t ch) { return ch < 32 || ch == 127; })) {
        Fail(b, localizedText ? L"LIVE_TRIGGER_TEXT_VALUE_UNAVAILABLE" : L"LIVE_TRIGGER_STRING_VALUE_UNAVAILABLE"); return;
      }
      if (b->operation == 59) {
        if (!SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(requested.c_str()))) {
          Fail(b, localizedText ? L"LIVE_TRIGGER_TEXT_VALUE_UNCONFIRMED" : L"LIVE_TRIGGER_STRING_VALUE_UNCONFIRMED"); return;
        }
        if (localizedText) SendMessageW(edit, EM_SETMODIFY, TRUE, 0);
        SendMessageW(GetParent(edit), WM_COMMAND, MAKEWPARAM(editId, EN_CHANGE), reinterpret_cast<LPARAM>(edit));
      }
      if (Text(edit) != requested || !IsWindowEnabled(accept)) {
        Fail(b, localizedText ? L"LIVE_TRIGGER_TEXT_VALUE_UNCONFIRMED" : L"LIVE_TRIGGER_STRING_VALUE_UNCONFIRMED"); return;
      }
      if (b->operation == 59) {
        componentDialog.initial = ComponentDialogFingerprint(dialog);
        Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) + L",\"mapMutation\":false}");
        return;
      }
      PostMessageW(accept, BM_CLICK, 0, 0);
      Result(b, L"{\"submitted\":true,\"retryMutation\":false}"); return;
    }
    if (type == L"Boolean") {
      HWND literal = TriggerSourceButton(dialog, L"value"), check = Control(dialog, 84, L"Button"), accept = GetDlgItem(dialog, 11);
      const auto value = std::wstring(b->value);
      if (!literal || SendMessageW(literal, BM_GETCHECK, 0, 0) != BST_CHECKED || !check ||
          !IsWindowVisible(check) || !IsWindowEnabled(check) || !accept || !IsWindowEnabled(accept) ||
          (value != L"true" && value != L"false")) { Fail(b, L"LIVE_TRIGGER_BOOLEAN_VALUE_UNAVAILABLE"); return; }
      if (b->operation == 59) {
        if ((SendMessageW(check, BM_GETCHECK, 0, 0) == BST_CHECKED) != (value == L"true"))
          SendMessageW(check, BM_CLICK, 0, 0);
        componentDialog.initial = ComponentDialogFingerprint(dialog);
        Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) + L",\"mapMutation\":false}"); return;
      }
      if ((SendMessageW(check, BM_GETCHECK, 0, 0) == BST_CHECKED) != (value == L"true")) {
        Fail(b, L"LIVE_TRIGGER_BOOLEAN_VALUE_UNCONFIRMED"); return;
      }
      PostMessageW(accept, BM_CLICK, 0, 0);
      Result(b, L"{\"submitted\":true,\"retryMutation\":false}"); return;
    }
    bool integer = type == L"Integer";
    HWND radio = TriggerSourceButton(dialog, L"value"), edit = Control(dialog, 92, L"Edit"),
         accept = Control(dialog, 11, L"Button");
    wchar_t *end = nullptr;
    double value = wcstod(b->value, &end);
    if ((type != L"Integer" && type != L"Real") || !radio || !edit || !accept ||
        !IsWindowVisible(edit) || !IsWindowEnabled(edit) || SendMessageW(radio, BM_GETCHECK, 0, 0) != BST_CHECKED ||
        !b->value[0] || !end || *end || !std::isfinite(value) ||
        value < (integer ? -2147483648.0 : -3600.0) || value > (integer ? 2147483647.0 : 3600.0) ||
        (integer && std::floor(value) != value)) {
      Fail(b, L"LIVE_TRIGGER_BINDING_VALUE_INVALID");
      return;
    }
    if (b->operation == 59) {
      SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(b->value));
      SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(92, EN_CHANGE), reinterpret_cast<LPARAM>(edit));
    }
    wchar_t *actualEnd = nullptr;
    auto actual = Text(edit);
    double readback = wcstod(actual.c_str(), &actualEnd);
    if (actual.empty() || !actualEnd || *actualEnd || fabs(readback - value) > 0.00001 ||
        !IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_TRIGGER_BINDING_VALUE_UNCONFIRMED");
      return;
    }
    if (b->operation == 59) {
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                    L",\"mapMutation\":false}");
      return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  const std::wstring choiceField = b->field;
  if (mode == L"trigger.choice" && (b->operation == 58 || b->operation == 59) &&
      (choiceField == L"unit" || choiceField == L"game_link" ||
       (choiceField == L"list" && b->operation == 59))) {
    const std::wstring domain = b->unit;
    const bool unit = domain.empty() && choiceField != L"game_link";
    const bool gameLink = !domain.empty() && domain.size() <= 63 && choiceField != L"unit" &&
        std::none_of(domain.begin(), domain.end(), [](wchar_t ch) { return ch < 32 || ch == 127; });
    const auto failChoice = [&](const wchar_t *suffix) {
      const auto error = (unit ? L"LIVE_TRIGGER_UNIT_" : L"LIVE_TRIGGER_GAME_LINK_") + std::wstring(suffix);
      Fail(b, error.c_str());
    };
    HWND list = Control(dialog, 202, L"SysListView32"), value = TriggerSourceButton(dialog, L"value"),
         listView = Control(dialog, 190, L"Button"), type = Control(dialog, 15, L"ComboBox"),
         linkType = Control(dialog, 17, L"ComboBox"), accept = GetDlgItem(dialog, 11);
    const std::wstring requested = b->value;
    if ((!unit && !gameLink) || componentDialog.parent || componentDialog.transition ||
        Text(dialog) != L"Game Link - " + (unit ? std::wstring(L"Unit") : domain) ||
        !type || Text(type) != (unit ? L"Unit Type" : L"- Game Link") ||
        (gameLink && (!linkType || Text(linkType) != domain))) {
      failChoice(L"CHOICE_UNAVAILABLE");
      return;
    }
    if (choiceField == L"list") {
      if (gameLink && requested == L"empty") {
        if (!StageTriggerValueSource(dialog)) { failChoice(L"VALUE_SOURCE_REQUIRED"); return; }
        listView = Control(dialog, 190, L"Button");
      }
      if (!listView || Clean(Text(listView)) != L"List" || !IsWindowVisible(listView) || !IsWindowEnabled(listView)) {
        failChoice(L"CHOICE_UNAVAILABLE");
        return;
      }
      if (SendMessageW(listView, BM_GETCHECK, 0, 0) != BST_CHECKED)
        SendMessageW(listView, BM_CLICK, 0, 0);
      if (SendMessageW(listView, BM_GETCHECK, 0, 0) != BST_CHECKED) {
        failChoice(L"LIST_UNCONFIRMED");
        return;
      }
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                    L",\"mapMutation\":false}");
      return;
    }
    if (!value || SendMessageW(value, BM_GETCHECK, 0, 0) != BST_CHECKED || !listView ||
        SendMessageW(listView, BM_GETCHECK, 0, 0) != BST_CHECKED || !list ||
        !IsWindowVisible(list) || requested.empty() || requested.size() > 100 || !accept ||
        !IsWindowEnabled(accept) || Clean(Text(accept)) != L"OK") {
      failChoice(L"CHOICE_UNAVAILABLE");
      return;
    }
    int count = int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0)), match = -1;
    if (count < 0 || count > 10000) {
      failChoice(L"LIST_BOUND");
      return;
    }
    for (int row = 0; row < count; row++)
      if (Cell(list, row, 0) == requested) {
        if (match >= 0) {
          failChoice(L"NAME_AMBIGUOUS");
          return;
        }
        match = row;
      }
    if (match < 0) {
      failChoice(L"NAME_NOT_FOUND");
      return;
    }
    if (b->operation == 59) {
      LVITEMW selection{};
      selection.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
      SendMessageW(list, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&selection));
      selection.state = LVIS_SELECTED | LVIS_FOCUSED;
      SendMessageW(list, LVM_SETITEMSTATE, match, reinterpret_cast<LPARAM>(&selection));
      SendMessageW(list, LVM_ENSUREVISIBLE, match, FALSE);
      SetFocus(list);
    }
    if (SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 ||
        int(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED)) != match ||
        Cell(list, match, 0) != requested) {
      failChoice(L"SELECTION_UNCONFIRMED");
      return;
    }
    if (b->operation == 59) {
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                    L",\"mapMutation\":false}");
      return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  static constexpr struct {
    const wchar_t* field;
    const wchar_t* type;
    const wchar_t* errorPrefix;
    int listId;
    const wchar_t* implicitFunction;
    const wchar_t* alternateFunction;
  } namedTriggerValues[] = {
    {L"point", L"Point", L"LIVE_TRIGGER_POINT_", 125, nullptr, nullptr},
    {L"region", L"Region", L"LIVE_TRIGGER_REGION_", 141, L"Entire Map", L"Triggering Region"},
    {L"trigger", L"Trigger", L"LIVE_TRIGGER_REFERENCE_", 155, nullptr, nullptr},
    {L"camera", L"Camera Object", L"LIVE_TRIGGER_CAMERA_", 133, L"Default Game Camera", nullptr},
    {L"placed_unit", L"Unit", L"LIVE_TRIGGER_PLACED_UNIT_", 157, L"Triggering Unit", nullptr},
  };
  const auto namedValue = std::find_if(std::begin(namedTriggerValues), std::end(namedTriggerValues),
      [&](const auto &row) { return choiceField == row.field; });
  if (mode == L"trigger.choice" && (b->operation == 58 || b->operation == 59) &&
      namedValue != std::end(namedTriggerValues)) {
    const auto failChoice = [&](const wchar_t *suffix) {
      const auto error = namedValue->errorPrefix + std::wstring(suffix);
      Fail(b, error.c_str());
    };
    HWND type = Control(dialog, 15, L"ComboBox"), accept = GetDlgItem(dialog, 11);
    const std::wstring requested = b->value, unitSelector = b->unit;
    const bool placedUnit = choiceField == L"placed_unit";
    if (componentDialog.parent || componentDialog.transition || Text(dialog) != namedValue->type || !type ||
        Text(type) != namedValue->type || requested.empty() || requested.size() > 100 ||
        !accept || Clean(Text(accept)) != L"OK" ||
        (placedUnit && unitSelector.rfind(L"1\t", 0) != 0 && unitSelector.rfind(L"0\t", 0) != 0)) {
      failChoice(L"CHOICE_UNAVAILABLE");
      return;
    }
    const bool stageValue = placedUnit ? unitSelector.front() == L'1' : unitSelector == L"empty";
    if (b->operation == 59 && stageValue &&
        !StageTriggerValueSource(dialog, namedValue->implicitFunction, namedValue->alternateFunction)) {
      failChoice(L"VALUE_SOURCE_REQUIRED");
      return;
    }
    HWND list = Control(dialog, namedValue->listId, L"SysListView32"), value = TriggerSourceButton(dialog, L"value");
    if (!value || SendMessageW(value, BM_GETCHECK, 0, 0) != BST_CHECKED || !list || !IsWindowVisible(list)) {
      failChoice(L"CHOICE_UNAVAILABLE");
      return;
    }
    int count = int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0)), match = -1;
    if (count < 0 || count > 10000) {
      failChoice(L"LIST_BOUND");
      return;
    }
    if (placedUnit) {
      match = FindTriggerPlacedUnit(list, count, requested + L"\t" + unitSelector.substr(2));
    } else {
      for (int row = 0; row < count; row++)
        if (Cell(list, row, 0) == requested) {
          if (match >= 0) {
            match = -2;
            break;
          }
          match = row;
        }
    }
    if (match < 0) {
      failChoice(match == -2 ? L"NAME_AMBIGUOUS" : L"NAME_NOT_FOUND");
      return;
    }
    if (b->operation == 59) {
      LVITEMW selection{};
      selection.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
      SendMessageW(list, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&selection));
      selection.state = LVIS_SELECTED | LVIS_FOCUSED;
      SendMessageW(list, LVM_SETITEMSTATE, match, reinterpret_cast<LPARAM>(&selection));
      SendMessageW(list, LVM_ENSUREVISIBLE, match, FALSE);
      SetFocus(list);
    }
    if (SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 ||
        int(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED)) != match ||
        (!placedUnit && Cell(list, match, 0) != requested) || !IsWindowEnabled(accept)) {
      failChoice(L"SELECTION_UNCONFIRMED");
      return;
    }
    if (b->operation == 59) {
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                    L",\"mapMutation\":false}");
      return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  if (mode == L"trigger.real" && (b->operation == 58 || b->operation == 59)) {
    const auto field = std::wstring(b->field);
    bool integer = field == L"integer";
    if (componentDialog.parent || componentDialog.transition ||
        (field != L"seconds" && field != L"real" && !integer) ||
        TriggerNumberDialogType(dialog) != (integer ? L"Integer" : L"Real")) {
      Fail(b, L"LIVE_TRIGGER_REAL_DIALOG_REQUIRED");
      return;
    }
    HWND edit = Control(dialog, 92, L"Edit"), value = GetDlgItem(dialog, 39),
         accept = GetDlgItem(dialog, 11);
    wchar_t *end = nullptr;
    double requested = wcstod(b->value, &end);
    double minimum = integer ? -2147483648.0 : (field == L"seconds" ? 0.0 : -3600.0),
           maximum = integer ? 2147483647.0 : 3600.0;
    if (!b->value[0] || !end || *end || !std::isfinite(requested) || requested < minimum ||
        requested > maximum || (integer && std::floor(requested) != requested) || !edit || !value ||
        SendMessageW(value, BM_GETCHECK, 0, 0) != BST_CHECKED || !IsWindowVisible(edit) || !IsWindowEnabled(edit) ||
        !accept || Clean(Text(accept)) != L"OK" || !IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_TRIGGER_REAL_VALUE_INVALID");
      return;
    }
    if (b->operation == 59) {
      SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(b->value));
      SendMessageW(GetParent(edit), WM_COMMAND, MAKEWPARAM(92, EN_CHANGE),
                   reinterpret_cast<LPARAM>(edit));
    }
    auto actual = Text(edit);
    wchar_t *actualEnd = nullptr;
    double readback = wcstod(actual.c_str(), &actualEnd);
    if (actual.empty() || !actualEnd || *actualEnd || !std::isfinite(readback) ||
        fabs(readback - requested) > 0.00001) {
      Fail(b, L"LIVE_TRIGGER_REAL_VALUE_UNCONFIRMED");
      return;
    }
    if (b->operation == 59) {
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                    L",\"mapMutation\":false}");
      return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  if (TriggerPickerMode(mode) && b->operation == 59) {
    if (componentDialog.parent || componentDialog.transition ||
        Text(dialog) != TriggerPickerTitle(mode) || !b->field[0]) {
      Fail(b, L"LIVE_TRIGGER_ACTION_DIALOG_REQUIRED");
      return;
    }
    const bool condition = mode == L"trigger.condition";
    HWND list = TriggerPickerList(dialog, mode);
    const auto category = condition && std::wstring(b->field) == L"Comparison" && std::wstring(b->value) == L"General"
      ? L"Logic" : std::wstring(b->value);
    int count = list ? int(SendMessageW(list, LVM_GETITEMCOUNT, 0, 0)) : -1, match = -1;
    if (count < 0 || count > 10000) {
      Fail(b, L"LIVE_TRIGGER_ACTION_LIST_UNAVAILABLE");
      return;
    }
    for (int row = 0; row < count; row++)
      if (Cell(list, row, 0) == b->field && (category.empty() || Cell(list, row, 1) == category) &&
          Cell(list, row, 2) == (b->unit[0] ? std::wstring(b->unit) : L"Built-In")) {
        if (match >= 0) {
          Fail(b, L"LIVE_TRIGGER_ACTION_AMBIGUOUS");
          return;
        }
        match = row;
      }
    if (match < 0) {
      Fail(b, L"LIVE_TRIGGER_ACTION_NOT_FOUND");
      return;
    }
    LVITEMW selection{};
    selection.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
    SendMessageW(list, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&selection));
    selection.state = LVIS_SELECTED | LVIS_FOCUSED;
    SendMessageW(list, LVM_SETITEMSTATE, match, reinterpret_cast<LPARAM>(&selection));
    SendMessageW(list, LVM_ENSUREVISIBLE, match, FALSE);
    SetFocus(list);
    if (SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 ||
        int(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED)) != match) {
      Fail(b, L"LIVE_TRIGGER_ACTION_SELECTION_UNCONFIRMED");
      return;
    }
    if (condition) {
      componentDialog.conditionSelection = SelectedCondition(dialog);
      componentDialog.conditionSnapshot.clear();
    }
    componentDialog.initial = ComponentDialogFingerprint(dialog);
    Result(b, L"{\"optionsSet\":true,\"category\":" + Quote(Cell(list, match, 1)) +
                  L",\"fingerprint\":" + Quote(componentDialog.initial) +
                  L",\"mapMutation\":false}");
    return;
  }
  if (TriggerPickerMode(mode) && b->operation == 58) {
    auto requested = std::wstring(b->field);
    for (auto &ch : requested)
      ch = towlower(ch);
    if (componentDialog.parent || componentDialog.transition ||
        Text(dialog) != TriggerPickerTitle(mode) || requested.empty() ||
        requested == L"custom script") {
      Fail(b, L"LIVE_TRIGGER_ACTION_UNSUPPORTED");
      return;
    }
    HWND list = Control(dialog, mode == L"trigger.condition" ? 147 : 20, L"SysListView32"),
         accept = GetDlgItem(dialog, 11);
    int selected = list ? int(SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED)) : -1;
    if (selected < 0 || SendMessageW(list, LVM_GETSELECTEDCOUNT, 0, 0) != 1 ||
        Cell(list, selected, 0) != b->field || Cell(list, selected, 1) != b->value ||
        Cell(list, selected, 2) != (b->unit[0] ? std::wstring(b->unit) : L"Built-In") || !accept || Clean(Text(accept)) != L"OK" ||
        !IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_TRIGGER_ACTION_SELECTION_CHANGED");
      return;
    }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  if (mode == L"terrain.heightfield" && (b->operation == 58 || b->operation == 59)) {
    if (componentDialog.parent || componentDialog.transition ||
        Text(dialog) != L"Modify Height Field") {
      Fail(b, L"LIVE_HEIGHTFIELD_DIALOG_REQUIRED");
      return;
    }
    HWND keep = Control(dialog, 13, L"Button"), height = Control(dialog, 14, L"Edit"),
         random = Control(dialog, 16, L"Button"), accept = GetDlgItem(dialog, 11);
    if (!keep || Text(keep) != L"Retain Existing Heights" || !height || !random ||
        Text(random) != L"Add Random Height" || !accept || Clean(Text(accept)) != L"OK" ||
        !IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_HEIGHTFIELD_CONTROLS_CHANGED");
      return;
    }
    if (b->operation == 59) {
      wchar_t *end = nullptr;
      double value = wcstod(b->value, &end);
      if (!b->value[0] || !end || *end || !std::isfinite(value) || value < 0 || value > 16) {
        Fail(b, L"LIVE_HEIGHTFIELD_VALUE_INVALID");
        return;
      }
      if (SendMessageW(keep, BM_GETCHECK, 0, 0) == BST_CHECKED)
        SendMessageW(keep, BM_CLICK, 0, 0);
      if (SendMessageW(random, BM_GETCHECK, 0, 0) == BST_CHECKED)
        SendMessageW(random, BM_CLICK, 0, 0);
      if (!IsWindowEnabled(height)) {
        Fail(b, L"LIVE_HEIGHTFIELD_BASE_DISABLED");
        return;
      }
      SendMessageW(height, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(b->value));
      SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(14, EN_CHANGE), reinterpret_cast<LPARAM>(height));
      SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(14, EN_KILLFOCUS),
                   reinterpret_cast<LPARAM>(height));
      auto actual = Text(height);
      wchar_t *actualEnd = nullptr;
      double readback = wcstod(actual.c_str(), &actualEnd);
      if (SendMessageW(keep, BM_GETCHECK, 0, 0) != BST_UNCHECKED ||
          SendMessageW(random, BM_GETCHECK, 0, 0) != BST_UNCHECKED || !actualEnd || *actualEnd ||
          !std::isfinite(readback) || fabs(readback - value) > 0.00001) {
        Fail(b, L"LIVE_HEIGHTFIELD_VALUE_UNCONFIRMED");
        return;
      }
      componentDialog.initial = ComponentDialogFingerprint(dialog);
      Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                    L",\"mapMutation\":false}");
      return;
    }
    if (std::wstring(b->value) != L"clearUndo" ||
        SendMessageW(keep, BM_GETCHECK, 0, 0) != BST_UNCHECKED ||
        SendMessageW(random, BM_GETCHECK, 0, 0) != BST_UNCHECKED) {
      Fail(b, L"LIVE_HEIGHTFIELD_OPTIONS_CHANGED");
      return;
    }
    componentDialog.heightCommitSubmitted = true;
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":\"unconfirmed\"}");
    return;
  }
  if (b->operation == 59) {
    if (componentDialog.parent || componentDialog.transition || mode.rfind(L"locale.", 0) != 0 ||
        (Text(dialog) != L"Export Localized Text" && Text(dialog) != L"Import Localized Text")) {
      Fail(b, L"LIVE_LOCALE_DIALOG_REQUIRED");
      return;
    }
    auto locales = ComponentLocales(dialog);
    if (locales.empty() ||
        std::none_of(locales.begin(), locales.end(),
                     [&](const ComponentLocale &entry) {
                       return entry.code == b->field && entry.available;
                     }) ||
        (std::wstring(b->value) != L"editor" && b->value[0])) {
      Fail(b, L"LIVE_LOCALE_OPTIONS_INVALID");
      return;
    }
    HWND tree = Control(dialog, 14, L"SysTreeView32"), include = GetDlgItem(dialog, 15);
    if (!include || Text(include) != L"Include Text Which Only Displays In Editor") {
      Fail(b, L"LIVE_LOCALE_OPTIONS_UNAVAILABLE");
      return;
    }
    if (currentEditor) {
      if (!CurrentLocaleConfigure(dialog, tree, locales, b->field)) {
        Fail(b, L"LIVE_LOCALE_OPTIONS_UNCONFIRMED");
        return;
      }
    } else
      for (const auto &locale : locales) {
        unsigned desired = locale.code == b->field ? 2 : 1;
        if (locale.checked == desired)
          continue;
        SendMessageW(tree, TVM_ENSUREVISIBLE, 0, reinterpret_cast<LPARAM>(locale.item));
        SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(locale.item));
        SetActiveWindow(dialog);
        SetFocus(tree);
        SendMessageW(tree, WM_KEYDOWN, VK_SPACE, 1);
        SendMessageW(tree, WM_KEYUP, VK_SPACE, 1);
      }
    const bool editor = std::wstring(b->value) == L"editor";
    if ((SendMessageW(include, BM_GETCHECK, 0, 0) == BST_CHECKED) != editor) {
      SetActiveWindow(dialog);
      SendMessageW(include, BM_CLICK, 0, 0);
    }
    locales = ComponentLocales(dialog);
    if (locales.empty() ||
        std::any_of(locales.begin(), locales.end(),
                    [&](const ComponentLocale &entry) {
                      return entry.checked != (entry.code == b->field ? 2u : 1u);
                    }) ||
        (SendMessageW(include, BM_GETCHECK, 0, 0) == BST_CHECKED) != editor) {
      Fail(b, L"LIVE_LOCALE_OPTIONS_UNCONFIRMED");
      return;
    }
    componentDialog.initial = ComponentDialogFingerprint(dialog);
    Result(b, L"{\"optionsSet\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                  L",\"locale\":" + Quote(b->field) + L",\"mapMutation\":false}");
    return;
  }
  if (b->operation == 58) {
    bool exporting = mode == L"locale.export";
    if (componentDialog.parent || componentDialog.transition ||
        (exporting ? Text(dialog) != L"Export Localized Text"
                   : mode != L"locale.import" || Text(dialog) != L"Import Localized Text")) {
      Fail(b, L"LIVE_LOCALE_DIALOG_REQUIRED");
      return;
    }
    bool pathFound = false;
    auto normalize = [](std::wstring value) {
      std::replace(value.begin(), value.end(), L'/', L'\\');
      return value;
    };
    for (const auto &path : {componentDialog.path, componentDialog.chosenPath})
      if (!path.empty()) {
        const auto separator = path.find_last_of(L'\\');
        const auto abbreviated = path.substr(0, 3) + L"...\\" + path.substr(separator + 1);
        for (HWND h : Children(dialog))
          if (Class(h) == L"Static" &&
              (normalize(Text(h)) == path || normalize(Text(h)) == abbreviated))
            pathFound = true;
      }
    HWND accept = GetDlgItem(dialog, 11);
    if (!componentDialog.fileSubmitted || !pathFound) {
      Fail(b, L"LIVE_LOCALE_PATH_UNCONFIRMED");
      return;
    }
    if (!accept || Clean(Text(accept)) != L"OK") {
      Fail(b, L"LIVE_LOCALE_ACCEPT_UNAVAILABLE");
      return;
    }
    if (!IsWindowEnabled(accept)) {
      Fail(b, L"LIVE_LOCALE_COMMAND_DISABLED");
      return;
    }
    if (exporting &&
        GetFileAttributesW(LiveFilePath(componentDialog.path).c_str()) != INVALID_FILE_ATTRIBUTES) {
      Fail(b, L"LIVE_COMPONENT_EXPORT_ALREADY_EXISTS");
      return;
    }
    if (exporting)
      for (const auto &locale : ComponentLocales(dialog))
        if (locale.checked == 2) {
          const auto output = componentDialog.path.substr(0, componentDialog.path.size() - 4) +
                              L"_" + locale.code + L".txt";
          if (GetFileAttributesW(LiveFilePath(output).c_str()) != INVALID_FILE_ATTRIBUTES) {
            Fail(b, L"LIVE_COMPONENT_EXPORT_ALREADY_EXISTS");
            return;
          }
        }
    PostMessageW(accept, BM_CLICK, 0, 0);
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":" +
                  std::wstring(exporting ? L"false" : L"true") + L"}");
    return;
  }
  if (b->operation == 57) {
    int id = mode == L"import.files" ? 14 : 13;
    const auto title = Text(dialog);
    if (componentDialog.parent || componentDialog.transition ||
        !((mode == L"locale.export" && title == L"Export Localized Text") ||
          (mode == L"locale.import" && title == L"Import Localized Text") ||
          (mode == L"import.files" && title == L"Import Files"))) {
      Fail(b, L"LIVE_COMPONENT_BROWSE_UNSUPPORTED");
      return;
    }
    HWND browse = GetDlgItem(dialog, id);
    if (!browse || Class(browse) != L"Button" || Text(browse) != L"Browse..." ||
        !IsWindowEnabled(browse)) {
      Fail(b, L"LIVE_COMPONENT_BROWSE_UNAVAILABLE");
      return;
    }
    componentDialog.childBefore = Roots();
    componentDialog.transition = 1;
    PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(id, BN_CLICKED), reinterpret_cast<LPARAM>(browse));
    Result(b, L"{\"browseRequested\":true,\"retryMutation\":false,\"mapMutation\":false}");
    return;
  }
  if (b->operation == 56) {
    const std::wstring name = b->value;
    if (!ui || !LayoutComponentName(name) ||
        (renameLayout && (!_wcsicmp(name.c_str(), L"DescIndex") ||
                          !_wcsicmp(name.c_str(), componentDialog.layoutName.c_str())))) {
      Fail(b, L"LIVE_LAYOUT_NAME_INVALID");
      return;
    }
    HWND edit = Control(dialog, 13, L"Edit"), accept = GetDlgItem(dialog, 11);
    if (!edit || !accept || !IsWindowEnabled(accept) || Clean(Text(accept)) != L"OK" ||
        (renameLayout && (!currentEditor || Text(edit) != componentDialog.layoutName))) {
      Fail(b, L"LIVE_LAYOUT_NAME_DIALOG_CHANGED");
      return;
    }
    SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(name.c_str()));
    SendMessageW(dialog, WM_COMMAND, MAKEWPARAM(13, EN_CHANGE), reinterpret_cast<LPARAM>(edit));
    if (Text(edit) != name || !IsWindowEnabled(accept) ||
        !PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(11, BN_CLICKED), reinterpret_cast<LPARAM>(accept))) {
      Fail(b, L"LIVE_LAYOUT_NAME_SUBMISSION_UNCONFIRMED"); return;
    }
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"operation\":" + Quote(mode) + L"}");
    return;
  }
  if (b->operation == 54) {
    HWND cancel = nullptr;
    for (HWND h : Children(dialog))
      if (IsWindowVisible(h) && IsWindowEnabled(h) && Class(h) == L"Button" &&
          Clean(Text(h)) == L"Cancel") {
        if (cancel) {
          Fail(b, L"LIVE_COMPONENT_CANCEL_UNAVAILABLE");
          return;
        }
        cancel = h;
      }
    if (!cancel) {
      Fail(b, L"LIVE_COMPONENT_CANCEL_UNAVAILABLE");
      return;
    }
    if (componentDialog.parent)
      componentDialog.transition = 2;
    PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(cancel), BN_CLICKED),
                 reinterpret_cast<LPARAM>(cancel));
    Result(b, L"{\"cancelRequested\":true}");
    return;
  }
  if (b->operation == 53) {
    if (mode == L"cutscene.export" && !CutsceneExportContext(root, componentDialog.cutsceneScene, componentDialog.cutsceneTimeline)) {
      Fail(b, L"LIVE_CUTSCENE_EXPORT_CONTEXT_CHANGED"); return;
    }
    if (mode == L"import.files" && Text(dialog) == L"Browse For Folder") {
      HWND folder = Control(dialog, 14148, L"Edit"), accept = GetDlgItem(dialog, IDOK);
      const auto attrs = GetFileAttributesW(LiveFilePath(componentDialog.path).c_str());
      if (!folder || !accept || !IsWindowEnabled(accept) || Clean(Text(accept)) != L"OK" ||
          attrs == INVALID_FILE_ATTRIBUTES || !(attrs & FILE_ATTRIBUTE_DIRECTORY) ||
          (attrs & FILE_ATTRIBUTE_REPARSE_POINT)) {
        Fail(b, L"LIVE_IMPORT_DIRECTORY_UNAVAILABLE");
        return;
      }
      const auto separator = componentDialog.path.find_last_of(L'\\');
      const auto name = componentDialog.path.substr(separator + 1);
      if (std::wstring(b->field) == L"selectFolder") {
        SendMessageW(dialog, WM_USER + 103, TRUE,
                     reinterpret_cast<LPARAM>(componentDialog.path.c_str()));
        if (Text(folder) != name && Text(folder) != componentDialog.path) {
          Fail(b, L"LIVE_IMPORT_DIRECTORY_SELECTION_UNCONFIRMED");
          return;
        }
        componentDialog.chosenPath = componentDialog.path;
        componentDialog.initial = ComponentDialogFingerprint(dialog);
        Result(b, L"{\"folderSelected\":true,\"fingerprint\":" + Quote(componentDialog.initial) +
                      L",\"mapMutation\":false}");
        return;
      }
      if (std::wstring(b->field) != L"confirmFolder" ||
          componentDialog.chosenPath != componentDialog.path ||
          (Text(folder) != name && Text(folder) != componentDialog.path)) {
        Fail(b, L"LIVE_IMPORT_DIRECTORY_SELECTION_UNCONFIRMED");
        return;
      }
      componentDialog.transition = 2;
      componentDialog.fileSubmitted = true;
      PostMessageW(accept, BM_CLICK, 0, 0);
      Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"mapMutation\":false}");
      return;
    }
    HWND edit = nullptr;
    for (int id : {1148, 1001, 1152}) {
      auto candidate = Control(dialog, id, L"Edit");
      if (candidate && IsWindowVisible(candidate) && IsWindowEnabled(candidate)) {
        if (edit) {
          Fail(b, L"LIVE_COMPONENT_FILENAME_AMBIGUOUS");
          return;
        }
        edit = candidate;
      }
    }
    HWND accept = GetDlgItem(dialog, IDOK);
    auto label = Clean(Text(accept));
    if (!edit || !accept || !IsWindowEnabled(accept) || (label != L"Save" && label != L"Open")) {
      Fail(b, L"LIVE_COMPONENT_FILENAME_UNSUPPORTED");
      return;
    }
    if ((mode == L"cutscene.export" || mode == L"library.export" || mode == L"locale.export") &&
        GetFileAttributesW(LiveFilePath(componentDialog.path).c_str()) != INVALID_FILE_ATTRIBUTES) {
      Fail(b, L"LIVE_COMPONENT_EXPORT_ALREADY_EXISTS");
      return;
    }
    componentDialog.chosenPath =
        mode == L"locale.import" ? componentDialog.path.substr(0, componentDialog.path.size() - 4) +
                                       L"_" + componentDialog.locale + L".txt"
                                 : componentDialog.path;
    SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(componentDialog.chosenPath.c_str()));
    if (Text(edit) != componentDialog.chosenPath) {
      Fail(b, L"LIVE_COMPONENT_FILENAME_WRITE_UNCONFIRMED");
      return;
    }
    SendMessageW(GetParent(edit), WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(edit), EN_CHANGE),
                 reinterpret_cast<LPARAM>(edit));
    if (componentDialog.parent)
      componentDialog.transition = 2;
    componentDialog.fileSubmitted = true;
    PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED),
                 reinterpret_cast<LPARAM>(accept));
    Result(b, L"{\"submitted\":true,\"retryMutation\":false,\"operation\":" +
                  Quote(componentDialog.mode) + L"}");
    return;
  }
  Fail(b, L"LIVE_COMPONENT_OPERATION_UNSUPPORTED");
}

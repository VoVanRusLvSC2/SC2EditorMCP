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

#include "dialog_controls.inc"
#include "dialog_begin.inc"
#include "dialog_response.inc"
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
  if (b->operation == 51)
    return ComponentBegin(b, root, currentEditor, mode, spec, literalBinding, presetBinding,
                          textLiteralRead, textBinding, renameLayout, ui);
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
  return ComponentRespond(b, root, currentEditor, mode, dialog, renameLayout, ui);
}

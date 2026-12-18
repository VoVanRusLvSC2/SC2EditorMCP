// Transfer the original Data XML buffer, then use its native Commit XML Changes.
// No map archive writes, engine offsets, private Toolkit or replacement document.
constexpr size_t kDataXmlLimit = kLiveXmlLimit;
struct DataXmlCommit {
  HWND editor;
  std::wstring title, fingerprint, unit, domain;
  std::wstring beforeFingerprint, token;
  bool groupedHistory = false;
  bool patchHistory = false;
  std::string beforeContents;
  std::string groupedContents;
  bool mapCatalog = false;
};
static std::map<HWND, DataXmlCommit> liveCommittedXml;

struct DataCatalogLabel { const wchar_t *domain, *display, *menu; };
static constexpr DataCatalogLabel kDataCatalogLabels[] = {
  {L"Unit", L"Unit", L"Units"},
  {L"Weapon", L"Weapon", L"Weapons"},
  {L"Effect", L"Effect", L"Effects"},
  {L"Abil", L"Ability", L"Abilities"},
  {L"Actor", L"Actor", L"Actors"},
  {L"Button", L"Button", L"Buttons"},
  {L"Model", L"Model", L"Models"},
  {L"Behavior", L"Behavior", L"Behaviors"},
  {L"Validator", L"Validator", L"Validators"},
  {L"Upgrade", L"Upgrade", L"Upgrades"},
  {L"Requirement", L"Requirement", L"Requirements"},
  {L"RequirementNode", L"Requirement Node", L"Requirement Nodes"},
  {L"Mover", L"Mover", L"Movers"},
  {L"Footprint", L"Footprint", L"Footprints"},
  {L"Sound", L"Sound", L"Sounds"},
  {L"Turret", L"Turret", L"Turrets"},
  {L"Item", L"Item", L"Items"},
  {L"ItemClass", L"Item Class", L"Item Classes"},
  {L"ItemContainer", L"Item Container", L"Item Containers"},
  {L"Loot", L"Loot", L"Loot"},
  {L"Kinetic", L"Kinetic", L"Kinetics"},
  {L"TargetFind", L"Target Find", L"Target Finds"},
  {L"TargetSort", L"Target Sort", L"Target Sorts"},
  {L"Alert", L"Alert", L"Alerts"},
  {L"Race", L"Race", L"Races"},
  {L"User", L"User Type", L"User Types"},
  {L"Hero", L"Hero", L"Heroes"},
  {L"HeroAbil", L"Hero Ability", L"Hero Abilities"},
  {L"HeroStat", L"Hero Statistic", L"Hero Statistics"},
  {L"Talent", L"Talent", L"Talents"},
  {L"TalentProfile", L"Talent Profile", L"Talent Profiles"},
  {L"Accumulator", L"Accumulator", L"Accumulators"},
  {L"PlayerResponse", L"Player Response", L"Player Responses"},
  {L"DataCollection", L"Data Collection", L"Data Collections"},
  {L"ArmyCategory", L"Army Category", L"Army Categories"},
  {L"ArmyUnit", L"Army Unit", L"Army Units"},
  {L"ArmyUpgrade", L"Army Upgrade", L"Army Upgrades"},
  {L"BankCondition", L"Bank Condition", L"Bank Conditions"},
  {L"Campaign", L"Campaign", L"Campaigns"},
  {L"Character", L"Character", L"Characters"},
  {L"Commander", L"Commander", L"Commanders"},
  {L"Conversation", L"Conversation", L"Conversations"},
  {L"ConversationState", L"Conversation State", L"Conversation States"},
  {L"Location", L"Location", L"Locations"},
  {L"Map", L"Map", L"Maps"},
  {L"Objective", L"Objective", L"Objectives"},
  {L"Light", L"Light", L"Lights"},
  {L"TerrainTex", L"Terrain Texture", L"Terrain Textures"},
  {L"Texture", L"Texture", L"Textures"},
  {L"TextureSheet", L"Texture Sheet", L"Texture Sheets"},
  {L"PhysicsMaterial", L"Physics Material", L"Physics Materials"},
  {L"FoW", L"Fog of War Value", L"Fog of War Data"},
  {L"Camera", L"Camera", L"Cameras"},
};

static std::wstring DataCatalogDisplay(const std::wstring &domain) {
  for (const auto& entry : kDataCatalogLabels)
    if (domain == entry.domain)
      return entry.display;
  return domain;
}

static bool DataXmlDomainSelected(HWND root, const std::wstring &domain) {
  return Text(Control(root, 21, L"ComboBox")) == DataCatalogDisplay(domain);
}
static const wchar_t* DataXmlDomainMenu(const std::wstring &domain, bool currentEditor) {
  if (!currentEditor && domain != L"Unit") return nullptr;
  for (const auto& entry : kDataCatalogLabels)
    if (domain == entry.domain)
      return entry.menu;
  return nullptr;
}

static bool DataXmlCatalogContext(HWND root, const std::wstring &domain, const std::wstring &source) {
  return !source.empty() && DataXmlDomainSelected(root, domain) &&
         Text(Control(root, 19, L"ComboBox")) == source && !Inline(root);
}

static bool DataXmlMapSource(HWND root, const std::wstring &source) {
  const auto title = PlacementTitle(Text(root));
  const auto open = title.find(L" - ["), close = title.rfind(L"] - StarCraft II Editor");
  if (open == title.npos || close == title.npos || close <= open + 4) return false;
  const auto slash = title.find_last_of(L"/\\", close);
  const auto start = slash == title.npos || slash < open + 4 ? open + 4 : slash + 1;
  return title.substr(start, close - start) == source;
}

static HWND DataXmlControl(HWND root) {
  HWND found = nullptr;
  for (HWND h : Children(root)) {
    if (!IsWindowVisible(h) || Class(h) != L"Scintilla")
      continue;
    if (found)
      return nullptr;
    found = h;
  }
  return found;
}

static bool DataXmlText(HWND edit, std::string &bytes, std::wstring &text) {
  return LiveXmlText(edit, bytes, text);
}
static std::wstring DataXmlOwnedHistorySide(HWND root, HWND expectedControl = nullptr) {
  const auto found = liveCommittedXml.find(root);
  if (found == liveCommittedXml.end()) return L"";
  const auto &commit = found->second;
  const auto edit = commit.editor;
  if (!commit.groupedHistory || !edit || (expectedControl && expectedControl != edit) ||
      !IsChild(root, edit) || Class(edit) != L"Scintilla" || commit.title != PlacementTitle(Text(root)) ||
      (commit.mapCatalog && !DataXmlCatalogContext(root, commit.domain, commit.unit)) ||
      SendMessageW(edit, 2140, 0, 0)) return L"";
  std::string bytes;
  std::wstring text;
  if (!DataXmlText(edit, bytes, text)) return L"";
  const auto fingerprint = PlacementHash(text);
  if (commit.fingerprint == fingerprint) return L"after";
  if (commit.beforeFingerprint == fingerprint) return L"before";
  return L"";
}

static bool DataXmlPendingManual(HWND root) {
  auto edit = DataXmlControl(root);
  if (!edit || !SendMessageW(edit, 2159, 0, 0))
    return false;
  const auto known = liveCommittedXml.find(root);
  if (known == liveCommittedXml.end() || known->second.title != PlacementTitle(Text(root)) ||
      !DataXmlDomainSelected(root, known->second.domain) ||
      (known->second.mapCatalog && !DataXmlCatalogContext(root, known->second.domain, known->second.unit)))
    return true;
  std::string bytes;
  std::wstring text;
  return !DataXmlText(edit, bytes, text) ||
      (PlacementHash(text) != known->second.fingerprint && DataXmlOwnedHistorySide(root, edit).empty());
}

static std::wstring DataXmlTransfer(const wchar_t *token, bool candidate) {
  return LiveXmlTransfer(token, L"data", candidate);
}

static void ExportDataXmlSnapshot(LiveDataRequest *request, const std::string &bytes,
                                  const std::wstring &text, const std::wstring &fingerprint, bool modified) {
  // Opt-in only. Older hosts expect a file and older adapters ignore this
  // read-only hint. Never drop control characters during JSON quoting.
  if (std::wstring(request->expected) == L"inline-xml-v1" && bytes.size() <= 24000 &&
      std::none_of(text.begin(), text.end(), [](wchar_t c) {
        return c < 32 && c != L'\t' && c != L'\r' && c != L'\n';
      })) {
    auto json = L"{\"snapshotExported\":true,\"fingerprint\":" + Quote(fingerprint) +
        L",\"bytes\":" + std::to_wstring(bytes.size()) + L",\"bufferModified\":" +
        std::wstring(modified ? L"true" : L"false") + L",\"mapMutation\":false,\"inlineXml\":" +
        Quote(text) + L"}";
    if (json.size() < 30000) {
      Result(request, json);
      return;
    }
  }
  const auto file = DataXmlTransfer(request->token, false);
  if (file.empty()) {
    Fail(request, L"LIVE_DATA_XML_TRANSFER_PATH_INVALID"); return;
  }
  HANDLE handle = CreateFileW(LiveFilePath(file).c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr,
                              CREATE_NEW, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (handle == INVALID_HANDLE_VALUE) {
    Fail(request, L"LIVE_DATA_XML_SNAPSHOT_CREATE_FAILED"); return;
  }
  DWORD written = 0;
  const bool ok = WriteFile(handle, bytes.data(), DWORD(bytes.size()), &written, nullptr) &&
      written == bytes.size();
  CloseHandle(handle);
  if (!ok) {
    Fail(request, L"LIVE_DATA_XML_SNAPSHOT_WRITE_FAILED"); return;
  }
  Result(request, L"{\"snapshotExported\":true,\"fingerprint\":" + Quote(fingerprint) +
      L",\"bytes\":" + std::to_wstring(bytes.size()) + L",\"bufferModified\":" +
      std::wstring(modified ? L"true" : L"false") + L",\"mapMutation\":false}");
}

static void DataXmlExecute(LiveDataRequest *b, HWND root, bool currentEditor) {
  if (b->pid != GetCurrentProcessId() || !IsWindow(root) ||
      PlacementTitle(Text(root)) != PlacementTitle(b->title) ||
      Text(root).rfind(L"Data - [", 0) != 0 || !IsWindowEnabled(root)) {
    Fail(b, L"LIVE_DATA_XML_CONTEXT_CHANGED");
    return;
  }
  const std::wstring action = b->field;
  const std::wstring domain = b->value[0] ? b->value : L"Unit";
  const bool localCatalog = action == L"local_catalog";
  if (localCatalog && (!currentEditor || !DataXmlDomainMenu(domain, true))) {
    Fail(b, L"LIVE_DATA_XML_DOMAIN_UNSUPPORTED");
    return;
  }
  if (localCatalog && !DataXmlMapSource(root, b->unit)) {
    Fail(b, L"LIVE_DATA_XML_LOCAL_CATALOG_SOURCE_UNAVAILABLE");
    return;
  }
  if (b->operation == 42) {
    // Deliberately explicit view selection. Existing uncommitted XML is preserved.
    HWND existing = DataXmlControl(root);
    if (existing && SendMessageW(existing, 2159, 0, 0) && (!localCatalog || DataXmlPendingManual(root))) {
      Fail(b, L"LIVE_DATA_XML_UNCOMMITTED_USER_BUFFER");
      return;
    }
    SetActiveWindow(root);
    if (localCatalog) {
      if (Inline(root) || (!DataXmlDomainSelected(root, domain) && !Invoke(root, DataXmlDomainMenu(domain, true)))) {
        Fail(b, L"LIVE_DATA_XML_LOCAL_CATALOG_VIEW_UNAVAILABLE");
        return;
      }
      const auto source = Control(root, 19, L"ComboBox");
      const auto index = source && b->unit[0] ? SendMessageW(source, CB_FINDSTRINGEXACT, WPARAM(-1),
        reinterpret_cast<LPARAM>(b->unit)) : CB_ERR;
      if (index == CB_ERR || SendMessageW(source, CB_FINDSTRINGEXACT, index,
          reinterpret_cast<LPARAM>(b->unit)) != index) {
        Fail(b, L"LIVE_DATA_XML_LOCAL_CATALOG_SOURCE_UNAVAILABLE");
        return;
      }
      if (Text(source) != b->unit) {
        if (SendMessageW(source, CB_SETCURSEL, index, 0) != index) {
          Fail(b, L"LIVE_DATA_XML_LOCAL_CATALOG_SOURCE_UNAVAILABLE");
          return;
        }
        SendMessageW(GetParent(source), WM_COMMAND, MAKEWPARAM(19, CBN_SELCHANGE), reinterpret_cast<LPARAM>(source));
      }
      if (!DataXmlCatalogContext(root, domain, b->unit)) {
        Fail(b, L"LIVE_DATA_XML_LOCAL_CATALOG_SOURCE_UNAVAILABLE");
        return;
      }
    }
    if (!Invoke(root, L"XML View", true)) {
      Fail(b, L"LIVE_DATA_XML_VIEW_UNAVAILABLE");
      return;
    }
    Result(b, L"{\"xmlViewRequested\":true,\"mapMutation\":false}");
    return;
  }
  HWND edit = DataXmlControl(root);
  if (b->operation == 40 && std::wstring(b->field) == L"messages") {
    std::wstring out = L"{\"windows\":[";
    bool comma = false;
    for (HWND message : Roots())
      if (IsWindowVisible(message) && Text(message) == L"Messages - StarCraft II Editor") {
        if (comma)
          out += L",";
        comma = true;
        out += L"{\"title\":" + Quote(Text(message)) + L",\"controls\":[";
        bool childComma = false;
        for (HWND h : Children(message))
          if (IsWindowVisible(h)) {
            if (childComma)
              out += L",";
            childComma = true;
            out += L"{\"type\":" + Quote(Class(h)) + L",\"text\":" + Quote(Text(h)) +
                   L",\"table\":" + (Class(h) == L"SysListView32" ? Table(h, 32) : L"null") + L"}";
          }
        out += L"]}";
      }
    Result(
        b,
        out +
            L"],\"sourceCoverage\":\"visible_original_Messages_window_only\",\"mapMutation\":false}");
    return;
  }
  if (!DataXmlDomainMenu(domain, currentEditor)) {
    Fail(b, L"LIVE_DATA_XML_DOMAIN_UNSUPPORTED");
    return;
  }
  if (b->operation == 41 && action == L"remove_unit") {
    const auto list = Control(root, 1025, L"SysListView32");
    if (!currentEditor || domain != L"Unit" || !DataXmlMapSource(root, b->expected) ||
        !DataXmlCatalogContext(root, domain, b->expected) || DataXmlPendingManual(root) ||
        !list || !Selected(root, b->unit) || !LocalSource(root, b->unit)) {
      Fail(b, L"LIVE_DATA_UNIT_REMOVAL_CONTEXT_CHANGED");
      return;
    }
    SetActiveWindow(root);
    SetFocus(list);
    if (GetFocus() != list || !Selected(root, b->unit) || !LocalSource(root, b->unit) ||
        !Invoke(root, L"Remove Unit")) {
      Fail(b, L"LIVE_DATA_UNIT_REMOVE_COMMAND_UNAVAILABLE");
      return;
    }
    Result(b, L"{\"unitRemovalSubmitted\":true,\"retryMutation\":false}");
    return;
  }
  if (b->operation == 40 && std::wstring(b->field) == L"status") {
    Result(b, L"{\"xmlControl\":" + std::wstring(edit ? L"true" : L"false") + L",\"modified\":" +
                  std::to_wstring(edit ? SendMessageW(edit, 2159, 0, 0) : -1) + L",\"readOnly\":" +
                  std::to_wstring(edit ? SendMessageW(edit, 2140, 0, 0) : -1) + L",\"selected\":" +
                  std::wstring(DataXmlDomainSelected(root, domain) && Selected(root, b->unit) ? L"true" : L"false") + L",\"mapLocal\":" +
                  std::wstring(DataXmlDomainSelected(root, domain) && LocalSource(root, b->unit) ? L"true" : L"false") +
                  L",\"mapMutation\":false}");
    return;
  }
  if (b->operation == 40 && action == L"history_ownership") {
    const auto side = currentEditor ? DataXmlOwnedHistorySide(root) : L"";
    Result(b, L"{\"side\":" + Quote(side) +
        L",\"token\":" + Quote(side.empty() ? L"" : liveCommittedXml.at(root).token) +
        L",\"patch\":" + std::wstring(!side.empty() && liveCommittedXml.at(root).patchHistory ? L"true" : L"false") + L"}");
    return;
  }
  const bool undoModel = action == L"prepare_model_undo" || action == L"apply_model_undo";
  const bool redoModel = action == L"prepare_model_redo" || action == L"apply_model_redo";
  if (b->operation == 40 && (undoModel || redoModel)) {
    const auto found = liveCommittedXml.find(root);
    if (!currentEditor || found == liveCommittedXml.end() || found->second.token != b->token ||
        (undoModel && !found->second.patchHistory) ||
        DataXmlOwnedHistorySide(root) != (undoModel ? L"after" : L"before")) {
      Fail(b, L"LIVE_DATA_MODEL_HISTORY_CONTEXT_CHANGED"); return;
    }
    const auto &commit = found->second;
    const auto buffer = commit.editor;
    const auto historyCommand = Command(root, GetMenu(root), commit.patchHistory ? L"Undo Typing" : L"Redo Typing");
    if (!historyCommand.id || (GetMenuState(historyCommand.menu, historyCommand.position, MF_BYPOSITION) &
                               (MF_DISABLED | MF_GRAYED)) ||
        !DataXmlDomainSelected(root, commit.domain) || !LocalSource(root, commit.unit.c_str()) ||
        (!commit.patchHistory && SendMessageW(buffer, 2159, 0, 0))) {
      Fail(b, L"LIVE_DATA_MODEL_HISTORY_CONTEXT_CHANGED"); return;
    }
    const auto selected = Selected(root, commit.unit.c_str());
    const bool ready = IsWindowVisible(buffer) && selected;
    if (action == L"prepare_model_redo" || action == L"prepare_model_undo") {
      if (!ready && !selected) {
        const auto row = UnitRow(root, commit.unit.c_str());
        if (row < 0 || !PlacementSelectListRow(Control(root, 1025, L"SysListView32"), row)) {
          Fail(b, L"LIVE_DATA_MODEL_REDO_ANCHOR_UNAVAILABLE"); return;
        }
      } else if (!ready && !Invoke(root, L"XML View", true)) {
        Fail(b, L"LIVE_DATA_MODEL_REDO_VIEW_UNAVAILABLE"); return;
      }
      Result(b, ready ? L"{\"ready\":true}" : L"{\"ready\":false}");
      return;
    }
    const auto &contents = undoModel ? commit.beforeContents : commit.groupedContents;
    if (!ready || contents.empty()) {
      Fail(b, L"LIVE_DATA_MODEL_HISTORY_VIEW_UNAVAILABLE"); return;
    }
    // Stock text history can advance without restoring Data values. Apply the
    // verified side through the original semantic commit in the same window.
    SetActiveWindow(root);
    SetFocus(buffer);
    SendMessageW(buffer, 2181, 0, reinterpret_cast<LPARAM>(contents.c_str()));
    if (!Invoke(root, L"Commit XML Changes") ||
        DataXmlOwnedHistorySide(root, buffer) != (undoModel ? L"before" : L"after")) {
      Fail(b, L"LIVE_DATA_MODEL_HISTORY_UNCONFIRMED"); return;
    }
    Result(b, L"{\"modelHistorySubmitted\":true}");
    return;
  }
  if (b->operation == 40 && (action == L"arm_model_history" || action == L"arm_model_patch_history")) {
    const auto found = liveCommittedXml.find(root);
    if (!currentEditor || found == liveCommittedXml.end()) {
      Fail(b, L"LIVE_DATA_MODEL_HISTORY_UNCONFIRMED"); return;
    }
    auto &commit = found->second;
    const auto buffer = commit.editor;
    std::string bytes;
    std::wstring text;
    if (!buffer || !IsChild(root, buffer) || Class(buffer) != L"Scintilla" ||
        commit.title != PlacementTitle(Text(root)) || Text(root).find(L"*]") == std::wstring::npos ||
        commit.unit != b->unit || commit.domain != domain || commit.token != b->token ||
        commit.fingerprint != b->expected || SendMessageW(buffer, 2140, 0, 0) ||
        !SendMessageW(buffer, 2159, 0, 0) || !DataXmlText(buffer, bytes, text) ||
        PlacementHash(text) != commit.fingerprint) {
      Fail(b, L"LIVE_DATA_MODEL_HISTORY_UNCONFIRMED"); return;
    }
    commit.groupedHistory = true;
    commit.patchHistory = action == L"arm_model_patch_history";
    if (!commit.patchHistory) commit.beforeContents.clear();
    commit.groupedContents = std::move(bytes);
    Result(b, L"{\"modelHistoryArmed\":true}");
    return;
  }
  if (b->operation == 40 && (action == L"persisted_status" || action == L"persisted_export" ||
                             action == L"mark_persisted")) {
    const auto committed = liveCommittedXml.find(root);
    const auto side = currentEditor ? DataXmlOwnedHistorySide(root) : L"";
    const bool grouped = side == L"after" || (side == L"before" && committed->second.patchHistory);
    const auto fingerprint = committed == liveCommittedXml.end() ? L"" :
        side == L"before" && grouped ? committed->second.beforeFingerprint : committed->second.fingerprint;
    if (grouped) edit = committed->second.editor;
    std::string bytes;
    std::wstring text;
    const bool exact = committed != liveCommittedXml.end() && edit &&
        !SendMessageW(edit, 2140, 0, 0) && SendMessageW(edit, 2159, 0, 0) &&
        (grouped || (Text(root) == committed->second.title &&
                     DataXmlDomainSelected(root, committed->second.domain) &&
                     Selected(root, committed->second.unit.c_str()) &&
                     LocalSource(root, committed->second.unit.c_str()))) &&
        DataXmlText(edit, bytes, text) &&
        PlacementHash(text) == fingerprint;
    if (action == L"persisted_status") {
      Result(b, L"{\"unit\":" + Quote(exact ? committed->second.unit : L"") +
                    L",\"domain\":" + Quote(exact ? committed->second.domain : L"Unit") +
                    L",\"catalog\":" + std::wstring(exact && committed->second.mapCatalog ? L"true" : L"false") +
                    L",\"grouped\":" + std::wstring(exact && grouped ? L"true" : L"false") + L"}");
      return;
    }
    if (!exact || committed->second.unit != b->unit || committed->second.domain != domain) {
      Fail(b, L"LIVE_DATA_PERSISTED_BUFFER_CHANGED");
      return;
    }
    if (action == L"persisted_export") {
      ExportDataXmlSnapshot(b, bytes, text, fingerprint, true);
      return;
    }
    if (fingerprint != b->expected) {
      Fail(b, L"LIVE_DATA_PERSISTED_BUFFER_CHANGED"); return;
    }
    // The full buffer was compared against the stable saved catalog.
    SendMessageW(edit, 2014, 0, 0); // SCI_SETSAVEPOINT
    if (SendMessageW(edit, 2159, 0, 0)) {
      Fail(b, L"LIVE_DATA_PERSISTED_BUFFER_UNCONFIRMED");
      return;
    }
    if (!committed->second.groupedHistory) liveCommittedXml.erase(committed);
    Result(b, L"{\"persistedBufferAcknowledged\":true,\"mapMutation\":false}");
    return;
  }
  const bool selectedContext = localCatalog ? DataXmlCatalogContext(root, domain, b->unit) && !DataXmlPendingManual(root) :
      DataXmlDomainSelected(root, domain) && Selected(root, b->unit) && LocalSource(root, b->unit);
  if (!edit || SendMessageW(edit, 2140, 0, 0) || !selectedContext) {
    Fail(b, L"LIVE_DATA_XML_COMMITTED_LOCAL_SOURCE_REQUIRED");
    return;
  }
  std::string bytes;
  std::wstring text;
  if (!DataXmlText(edit, bytes, text)) {
    Fail(b, L"LIVE_DATA_XML_BUFFER_BOUND");
    return;
  }
  const auto fingerprint = PlacementHash(text);
  if (b->operation == 40) {
    const bool modified = SendMessageW(edit, 2159, 0, 0) != 0;
    ExportDataXmlSnapshot(b, bytes, text, fingerprint, modified);
    return;
  }
  if (b->operation != 41 || fingerprint != b->expected) {
    Fail(b, L"LIVE_DATA_XML_STALE_BUFFER");
    return;
  }
  const auto file = DataXmlTransfer(b->token, true);
  HANDLE handle = file.empty()
                      ? INVALID_HANDLE_VALUE
                      : CreateFileW(LiveFilePath(file).c_str(), GENERIC_READ, FILE_SHARE_READ,
                                    nullptr, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (handle == INVALID_HANDLE_VALUE) {
    Fail(b, L"LIVE_DATA_XML_CANDIDATE_UNAVAILABLE");
    return;
  }
  BY_HANDLE_FILE_INFORMATION info{};
  LARGE_INTEGER length{};
  bool valid =
      GetFileInformationByHandle(handle, &info) &&
      !(info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) &&
      GetFileSizeEx(handle, &length) && length.QuadPart > 0 && length.QuadPart <= kDataXmlLimit;
  std::vector<char> candidate(valid ? size_t(length.QuadPart) + 1 : 1);
  DWORD read = 0;
  valid = valid && ReadFile(handle, candidate.data(), DWORD(length.QuadPart), &read, nullptr) &&
          read == length.QuadPart;
  CloseHandle(handle);
  if (!valid ||
      std::find(candidate.begin(), candidate.begin() + read, '\0') != candidate.begin() + read ||
      !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, candidate.data(), int(read), nullptr,
                           0)) {
    Fail(b, L"LIVE_DATA_XML_CANDIDATE_INVALID");
    return;
  }
  SetActiveWindow(root);
  SetFocus(edit);
  // One owned buffer write and one original semantic commit, never a retry.
  SendMessageW(edit, 2181, 0, reinterpret_cast<LPARAM>(candidate.data())); // SCI_SETTEXT
  if (!Invoke(root, L"Commit XML Changes")) {
    Fail(b, L"LIVE_DATA_XML_COMMIT_UNCERTAIN_PRESERVE_BUFFER");
    return;
  }
  // The native semantic commit may leave SCI_GETMODIFY set. Only this exact
  // tool-owned committed buffer qualifies; later user text remains protected.
  std::string committedBytes;
  std::wstring committedText;
  if (DataXmlText(edit, committedBytes, committedText))
    liveCommittedXml[root] = {edit, PlacementTitle(Text(root)), PlacementHash(committedText), b->unit, domain,
                             fingerprint, b->token, false, false, std::move(bytes), {}, localCatalog};
  Result(
      b,
      L"{\"commitRequested\":true,\"retryMutation\":false,\"verification\":\"fresh_native_xml_required\"}");
}

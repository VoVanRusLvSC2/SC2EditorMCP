// Confirm an exact trigger text key against Galaxy emitted from the current GUI.
static bool TriggerTextKeyValid(const std::wstring &key) {
  constexpr auto prefix = L"Param/Value/";
  const auto hexId = [](const std::wstring &value) {
    return value.size() == 8 && std::all_of(value.begin(), value.end(), [](wchar_t c) {
      return (c >= L'0' && c <= L'9') || (c >= L'A' && c <= L'F');
    });
  };
  if (key.rfind(prefix, 0) != 0) return false;
  const auto value = key.substr(wcslen(prefix));
  if (hexId(value)) return true;
  if (value.rfind(L"lib_", 0) != 0) return false;
  const auto separator = value.find(L'_', 4);
  if (separator == value.npos || separator <= 4 || separator > 12 || !hexId(value.substr(separator + 1))) return false;
  const auto library = value.substr(4, separator - 4);
  return hexId(library) || std::all_of(library.begin(), library.end(), [](wchar_t c) { return c >= L'0' && c <= L'9'; });
}

struct TriggerTextTreePosition {
  std::vector<TriggerGraphRow> rows;
  int caret = -1;
};

static TriggerTextTreePosition TriggerTextTreeCaret(HWND tree) {
  TriggerTextTreePosition position;
  if (!tree || !IsWindowVisible(tree)) return position;
  position.rows = TriggerGraphRows(tree);
  const auto caret = SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0);
  for (int index = 0; index < static_cast<int>(position.rows.size()); ++index) {
    if (reinterpret_cast<LPARAM>(position.rows[index].handle) == caret) {
      position.caret = index;
      break;
    }
  }
  return position;
}

static bool TriggerTextSamePosition(const TriggerTextTreePosition &before, const TriggerTextTreePosition &after) {
  return before.caret >= 0 && before.caret == after.caret && before.rows.size() == after.rows.size() &&
      std::equal(before.rows.begin(), before.rows.end(), after.rows.begin(), [](const auto &left, const auto &right) {
        return left.parent == right.parent && left.depth == right.depth && left.stateImage == right.stateImage;
      });
}

static int TriggerTextRawView(HWND root) {
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto command = Command(root, menu, L"View Raw Data");
  if (!command.id) return -1;
  const auto state = GetMenuState(command.menu, command.position, MF_BYPOSITION);
  if (state == UINT(-1) || (state & (MF_DISABLED | MF_GRAYED))) return -1;
  return (state & MF_CHECKED) ? 1 : 0;
}

static void TriggerLocalizedTextKey(LiveDataRequest *request, HWND root) {
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || TriggerPendingUserInput(root)) {
    Fail(request, L"LIVE_TRIGGER_TEXT_KEY_CONTEXT_REQUIRED");
    return;
  }
  const auto tree = [&](int id) { return TriggerControlTree(root, id); };
  const auto fingerprints = [&]() {
    const auto leftTree = tree(28), detailTree = tree(134), parameterTree = tree(468);
    if (!leftTree || !detailTree || !parameterTree) return std::wstring{};
    const auto left = ModuleTree(leftTree).hash, details = ModuleTree(detailTree).hash, parameters = ModuleTree(parameterTree).hash;
    return left.empty() || details.empty() || parameters.empty() ? L"" : left + L":" + details + L":" + parameters;
  };
  const auto originalView = TriggerTextRawView(root);
  const auto history = TriggerEditHistoryState(root);
  const auto expected = fingerprints();
  const auto beforeOwner = TriggerTextTreeCaret(tree(28));
  const auto beforeItem = TriggerTextTreeCaret(tree(134));
  const auto beforeParameter = TriggerTextTreeCaret(tree(468));
  if (originalView < 0 || history.empty() || expected.empty() || expected != request->expected || beforeOwner.caret < 0 ||
      beforeItem.caret < 0 || beforeParameter.caret < 0 ||
      std::to_wstring(reinterpret_cast<uintptr_t>(beforeParameter.rows[beforeParameter.caret].handle)) != request->unit) {
    Fail(request, L"LIVE_TRIGGER_TEXT_KEY_SELECTION_CHANGED");
    return;
  }
  // The original Raw Data view exposes the exact key on the selected leaf.
  const bool rawViewReady = originalView == 1 || (InvokeTriggerRawView(root) && TriggerTextRawView(root) == 1);
  std::wstring key;
  bool positionVerified = false;
  if (rawViewReady) {
    const auto rawParameter = TriggerTextTreeCaret(tree(468));
    positionVerified = TriggerTextSamePosition(beforeOwner, TriggerTextTreeCaret(tree(28))) &&
        TriggerTextSamePosition(beforeItem, TriggerTextTreeCaret(tree(134))) &&
        TriggerTextSamePosition(beforeParameter, rawParameter);
    if (positionVerified) {
      const auto &label = rawParameter.rows[rawParameter.caret].text;
      const auto separator = label.find(L": ");
      const auto leaf = std::none_of(rawParameter.rows.begin(), rawParameter.rows.end(), [&](const auto &row) {
        return row.parent == rawParameter.caret;
      });
      if (leaf && separator != label.npos) {
        const auto candidate = label.substr(separator + 2);
        if (TriggerTextKeyValid(candidate)) key = candidate;
      }
    }
  }
  const auto currentView = TriggerTextRawView(root);
  const bool restored = currentView == originalView ||
      (currentView == 1 && originalView == 0 && InvokeTriggerRawView(root) && TriggerTextRawView(root) == 0);
  const auto restoredPosition = [&](int id, const TriggerTextTreePosition &before) {
    const auto after = TriggerTextTreeCaret(tree(id));
    return TriggerTextSamePosition(before, after) && TriggerGraphShape(before.rows) == TriggerGraphShape(after.rows);
  };
  if (!restored || PlacementTitle(Text(root)) != PlacementTitle(request->title) ||
      history != TriggerEditHistoryState(root) ||
      !restoredPosition(28, beforeOwner) || !restoredPosition(134, beforeItem) || !restoredPosition(468, beforeParameter)) {
    InvalidateTriggerRawView(root);
    Fail(request, L"LIVE_TRIGGER_TEXT_KEY_VIEW_RESTORE_UNCONFIRMED");
    return;
  }
  if (!rawViewReady || !positionVerified) {
    Fail(request, L"LIVE_TRIGGER_TEXT_KEY_RAW_SELECTION_CHANGED");
    return;
  }
  Result(request, L"{\"key\":" + (key.empty() ? L"null" : Quote(key)) + L",\"mapMutation\":false}");
}


static bool TriggerSourceHasExternalKey(const std::string &source, const std::string &key) {
  constexpr auto function = "StringExternal";
  const auto boundary = [](char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
  };
  for (size_t pos = 0; pos < source.size();) {
    if (source.compare(pos, 2, "//") == 0) {
      pos = source.find_first_of("\r\n", pos + 2);
    } else if (source.compare(pos, 2, "/*") == 0) {
      const auto end = source.find("*/", pos + 2);
      pos = end == source.npos ? end : end + 2;
    } else if (source[pos] == '"') {
      ++pos;
      while (pos < source.size()) {
        const auto c = source[pos++];
        if (c == '"') break;
        if (c == '\\' && pos < source.size()) ++pos;
      }
    } else {
      constexpr size_t length = sizeof("StringExternal") - 1;
      if ((!pos || !boundary(source[pos - 1])) && source.compare(pos, length, function) == 0) {
        auto cursor = source.find_first_not_of(" \t\r\n", pos + length);
        if (cursor < source.size() && source[cursor] == '(') {
          cursor = source.find_first_not_of(" \t\r\n", cursor + 1);
          if (cursor < source.size() && source[cursor] == '"' &&
              source.compare(cursor + 1, key.size(), key) == 0 &&
              cursor + 1 + key.size() < source.size() && source[cursor + 1 + key.size()] == '"') {
            cursor = source.find_first_not_of(" \t\r\n", cursor + key.size() + 2);
            if (cursor < source.size() && source[cursor] == ')') return true;
          }
        }
      }
      ++pos;
    }
  }
  return false;
}

static std::vector<HWND> TriggerScriptViewers() {
  std::vector<HWND> windows;
  for (const auto hwnd : Roots())
    if (IsWindowVisible(hwnd) && Class(hwnd) == L"#32770" && Text(hwnd) == L"Script Test - StarCraft II Editor")
      windows.push_back(hwnd);
  return windows;
}

static void TriggerLocalizedTextSource(LiveDataRequest *request, HWND root) {
  const std::wstring key = request->unit;
  HWND left = Control(root, 28, L"SysTreeView32");
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || !left || !IsWindowVisible(left) ||
      !TriggerTextKeyValid(key) || !TriggerGraphSingleSelection(left) || TriggerPendingUserInput(root) ||
      !TriggerScriptViewers().empty()) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SOURCE_CONTEXT_REQUIRED");
    return;
  }
  const auto caret = SendMessageW(left, TVM_GETNEXTITEM, TVGN_CARET, 0);
  const auto fingerprint = ModuleTree(left).hash;
  if (!caret || request->value != std::to_wstring(static_cast<uintptr_t>(caret)) ||
      fingerprint.empty() || fingerprint != request->expected ||
      SendMessageW(left, TVM_GETNEXTITEM, TVGN_PARENT, caret) || GetFocus() != left) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SOURCE_SELECTION_CHANGED");
    return;
  }
  if (!Invoke(root, L"View Script")) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SOURCE_UNAVAILABLE");
    return;
  }
  const auto windows = TriggerScriptViewers();
  if (windows.size() != 1) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SOURCE_VIEW_UNCONFIRMED");
    return;
  }
  const auto viewer = windows.front();
  HWND editor = nullptr;
  LONGLONG largest = 0;
  bool ambiguous = false;
  for (const auto control : Children(viewer)) {
    RECT bounds{};
    if (!IsWindowVisible(control) || Class(control) != L"Scintilla" || !GetClientRect(control, &bounds)) continue;
    const auto area = static_cast<LONGLONG>(bounds.right - bounds.left) * (bounds.bottom - bounds.top);
    if (area > largest) {
      largest = area;
      editor = control;
      ambiguous = false;
    } else if (area > 0 && area == largest) {
      ambiguous = true;
    }
  }
  const auto length = editor ? SendMessageW(editor, 2183, 0, 0) : 0;
  bool read = false, found = false;
  if (!ambiguous && length > 0 && length <= 512 * 1024 && SendMessageW(editor, 2137, 0, 0) == 65001) {
    std::string source(static_cast<size_t>(length) + 1, '\0');
    SendMessageW(editor, 2182, source.size(), reinterpret_cast<LPARAM>(source.data()));
    if (SendMessageW(editor, 2183, 0, 0) == length && source.find('\0') == static_cast<size_t>(length)) {
      read = true;
      std::string ascii;
      for (const auto c : key) ascii.push_back(static_cast<char>(c));
      found = TriggerSourceHasExternalKey(source, ascii);
    }
  }
  SendMessageW(viewer, WM_CLOSE, 0, 0);
  if (!read || IsWindowVisible(viewer) || PlacementTitle(Text(root)) != PlacementTitle(request->title) ||
      fingerprint != ModuleTree(left).hash || !IsWindowEnabled(root)) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SOURCE_VIEW_UNCONFIRMED");
    return;
  }
  Result(request, found ? L"{\"keyPresent\":true,\"mapMutation\":false}" :
                          L"{\"keyPresent\":false,\"mapMutation\":false}");
}

static HWND TriggerTextModule(HWND root) {
  const auto title = PlacementTitle(Text(root));
  constexpr auto prefix = L"Triggers - [";
  if (title.rfind(prefix, 0) != 0) return nullptr;

  const auto expected = L"Text - [" + title.substr(wcslen(prefix));
  HWND found = nullptr;
  for (const auto hwnd : Roots()) {
    if (!IsWindowVisible(hwnd) || PlacementTitle(Text(hwnd)) != expected) continue;
    if (found || !IsWindowEnabled(hwnd)) return nullptr;
    found = hwnd;
  }
  return found;
}

static bool TriggerTextSafeValue(const std::wstring &text) {
  return text.size() <= 499 && std::none_of(text.begin(), text.end(), [](wchar_t c) { return c < 32 || c == 127; });
}

static bool TriggerTextLocalSource(HWND root, HWND source) {
  const auto title = PlacementTitle(Text(root));
  const auto start = title.find(L" - ["), end = title.rfind(L']');
  if (start == title.npos || end == title.npos || end <= start + 4) return false;
  const auto document = title.substr(start + 4, end - start - 4);
  const auto leaf = document.substr(document.find_last_of(L"/\\") + 1);
  // A map source is local to this document. Dependencies are mod sources.
  if (leaf.size() <= 7 || _wcsicmp(leaf.c_str() + leaf.size() - 7, L".SC2Map")) return false;
  const auto current = Text(source);
  return current.substr(current.find_last_of(L"/\\") + 1) == leaf;
}

static LRESULT TriggerTextSelected(HWND list) {
  return SendMessageW(list, LVM_GETNEXTITEM, WPARAM(-1), LVNI_SELECTED);
}

static bool TriggerTextSelect(HWND list, int index) {
  LVITEMW item{};
  item.stateMask = LVIS_SELECTED | LVIS_FOCUSED;
  SendMessageW(list, LVM_SETITEMSTATE, WPARAM(-1), reinterpret_cast<LPARAM>(&item));
  if (index >= 0) {
    item.state = item.stateMask;
    if (!SendMessageW(list, LVM_SETITEMSTATE, index, reinterpret_cast<LPARAM>(&item))) return false;
  }
  return TriggerTextSelected(list) == index;
}

static bool TriggerTextFilter(HWND search, const std::wstring &query) {
  if (Text(search) == query) return true;
  if (!SendMessageW(search, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(query.c_str())) || Text(search) != query)
    return false;
  SendMessageW(GetParent(search), WM_COMMAND, MAKEWPARAM(16, EN_CHANGE), reinterpret_cast<LPARAM>(search));
  return true;
}

struct LocalizedTextView {
  HWND search, source, list, entry;
};
struct LocalizedTextFilterLease {
  HWND root = nullptr;
  std::wstring token, key, locale, originalQuery, query, selectedLabel, selectedId;
  LRESULT originalModified = 0, selected = -1;
  ULONGLONG deadline = 0;
  bool rowSelected = false, ready = false;
};
static thread_local LocalizedTextFilterLease localizedTextFilter;

static LocalizedTextView TriggerLocalizedTextView(HWND root) {
  const auto module = TriggerTextModule(root);
  if (!module) return {};
  return {Control(module, 16, L"Edit"), Control(module, 14, L"ComboBox"),
          Control(module, 23, L"SysListView32"), Control(module, 25, L"RichEdit20W")};
}

static bool TriggerTextViewCurrent(HWND root, const LocalizedTextView &view, const std::wstring &locale) {
  std::wstring active, registered;
  const auto visible = [](HWND control) { return control && IsWindowVisible(control) && IsWindowEnabled(control); };
  return visible(view.search) && visible(view.source) && visible(view.list) && visible(view.entry) &&
      TriggerTextLocalSource(root, view.source) && !(GetWindowLongW(view.entry, GWL_STYLE) & ES_READONLY) &&
      !TriggerPendingUserInput(root) && !GetCapture() &&
      !(GetFocus() == view.entry && SendMessageW(view.entry, EM_GETMODIFY, 0, 0)) &&
      !(GetFocus() == view.search && SendMessageW(view.search, EM_GETMODIFY, 0, 0)) &&
      !ReadTriggerLocales(root, active, registered) && locale == active;
}

static void TriggerLocalizedTextFilter(LiveDataRequest *request, HWND root) {
  auto &lease = localizedTextFilter;
  const std::wstring key = request->unit, locale = request->value, token = request->token;
  const bool restore = std::wstring(request->field) == L"trigger_localized_text_restore";
  const auto view = TriggerLocalizedTextView(root);
  if (!TriggerTextKeyValid(key) || token.size() != 36 || !TriggerTextViewCurrent(root, view, locale)) {
    Fail(request, L"LIVE_TRIGGER_TEXT_LOCALE_CONTEXT_REQUIRED");
    return;
  }
  const bool owned = lease.root == root && lease.token == token && lease.key == key && lease.locale == locale;
  if (restore) {
    if (!owned || Text(view.search) != lease.query || !TriggerTextFilter(view.search, lease.originalQuery)) {
      if (owned) lease = {};
      Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_RESTORE_UNCONFIRMED");
      return;
    }
    SendMessageW(view.search, EM_SETMODIFY, lease.originalModified, 0);
    const auto selected = lease.selected;
    if (selected < 0 ||
        (selected < SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0) &&
         Cell(view.list, static_cast<int>(selected), 0) == lease.selectedLabel &&
         Cell(view.list, static_cast<int>(selected), 1) == lease.selectedId))
      TriggerTextSelect(view.list, static_cast<int>(selected));
    lease = {};
    Result(request, L"{\"status\":\"restored\"}");
    return;
  }
  if (lease.root && !owned && GetTickCount64() < lease.deadline) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_BUSY");
    return;
  }
  if (!owned) {
    const auto query = Text(view.search);
    const auto selected = TriggerTextSelected(view.list);
    const auto count = SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0);
    if (query.size() > 511 || count < 0 || count > 10000 || selected >= count ||
        (selected >= 0 && SendMessageW(view.list, LVM_GETNEXTITEM, selected, LVNI_SELECTED) != -1)) {
      Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_CHANGED");
      return;
    }
    lease = {root, token, key, locale, query, L"@" + token + L"@",
             selected < 0 ? L"" : Cell(view.list, static_cast<int>(selected), 0),
             selected < 0 ? L"" : Cell(view.list, static_cast<int>(selected), 1),
             SendMessageW(view.search, EM_GETMODIFY, 0, 0), selected, GetTickCount64() + 15000, false, false};
    if (!TriggerTextFilter(view.search, lease.query)) {
      lease = {};
      Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_UNAVAILABLE");
      return;
    }
  } else {
    if (Text(view.search) != lease.query || GetTickCount64() >= lease.deadline) {
      Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_CHANGED");
      return;
    }
    const auto count = SendMessageW(view.list, LVM_GETITEMCOUNT, 0, 0);
    if (lease.query != key && count == 0 && Text(view.entry).empty()) {
      if (!TriggerTextFilter(view.search, key)) {
        Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_UNAVAILABLE");
        return;
      }
      lease.query = key;
    } else if (lease.query == key && count > 0) {
      if (count != 1 || Cell(view.list, 0, 1).rfind(L"Param/Value", 0) != 0) {
        Fail(request, L"LIVE_TRIGGER_TEXT_KEY_NOT_UNIQUE");
        return;
      }
      if (!lease.rowSelected) {
        lease.rowSelected = TriggerTextSelect(view.list, 0);
      } else {
        lease.ready = TriggerTextSelected(view.list) == 0 && TriggerTextSafeValue(Text(view.entry));
      }
    }
  }
  Result(request, lease.ready ? L"{\"status\":\"ready\"}" : L"{\"status\":\"pending\"}");
}

static void TriggerLocalizedTextValue(LiveDataRequest *request, HWND root) {
  const std::wstring key = request->unit, locale = request->value;
  const bool write = request->operation == 69;
  const std::wstring desired = write ? request->result : L"";
  const auto view = TriggerLocalizedTextView(root);
  const auto &lease = localizedTextFilter;
  const auto list = view.list, entry = view.entry;
  const std::wstring expected = request->expected;
  const auto guard = write ? expected.substr(0, 36) : std::wstring(request->token);
  if (!lease.ready || lease.root != root || lease.token != guard || lease.key != key || lease.locale != locale ||
      GetTickCount64() >= lease.deadline || !TriggerTextSafeValue(desired) ||
      !TriggerTextViewCurrent(root, view, locale) || Text(view.search) != key ||
      SendMessageW(list, LVM_GETITEMCOUNT, 0, 0) != 1 || TriggerTextSelected(list) != 0 ||
      Cell(list, 0, 1).rfind(L"Param/Value", 0) != 0) {
    Fail(request, L"LIVE_TRIGGER_TEXT_SEARCH_CHANGED");
    return;
  }
  const auto before = Text(entry);
  const auto fingerprint = PlacementHash(locale + L":" + key + L":" + before);
  if (!TriggerTextSafeValue(before) || (write && expected != lease.token + L":" + fingerprint)) {
    Fail(request, L"LIVE_TRIGGER_TEXT_VALUE_CHANGED");
    return;
  }
  const bool changing = write && desired != before;
  if (changing) {
    const auto history = TriggerEditHistoryState(root);
    if (history.empty() || !SendMessageW(entry, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(desired.c_str()))) {
      Fail(request, L"LIVE_TRIGGER_TEXT_WRITE_UNAVAILABLE");
      return;
    }
    SendMessageW(entry, EM_SETMODIFY, TRUE, 0);
    SendMessageW(GetParent(entry), WM_COMMAND, MAKEWPARAM(25, EN_CHANGE), reinterpret_cast<LPARAM>(entry));
    SendMessageW(GetParent(entry), WM_COMMAND, MAKEWPARAM(25, EN_KILLFOCUS), reinterpret_cast<LPARAM>(entry));
    if (Text(entry) != desired) {
      Fail(request, L"LIVE_TRIGGER_TEXT_WRITE_UNCONFIRMED");
      return;
    }
    if (history != TriggerEditHistoryState(root)) {
      Fail(request, L"LIVE_TRIGGER_TEXT_NATIVE_HISTORY_CHANGED");
      return;
    }
    SendMessageW(entry, EM_SETMODIFY, FALSE, 0);
  }
  const auto after = changing ? desired : before;
  Result(request, L"{\"status\":" + Quote(!write ? L"read" : changing ? L"submitted" : L"unchanged") +
      L",\"previousText\":" + Quote(before) + L",\"text\":" + Quote(after) + L",\"key\":" + Quote(key) +
      L",\"locale\":" + Quote(locale) + L",\"textFingerprint\":" + Quote(PlacementHash(locale + L":" + key + L":" + after)) +
      L",\"nativeHistoryUnchanged\":true}");
}

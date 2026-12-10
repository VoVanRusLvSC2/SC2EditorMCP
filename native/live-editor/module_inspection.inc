// Bounded original module views. Tree handles are UI snapshot identities only.
struct ModuleTreeView {
  std::wstring json, hash;
};
static ModuleTreeView ModuleTree(HWND tree, bool rootsOnly = false, int offset = 0,
                                 bool paged = false, size_t pageCharacters = 24000) {
  struct Node {
    HTREEITEM item, parent;
    int depth;
  };
  int count = int(SendMessageW(tree, TVM_GETCOUNT, 0, 0));
  if (count < 0 || count > 100000)
    return {};
  std::vector<Node> pending;
  std::unordered_set<HTREEITEM> seen;
  auto first = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  if (first)
    pending.push_back({first, nullptr, 0});
  std::wstring items = L"[",
               source = (rootsOnly ? L"roots:" : L"tree:") + std::to_wstring(GetDlgCtrlID(tree));
  bool incomplete = false, pageFull = false;
  int emitted = 0;
  while (!pending.empty() && seen.size() < 8192) {
    auto node = pending.back();
    pending.pop_back();
    if (!seen.insert(node.item).second)
      return {};
    wchar_t text[512]{};
    TVITEMW item{};
    item.mask = TVIF_TEXT | TVIF_STATE;
    item.hItem = node.item;
    item.pszText = text;
    item.cchTextMax = 512;
    item.stateMask = TVIS_SELECTED | TVIS_STATEIMAGEMASK;
    if (!SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)))
      return {};
    if (wcslen(text) >= 511)
      incomplete = true;
    auto key = std::to_wstring(reinterpret_cast<uintptr_t>(node.item)),
         parent = std::to_wstring(reinterpret_cast<uintptr_t>(node.parent));
    auto check = (item.state & TVIS_STATEIMAGEMASK) >> 12;
    auto row = L"{\"handle\":" + Quote(key) + L",\"parent\":" + Quote(parent) + L",\"depth\":" +
               std::to_wstring(node.depth) + L",\"text\":" + Quote(text) + L",\"selected\":" +
               std::wstring(item.state & TVIS_SELECTED ? L"true" : L"false") + L",\"stateImage\":" +
               std::to_wstring(check) + L"}";
    if (int(seen.size()) > offset && !pageFull) {
      if (emitted >= 128 || (paged && items.size() + row.size() > pageCharacters))
        pageFull = true;
      else {
        if (emitted)
          items += L",";
        items += row;
        emitted++;
      }
    }
    // Hash the whole traversal even for a page. Otherwise a change outside this
    // page could go unnoticed when the client assembles the complete tree.
    source += L"\x1e" + key + L":" + parent + L":" + text + L":" + std::to_wstring(check);
    auto next = reinterpret_cast<HTREEITEM>(
        SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(node.item)));
    auto child = reinterpret_cast<HTREEITEM>(
        SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(node.item)));
    if (next)
      pending.push_back({next, node.parent, node.depth});
    if (child && !rootsOnly) {
      if (node.depth < 16)
        pending.push_back({child, node.item, node.depth + 1});
      else
        incomplete = true;
    }
  }
  incomplete = incomplete || !pending.empty() || (!rootsOnly && int(seen.size()) != count);
  if (incomplete)
    return {};
  auto hash = PlacementHash(source);
  bool truncated = !paged && offset + emitted < int(seen.size());
  return {L"{\"id\":" + std::to_wstring(GetDlgCtrlID(tree)) + L",\"count\":" +
              std::to_wstring(count) + L",\"total\":" + std::to_wstring(seen.size()) +
              L",\"offset\":" + std::to_wstring(offset) + L",\"fingerprint\":" + Quote(hash) +
              L",\"truncated\":" + std::wstring(truncated ? L"true" : L"false") + L",\"items\":" +
              items + L"]}",
          hash};
}
// Triggers and custom definitions use distinct native detail/parameter trees.
// Logical IDs retain the public API; never choose between two visible panes.
static bool TriggerPendingUserInput(HWND root) {
  for (int id : {28, 134, 154, 234, 274, 468, 774}) {
    HWND tree = Control(root, id, L"SysTreeView32");
    if (tree && IsWindowVisible(tree) && SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0)) return true;
  }
  HWND focus = GetFocus();
  const auto cls = Class(focus);
  return focus && IsChild(root, focus) && (cls == L"Edit" || cls == L"RichEdit20W") &&
         !(GetWindowLongW(focus, GWL_STYLE) & ES_READONLY) && SendMessageW(focus, EM_GETMODIFY, 0, 0);
}
static HWND TriggerControlTree(HWND root, int id) {
  int alternative = id == 134 ? 154 : id == 468 ? 774 : 0;
  HWND direct = Control(root, id, L"SysTreeView32");
  if (!alternative) return direct;
  HWND other = Control(root, alternative, L"SysTreeView32");
  bool a = direct && IsWindowVisible(direct), b = other && IsWindowVisible(other);
  return a == b ? nullptr : a ? direct : other;
}
#include "trigger_graph.inc"
#include "trigger_declaration.inc"
static std::vector<HWND> TriggerUsageWindows() {
  std::vector<HWND> windows;
  for (const auto hwnd : Roots())
    if (IsWindowVisible(hwnd) && Class(hwnd) == L"#32770" &&
        Text(hwnd) == L"Trigger Usage - StarCraft II Editor") windows.push_back(hwnd);
  return windows;
}
static HWND TriggerMemberTarget(const LiveDataRequest *request, HWND root) {
  HWND left = Control(root, 28, L"SysTreeView32"), pane = GetFocus();
  const auto paneId = pane ? GetDlgCtrlID(pane) : 0;
  if (!left || !pane || (paneId != 134 && paneId != 154 && paneId != 234 && paneId != 274) ||
      Control(root, paneId, L"SysTreeView32") != pane || !IsWindowVisible(pane) ||
      !TriggerGraphSingleSelection(pane)) return nullptr;
  const auto owner = SendMessageW(left, TVM_GETNEXTITEM, TVGN_CARET, 0),
             member = SendMessageW(pane, TVM_GETNEXTITEM, TVGN_CARET, 0);
  if (!owner || !member || std::to_wstring(static_cast<uintptr_t>(owner)) + L":" +
      std::to_wstring(static_cast<uintptr_t>(member)) + L":" + std::to_wstring(paneId) != request->unit)
    return nullptr;
  const auto leftGraph = ModuleTree(left), detail = ModuleTree(pane);
  if (leftGraph.hash.empty() || detail.hash.empty() || leftGraph.hash + L":" + detail.hash != request->expected)
    return nullptr;
  const auto rows = TriggerGraphRows(pane);
  const auto selected = std::find_if(rows.begin(), rows.end(), [&](const TriggerGraphRow& row) {
    return reinterpret_cast<uintptr_t>(row.handle) == static_cast<uintptr_t>(member);
  });
  if (selected == rows.end() || selected->depth != 2 || selected->parent < 0) return nullptr;
  const auto& group = rows[selected->parent].text;
  const bool memberGroup = paneId == 234 ? group == L"Values" : paneId == 274 ? group == L"Variables" :
                           group == L"Local Variables" || group == L"Parameters";
  return memberGroup ? pane : nullptr;
}
static void TriggerUsageRead(LiveDataRequest *request, HWND root) {
  wchar_t *end = nullptr;
  const auto offset = wcstol(request->value, &end, 10);
  const bool dependency = std::wstring(request->field) == L"trigger_dependency_usage";
  HWND tree = Control(root, dependency ? 18 : 28, L"SysTreeView32");
  const bool member = std::wstring(request->field) == L"trigger_member_usage";
  const auto before = tree && !member ? ModuleTree(tree) : ModuleTreeView{};
  const auto selected = tree && !member ? SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0) : 0;
  const bool guarded = member ? TriggerMemberTarget(request, root) != nullptr :
      selected && !before.hash.empty() && before.hash == request->expected &&
      std::to_wstring(static_cast<uintptr_t>(selected)) == request->unit &&
      TriggerGraphSingleSelection(tree) && GetFocus() == tree;
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || TriggerPendingUserInput(root) ||
      !request->value[0] || !end || *end || offset < 0 || offset > 200000 || !guarded) {
    Fail(request, L"LIVE_TRIGGER_USAGE_SELECTION_CHANGED"); return;
  }
  if (!TriggerUsageWindows().empty()) { Fail(request, L"LIVE_TRIGGER_USAGE_WINDOW_ALREADY_OPEN"); return; }
  if (!InvokeTriggerUsage(request, root)) { Fail(request, L"LIVE_TRIGGER_USAGE_UNAVAILABLE"); return; }
  const auto dialogs = TriggerUsageWindows();
  if (dialogs.size() != 1) { Fail(request, L"LIVE_TRIGGER_USAGE_WINDOW_UNCONFIRMED"); return; }
  // The original command opens a modeless window on this GUI thread.
  HWND dialog = dialogs.front();
  HWND source = Control(dialog, 14, L"SysListView32"), users = Control(dialog, 16, L"SysListView32");
  HWND filter = Control(dialog, 15, L"ComboBox");
  if (!source || !users || !filter) {
    Fail(request, L"LIVE_TRIGGER_USAGE_LAYOUT_CHANGED"); return;
  }
  const auto state = SendMessageW(filter, CB_GETCURSEL, 0, 0);
  const auto length = state >= 0 ? SendMessageW(filter, CB_GETLBTEXTLEN, state, 0) : -1;
  wchar_t stateName[512]{};
  const bool stateRead = length > 0 && length < std::size(stateName) &&
      SendMessageW(filter, CB_GETLBTEXT, state, reinterpret_cast<LPARAM>(stateName)) == length;
  const auto selection = Table(source, 1), result = Table(users, 16, static_cast<int>(offset));
  if (!PostMessageW(dialog, WM_CLOSE, 0, 0)) { Fail(request, L"LIVE_TRIGGER_USAGE_CLOSE_UNCONFIRMED"); return; }
  if (!stateRead || selection == L"null" || result == L"null") {
    Fail(request, L"LIVE_TRIGGER_USAGE_RESULTS_UNCONFIRMED"); return;
  }
  Result(request, L"{\"selection\":" + selection + L",\"uses\":" + result + L",\"state\":" + Quote(stateName) +
                  L",\"usageWindowId\":" + Quote(std::to_wstring(reinterpret_cast<uintptr_t>(dialog))) +
                  L",\"mapMutation\":false}");
}
static std::wstring TriggerEditHistoryState(HWND root) {
  HMENU menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  HMENU edit = nullptr;
  for (int i = 0; i < GetMenuItemCount(menu); ++i) {
    wchar_t text[128]{};
    GetMenuStringW(menu, i, text, std::size(text), MF_BYPOSITION);
    if (Clean(text) != L"Edit") continue;
    if (edit) return {};
    edit = GetSubMenu(menu, i);
    if (!edit) return {};
    SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(edit), MAKELPARAM(i, FALSE));
  }
  std::wstring undo, redo;
  for (int i = 0; edit && i < GetMenuItemCount(edit); ++i) {
    wchar_t text[256]{};
    GetMenuStringW(edit, i, text, std::size(text), MF_BYPOSITION);
    const auto label = Clean(text);
    auto *entry = label == L"Undo" || label.rfind(L"Undo ", 0) == 0 ? &undo :
                  label == L"Redo" || label.rfind(L"Redo ", 0) == 0 ? &redo : nullptr;
    if (!entry) continue;
    const auto id = GetMenuItemID(edit, i), state = GetMenuState(edit, i, MF_BYPOSITION);
    if (!entry->empty() || !id || id > 65535 || state == UINT(-1)) return {};
    *entry = label + L":" + std::to_wstring(id) + L":" + std::to_wstring(state & (MF_DISABLED | MF_GRAYED));
  }
  return undo.empty() || redo.empty() ? L"" : undo + L"\n" + redo;
}

static bool SetTriggerGrammarStyled(HWND control, bool styled) {
  const auto desired = styled ? BST_CHECKED : BST_UNCHECKED;
  if (SendMessageW(control, BM_GETCHECK, 0, 0) != desired) SendMessageW(control, BM_CLICK, 0, 0);
  return SendMessageW(control, BM_GETCHECK, 0, 0) == desired;
}

static void TriggerDefinitionText(LiveDataRequest *request, HWND root) {
  const std::wstring field = request->field;
  const bool write = request->operation == 69, hint = field == L"trigger_hint_read" || field == L"trigger_hint_set";
  const int textId = hint ? 654 : 675;
  const auto prefix = hint ? L"Hint Text:" : L"Grammar Text:";
  HWND left = Control(root, 28, L"SysTreeView32"), detail = Control(root, 154, L"SysTreeView32");
  HWND edit = Control(root, textId, L"RichEdit20W");
  HWND flag = hint ? nullptr : Control(root, 674, L"Button");
  HWND styled = hint ? nullptr : Control(root, 677, L"Button");
  const auto check = flag ? SendMessageW(flag, BM_GETCHECK, 0, 0) : BST_UNCHECKED;
  const auto styleCheck = styled ? SendMessageW(styled, BM_GETCHECK, 0, 0) : BST_UNCHECKED;
  if (!hint && (!flag || !IsWindowVisible(flag) || !IsWindowEnabled(flag) ||
                Text(flag) != L"Use Default Grammar Text" || (check != BST_CHECKED && check != BST_UNCHECKED) ||
                !styled || !IsWindowVisible(styled) || !IsWindowEnabled(styled) || Text(styled) != L"Display Styled Text" ||
                (styleCheck != BST_CHECKED && styleCheck != BST_UNCHECKED))) {
    Fail(request, L"LIVE_TRIGGER_GRAMMAR_PANE_UNAVAILABLE"); return;
  }
  const bool defaultGrammar = check == BST_CHECKED;
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || TriggerPendingUserInput(root) ||
      !left || !detail || !edit || !IsWindowVisible(detail) || !IsWindowVisible(edit) ||
      !IsWindowEnabled(edit) || GetFocus() != detail || GetWindowTextLengthW(edit) >= 4095) {
    Fail(request, hint ? L"LIVE_TRIGGER_HINT_PANE_UNAVAILABLE" : L"LIVE_TRIGGER_GRAMMAR_PANE_UNAVAILABLE"); return;
  }
  const auto leftRows = ModuleTree(left), detailRows = ModuleTree(detail);
  const auto owner = SendMessageW(left, TVM_GETNEXTITEM, TVGN_CARET, 0),
             selectedRow = SendMessageW(detail, TVM_GETNEXTITEM, TVGN_CARET, 0);
  wchar_t caption[512]{};
  TVITEMW item{};
  item.mask = TVIF_TEXT;
  item.hItem = reinterpret_cast<HTREEITEM>(selectedRow);
  item.pszText = caption;
  item.cchTextMax = std::size(caption);
  if (leftRows.hash.empty() || detailRows.hash.empty() || !owner || !selectedRow ||
      std::to_wstring(static_cast<uintptr_t>(owner)) != request->unit ||
      std::to_wstring(static_cast<uintptr_t>(selectedRow)) != request->value ||
      !SendMessageW(detail, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)) ||
      std::wstring(caption).rfind(prefix, 0) != 0) {
    Fail(request, hint ? L"LIVE_TRIGGER_HINT_SELECTION_CHANGED" : L"LIVE_TRIGGER_GRAMMAR_SELECTION_CHANGED"); return;
  }
  const bool wasStyled = styleCheck == BST_CHECKED;
  if (wasStyled && !SetTriggerGrammarStyled(styled, false)) {
    Fail(request, L"LIVE_TRIGGER_GRAMMAR_SOURCE_UNAVAILABLE"); return;
  }
  const bool textBound = GetWindowTextLengthW(edit) < 4095;
  const auto text = textBound ? Text(edit) : L"";
  const bool originalStyle = !wasStyled || SetTriggerGrammarStyled(styled, true);
  if (wasStyled && GetFocus() != detail) SetFocus(detail);
  if (!originalStyle || !textBound ||
      (!hint && (GetFocus() != detail || check != SendMessageW(flag, BM_GETCHECK, 0, 0) ||
                 leftRows.hash != ModuleTree(left).hash || detailRows.hash != ModuleTree(detail).hash))) {
    Fail(request, L"LIVE_TRIGGER_GRAMMAR_SOURCE_UNCONFIRMED"); return;
  }
  const auto treeHash = leftRows.hash + L":" + detailRows.hash;
  const auto fingerprint = PlacementHash(treeHash + L":" + request->unit + L":" + request->value + L":" + text +
                                         (hint ? L"" : defaultGrammar ? L":default" : L":custom"));
  if ((write ? fingerprint : treeHash) != request->expected) {
    Fail(request, hint ? L"LIVE_TRIGGER_HINT_CHANGED" : L"LIVE_TRIGGER_GRAMMAR_CHANGED"); return;
  }
  if (!write) {
    std::wstring result = L"{\"text\":" + Quote(text) + L",\"nativeLabel\":" + Quote(caption);
    if (hint) result += L",\"hintFingerprint\":" + Quote(fingerprint);
    else result += L",\"grammarFingerprint\":" + Quote(fingerprint) +
                   L",\"useDefault\":" + (defaultGrammar ? L"true" : L"false");
    Result(request, result + L"}");
    return;
  }
  const auto requested = std::wstring(request->result);
  if (field == L"trigger_grammar_mode") {
    if (requested != L"0" && requested != L"1") { Fail(request, L"LIVE_TRIGGER_GRAMMAR_MODE_INVALID"); return; }
    const auto desired = requested == L"1" ? BST_CHECKED : BST_UNCHECKED;
    if (check == desired) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
    SendMessageW(flag, BM_CLICK, 0, 0);
    if (SendMessageW(flag, BM_GETCHECK, 0, 0) != desired) {
      Fail(request, L"LIVE_TRIGGER_GRAMMAR_MODE_UNCONFIRMED"); return;
    }
    Result(request, L"{\"status\":\"submitted\",\"retryMutation\":false}");
    return;
  }
  if (!hint && defaultGrammar) { Fail(request, L"LIVE_TRIGGER_GRAMMAR_DEFAULT_ENABLED"); return; }
  if (requested.size() > 499 || std::any_of(requested.begin(), requested.end(), [](wchar_t c) {
        return c < 32 || c == 127;
      })) { Fail(request, hint ? L"LIVE_TRIGGER_HINT_TEXT_INVALID" : L"LIVE_TRIGGER_GRAMMAR_TEXT_INVALID"); return; }
  if (requested == text) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
  const bool grouped = request->token[0];
  const auto history = grouped ? TriggerEditHistoryState(root) : L"";
  if (grouped && history.empty()) { Fail(request, L"LIVE_TRIGGER_HINT_HISTORY_UNAVAILABLE"); return; }
  if (wasStyled && !SetTriggerGrammarStyled(styled, false)) {
    Fail(request, L"LIVE_TRIGGER_GRAMMAR_SOURCE_UNAVAILABLE"); return;
  }
  const bool wrote = SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(requested.c_str())) && Text(edit) == requested;
  if (wrote) SendMessageW(GetParent(edit), WM_COMMAND, MAKEWPARAM(textId, EN_CHANGE), reinterpret_cast<LPARAM>(edit));
  const bool restoredStyle = !wasStyled || SetTriggerGrammarStyled(styled, true);
  if (!wrote || !restoredStyle) {
    Fail(request, hint ? L"LIVE_TRIGGER_HINT_CONTROL_WRITE_UNCONFIRMED" : L"LIVE_TRIGGER_GRAMMAR_CONTROL_WRITE_UNCONFIRMED"); return;
  }
  if (grouped && history != TriggerEditHistoryState(root)) {
    Fail(request, hint ? L"LIVE_TRIGGER_HINT_NATIVE_HISTORY_CHANGED" : L"LIVE_TRIGGER_GRAMMAR_NATIVE_HISTORY_CHANGED"); return;
  }
  Result(request, grouped ? L"{\"status\":\"submitted\",\"retryMutation\":false,\"nativeHistoryUnchanged\":true}" :
                            L"{\"status\":\"submitted\",\"retryMutation\":false}");
}
#include "trigger_script.inc"
static HMENU ModuleNamedSubmenu(HMENU menu, const wchar_t* name, int *position = nullptr) {
  HMENU match = nullptr;
  for (int i = 0, count = GetMenuItemCount(menu); i < count && count <= 128; i++) {
    wchar_t label[256]{};
    GetMenuStringW(menu, i, label, std::size(label), MF_BYPOSITION);
    if (Clean(label) != name) continue;
    if (match) return nullptr;
    match = GetSubMenu(menu, i);
    if (position) *position = i;
  }
  return match;
}

// The editor stores a row's enabled flag in its Data menu even when the tree
// caption and state image are identical. Read the original menu on the UI thread.
static MenuCommand TriggerRowEnabledMenu(HWND root) {
  const auto main = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(main), 0);
  int position = -1;
  const auto data = ModuleNamedSubmenu(main, L"Data", &position);
  if (!data) return {};
  SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(data), MAKELPARAM(position, FALSE));
  MenuCommand found;
  for (int i = 0, count = GetMenuItemCount(data); i < count && count <= 128; ++i) {
    wchar_t caption[128]{};
    GetMenuStringW(data, i, caption, std::size(caption), MF_BYPOSITION);
    if (Clean(caption) != L"Enabled") continue;
    const UINT id = GetMenuItemID(data, i);
    if (found.menu || !id || id >= 0xffff || GetSubMenu(data, i)) return {};
    found = {data, i, id};
  }
  return found;
}
// A conditional is identified by its three structural branches, not by its
// formatted action caption. Nested conditions cannot introduce action branches.
static std::vector<bool> TriggerFlagGroups(const std::vector<TriggerGraphRow>& rows, bool nested) {
  std::vector<bool> groups(rows.size()), actions(rows.size());
  std::vector<std::vector<size_t>> children(rows.size());
  for (size_t i = 0; i < rows.size(); ++i) {
    const auto& row = rows[i];
    if (row.parent >= 0 && nested) children[row.parent].push_back(i);
    if (row.parent == 0) {
      actions[i] = row.text == L"Actions";
      groups[i] = actions[i] || row.text == L"Events" || row.text == L"Conditions";
    }
  }
  if (nested) for (size_t i = 0; i < rows.size(); ++i) {
    const auto parent = rows[i].parent;
    const auto& branch = children[i];
    if (parent < 0 || !actions[parent] || branch.size() != 3 ||
        rows[branch[0]].text != L"If" || rows[branch[1]].text != L"Then" || rows[branch[2]].text != L"Else") continue;
    groups[branch[0]] = groups[branch[1]] = groups[branch[2]] = true;
    actions[branch[1]] = actions[branch[2]] = true;
  }
  return groups;
}
static bool SelectTriggerFlagRow(HWND tree, HTREEITEM item, const std::vector<TriggerGraphRow>& rows) {
  SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(item));
  return GetFocus() == tree && reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0)) == item &&
      std::none_of(rows.begin(), rows.end(), [&](const TriggerGraphRow& other) {
        return other.handle != item && (SendMessageW(tree, TVM_GETITEMSTATE,
            reinterpret_cast<WPARAM>(other.handle), TVIS_SELECTED) & TVIS_SELECTED);
      }) && (SendMessageW(tree, TVM_GETITEMSTATE, reinterpret_cast<WPARAM>(item), TVIS_SELECTED) & TVIS_SELECTED);
}
static void TriggerReadRowFlags(LiveDataRequest *request, HWND root, bool nested) {
  const auto tree = TriggerControlTree(root, 134);
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || !tree || !IsWindowVisible(tree) ||
      TriggerPendingUserInput(root) || ModuleTree(tree).hash != request->expected) {
    Fail(request, L"LIVE_TRIGGER_ROW_CONTEXT_CHANGED"); return;
  }
  const auto rows = TriggerGraphRows(tree);
  const auto groups = TriggerFlagGroups(rows, nested);
  const auto eligible = [&](const TriggerGraphRow& row) { return row.parent >= 0 && groups[row.parent]; };
  if (rows.empty() || std::count_if(rows.begin(), rows.end(), eligible) > 64) { Fail(request, L"LIVE_TRIGGER_ROW_STATE_BOUND"); return; }
  const auto previous = SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0);
  if (previous && !TriggerGraphSingleSelection(tree)) { Fail(request, L"LIVE_TRIGGER_ROW_MULTISELECT"); return; }
  const auto firstVisible = SendMessageW(tree, TVM_GETNEXTITEM, TVGN_FIRSTVISIBLE, 0);
  std::vector<HTREEITEM> collapsed;
  for (const auto& row : rows) {
    if ((row.depth <= 1 || (nested && SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(row.handle)))) &&
        !(SendMessageW(tree, TVM_GETITEMSTATE, reinterpret_cast<WPARAM>(row.handle), TVIS_EXPANDED) & TVIS_EXPANDED))
      collapsed.push_back(row.handle);
  }
  const auto focus = GetFocus();
  SetFocus(tree);
  std::wstring flags;
  bool valid = true;
  for (size_t i = 0; i < rows.size(); ++i) {
    if (!eligible(rows[i])) continue;
    if (!SelectTriggerFlagRow(tree, rows[i].handle, rows)) { valid = false; break; }
    const auto cmd = TriggerRowEnabledMenu(root);
    const auto state = cmd.menu ? GetMenuState(cmd.menu, cmd.position, MF_BYPOSITION) : UINT(-1);
    if (state == UINT(-1)) { valid = false; break; }
    if (!flags.empty()) flags += L",";
    flags += L"{\"index\":" + std::to_wstring(i) + L",\"enabled\":" + (state & MF_CHECKED ? L"true}" : L"false}");
  }
  SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, previous);
  for (auto it = collapsed.rbegin(); it != collapsed.rend(); ++it) {
    if (SendMessageW(tree, TVM_GETITEMSTATE, reinterpret_cast<WPARAM>(*it), TVIS_EXPANDED) & TVIS_EXPANDED)
      SendMessageW(tree, TVM_EXPAND, TVE_COLLAPSE, reinterpret_cast<LPARAM>(*it));
  }
  if (firstVisible) SendMessageW(tree, TVM_SELECTITEM, TVGN_FIRSTVISIBLE, firstVisible);
  if (focus && IsWindow(focus)) SetFocus(focus);
  if (!valid || ModuleTree(tree).hash != request->expected) { Fail(request, L"LIVE_TRIGGER_ROW_STATE_UNCONFIRMED"); return; }
  Result(request, L"{\"rows\":[" + flags + L"]}");
}

static void TriggerStateField(LiveDataRequest *request, HWND root) {
  HWND left = TriggerControlTree(root, 28), detail = TriggerControlTree(root, 134);
  if (Text(root).rfind(L"Triggers - [", 0) != 0 || !left || !detail || TriggerPendingUserInput(root) ||
      !TriggerGraphSingleSelection(left)) {
    Fail(request, L"LIVE_TRIGGER_STATE_CONTEXT_REQUIRED"); return;
  }
  const auto caret = reinterpret_cast<HTREEITEM>(SendMessageW(left, TVM_GETNEXTITEM, TVGN_CARET, 0));
  const auto leftRows = TriggerGraphRows(left), detailRows = TriggerGraphRows(detail);
  const auto owner = std::find_if(leftRows.begin(), leftRows.end(), [&](const TriggerGraphRow& row) {
    return row.handle == caret;
  });
  const auto leftHash = ModuleTree(left).hash, detailHash = ModuleTree(detail).hash;
  if (!caret || owner == leftRows.end() || request->unit != std::to_wstring(reinterpret_cast<uintptr_t>(caret)) ||
      leftHash.empty() || detailHash.empty() || detailRows.empty() || detailRows.front().text != owner->text ||
      std::count_if(detailRows.begin(), detailRows.end(), [](const TriggerGraphRow& row) { return row.parent < 0; }) != 1) {
    Fail(request, L"LIVE_TRIGGER_STATE_SELECTION_CHANGED"); return;
  }
  for (const auto* group : {L"Events", L"Conditions", L"Actions"}) {
    if (std::count_if(detailRows.begin(), detailRows.end(), [&](const TriggerGraphRow& row) {
          return row.parent == 0 && row.text == group;
        }) != 1) {
      Fail(request, L"LIVE_TRIGGER_STATE_TRIGGER_REQUIRED"); return;
    }
  }
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  int dataPosition = -1;
  const auto data = ModuleNamedSubmenu(menu, L"Data", &dataPosition);
  if (!data) { Fail(request, L"LIVE_TRIGGER_STATE_MENU_UNAVAILABLE"); return; }
  SendMessageW(root, WM_INITMENUPOPUP, reinterpret_cast<WPARAM>(data), MAKELPARAM(dataPosition, FALSE));
  const auto enabled = Command(root, data, L"Enabled"), initiallyOn = Command(root, data, L"Initially On");
  if (enabled.menu != data || initiallyOn.menu != data || !enabled.id || !initiallyOn.id ||
      enabled.id >= 0xffff || initiallyOn.id >= 0xffff || enabled.id == initiallyOn.id) {
    Fail(request, L"LIVE_TRIGGER_STATE_MENU_UNAVAILABLE"); return;
  }
  const auto enabledStatus = GetMenuState(enabled.menu, enabled.position, MF_BYPOSITION),
      initiallyOnStatus = GetMenuState(initiallyOn.menu, initiallyOn.position, MF_BYPOSITION);
  if (enabledStatus == UINT(-1) || initiallyOnStatus == UINT(-1)) {
    Fail(request, L"LIVE_TRIGGER_STATE_MENU_UNAVAILABLE"); return;
  }
  const auto selection = leftHash + L":" + detailHash;
  const auto fingerprint = PlacementHash(selection + L":" + std::to_wstring(enabled.id) + L":" +
      std::to_wstring(enabledStatus) + L":" + std::to_wstring(initiallyOn.id) + L":" + std::to_wstring(initiallyOnStatus));
  const auto checked = [](UINT state) { return state & MF_CHECKED ? L"true" : L"false"; };
  const auto available = [](UINT state) { return !(state & (MF_DISABLED | MF_GRAYED)); };
  if (request->operation == 50) {
    if (selection != request->expected) { Fail(request, L"LIVE_TRIGGER_STATE_SELECTION_CHANGED"); return; }
    Result(request, L"{\"stateFingerprint\":" + Quote(fingerprint) + L",\"enabled\":" + checked(enabledStatus) +
        L",\"initiallyOn\":" + checked(initiallyOnStatus) + L",\"enabledAvailable\":" +
        (available(enabledStatus) ? L"true" : L"false") + L",\"initiallyOnAvailable\":" +
        (available(initiallyOnStatus) ? L"true" : L"false") + L"}");
    return;
  }
  const auto field = std::wstring(request->value), wanted = std::wstring(request->token);
  const bool editEnabled = field == L"enabled";
  const auto state = editEnabled ? enabledStatus : initiallyOnStatus;
  if (fingerprint != request->expected || (!editEnabled && field != L"initially_on") ||
      (wanted != L"true" && wanted != L"false") || !available(state) || wanted == checked(state)) {
    Fail(request, L"LIVE_TRIGGER_STATE_CHANGED_OR_DISABLED"); return;
  }
  SetActiveWindow(root); SetFocus(left);
  if (GetFocus() != left || !TriggerGraphSingleSelection(left) ||
      reinterpret_cast<HTREEITEM>(SendMessageW(left, TVM_GETNEXTITEM, TVGN_CARET, 0)) != caret) {
    Fail(request, L"LIVE_TRIGGER_STATE_SELECTION_CHANGED"); return;
  }
  SendMessageW(root, WM_COMMAND, editEnabled ? enabled.id : initiallyOn.id, 0);
  Result(request, L"{\"submitted\":true,\"retryMutation\":false}");
}


static const wchar_t *ReadTriggerLocales(HWND root, std::wstring &active, std::wstring &registered,
                                         bool refresh = true, const std::wstring &requested = L"",
                                         UINT *selection = nullptr) {
  const auto title = Text(root);
  if (title.rfind(L"Triggers - [", 0) != 0 && title.rfind(L"Text - [", 0) != 0)
    return L"LIVE_TRIGGER_LOCALE_CONTEXT_REQUIRED";
  const auto main = GetMenu(root);
  if (refresh) SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(main), 0);
  const auto locale = ModuleNamedSubmenu(ModuleNamedSubmenu(main, L"Map"), L"Locale");
  const auto count = GetMenuItemCount(locale);
  if (!locale || count <= 0 || count > 32) {
    return L"LIVE_TRIGGER_LOCALE_MENU_UNAVAILABLE";
  }
  std::vector<std::wstring> locales;
  for (int i = 0; i < count; i++) {
    wchar_t buf[256]{};
    GetMenuStringW(locale, i, buf, std::size(buf), MF_BYPOSITION);
    const auto label = Clean(buf);
    const auto codeStart = label.rfind(L'<');
    if (codeStart == std::wstring::npos || label.size() != codeStart + 6 || label.back() != L'>') continue;
    const auto code = label.substr(codeStart + 1, 4);
    if (code[0] < L'a' || code[0] > L'z' || code[1] < L'a' || code[1] > L'z' ||
        code[2] < L'A' || code[2] > L'Z' || code[3] < L'A' || code[3] > L'Z' ||
        std::find(locales.begin(), locales.end(), code) != locales.end()) {
      return L"LIVE_TRIGGER_LOCALE_MENU_UNCONFIRMED";
    }
    const auto flags = GetMenuState(locale, i, MF_BYPOSITION);
    if (flags == UINT(-1) || ((flags & MF_CHECKED) && !active.empty())) {
      return L"LIVE_TRIGGER_LOCALE_MENU_UNCONFIRMED";
    }
    if (flags & MF_CHECKED) active = code;
    if (selection && code == requested && !(flags & (MF_DISABLED | MF_GRAYED)))
      *selection = GetMenuItemID(locale, i);
    if (!locales.empty()) registered += L",";
    locales.push_back(code);
    registered += Quote(code);
  }
  return active.empty() ? L"LIVE_TRIGGER_LOCALE_MENU_UNCONFIRMED" : nullptr;
}

static void SelectTextLocale(LiveDataRequest *request, HWND root) {
  if (Text(root).rfind(L"Text - [", 0) != 0 || wcslen(request->value) != 4 ||
      wcslen(request->expected) != 4 || GetCapture()) {
    Fail(request, L"LIVE_TEXT_LOCALE_CONTEXT_CHANGED"); return;
  }
  const auto state = DocumentRefreshInspect(root);
  if (state.dirty || state.pendingXml || state.pendingInput) {
    Fail(request, L"LIVE_TEXT_LOCALE_CLEAN_DOCUMENT_REQUIRED"); return;
  }
  SetActiveWindow(root);
  std::wstring active, registered;
  UINT selected = 0;
  if (GetActiveWindow() != root || !IsWindowEnabled(root) ||
      PlacementTitle(Text(root)) != PlacementTitle(request->title) ||
      ReadTriggerLocales(root, active, registered, true, request->value, &selected)) {
    Fail(request, L"LIVE_TEXT_LOCALE_CONTEXT_CHANGED"); return;
  }
  if (active != request->expected) {
    Fail(request, L"LIVE_TEXT_LOCALE_ACTIVE_CHANGED"); return;
  }
  if (active == request->value) {
    Result(request, L"{\"status\":\"unchanged\"}"); return;
  }
  if (!selected || selected > 65534 || GetCapture() || GetActiveWindow() != root) {
    Fail(request, L"LIVE_TEXT_LOCALE_UNAVAILABLE"); return;
  }
  const auto current = DocumentRefreshInspect(root);
  if (current.dirty || current.pendingXml || current.pendingInput) {
    Fail(request, L"LIVE_TEXT_LOCALE_CLEAN_DOCUMENT_REQUIRED"); return;
  }
  SendMessageW(root, WM_COMMAND, selected, 0);
  Result(request, L"{\"status\":\"submitted\"}");
}

static void TriggerLocaleMenu(LiveDataRequest *request, HWND root) {
  std::wstring active, registered;
  if (const auto error = ReadTriggerLocales(root, active, registered)) {
    Fail(request, error);
    return;
  }
  Result(request, L"{\"active\":" + Quote(active) + L",\"registered\":[" + registered + L"]}");
}

#include "trigger_localized_text.inc"
#include "font_style.inc"
#include "text_create.inc"
#include "text_entry.inc"
#include "cutscene_preview.inc"
#include "font_style_create.inc"
static void RemoveImportResource(LiveDataRequest *request, HWND root) {
  const auto stop = [&](const wchar_t *reason) {
    Result(request, L"{\"status\":\"stopped\",\"reason\":" + Quote(reason) + L"}");
  };
  if (Text(root).rfind(L"Import - [", 0) != 0) {
    stop(L"LIVE_IMPORT_REMOVE_CONTEXT_REQUIRED"); return;
  }
  const std::wstring path = request->value;
  if (path.rfind(L"Assets/", 0) != 0 || path.find(L"..") != std::wstring::npos ||
      !std::all_of(path.begin(), path.end(), [](wchar_t c) {
        return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') ||
               (c >= L'0' && c <= L'9') || c == L'/' || c == L'_' || c == L'-' || c == L'.';
      })) {
    stop(L"LIVE_IMPORT_REMOVE_PATH_INVALID"); return;
  }
  const auto tree = TriggerControlTree(root, 15);
  if (!tree || !IsWindowVisible(tree) || SendMessageW(tree, TVM_GETCOUNT, 0, 0) > 128 ||
      ModuleTree(tree).hash != request->expected || !request->expected[0]) {
    stop(L"LIVE_IMPORT_TREE_CHANGED"); return;
  }
  auto item = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
  for (size_t offset = 0; ; ) {
    const auto slash = path.find(L'/', offset);
    const auto segment = path.substr(offset, slash == path.npos ? slash : slash - offset);
    HTREEITEM match = nullptr;
    for (unsigned seen = 0; item && seen < 128; ++seen) {
      wchar_t text[128]{};
      TVITEMW row{};
      row.mask = TVIF_TEXT;
      row.hItem = item;
      row.pszText = text;
      row.cchTextMax = _countof(text);
      if (SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&row)) && segment == text) {
        if (match || segment.empty()) { stop(L"LIVE_IMPORT_REMOVE_PATH_AMBIGUOUS"); return; }
        match = item;
      }
      item = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(item)));
    }
    if (!match || item) { stop(L"LIVE_IMPORT_REMOVE_PATH_MISSING"); return; }
    const auto child = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(match)));
    if (slash == path.npos) {
      if (child) { stop(L"LIVE_IMPORT_REMOVE_FILE_REQUIRED"); return; }
      item = match;
      break;
    }
    item = child;
    offset = slash + 1;
  }
  const auto key = reinterpret_cast<LPARAM>(item);
  if (!SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, key)) {
    stop(L"LIVE_IMPORT_REMOVE_SELECTION_CHANGED"); return;
  }
  SendMessageW(tree, TVM_ENSUREVISIBLE, 0, key);
  RECT rect{}, bounds{};
  std::memcpy(&rect, &item, sizeof(item));  // TVM_GETITEMRECT takes the handle in its output buffer.
  if (!SendMessageW(tree, TVM_GETITEMRECT, TRUE, reinterpret_cast<LPARAM>(&rect)) || !GetClientRect(tree, &bounds)) {
    stop(L"LIVE_IMPORT_REMOVE_TREE_CELL_UNAVAILABLE"); return;
  }
  RECT visible{};
  if (!IntersectRect(&visible, &rect, &bounds)) { stop(L"LIVE_IMPORT_REMOVE_TREE_CELL_UNAVAILABLE"); return; }
  const int x = visible.left + (visible.right - visible.left) / 2;
  const int y = visible.top + (visible.bottom - visible.top) / 2;
  TVHITTESTINFO hit{{x, y}};
  if (reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_HITTEST, 0, reinterpret_cast<LPARAM>(&hit))) != item ||
      !(hit.flags & TVHT_ONITEMLABEL)) {
    stop(L"LIVE_IMPORT_REMOVE_TREE_CELL_CHANGED"); return;
  }
  const auto point = MAKELPARAM(x, y);
  SendMessageW(tree, WM_LBUTTONDOWN, MK_LBUTTON, point);
  SendMessageW(tree, WM_LBUTTONUP, 0, point);
  if (SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0) != key ||
      ModuleTree(tree).hash != request->expected || !IsWindowEnabled(root)) {
    stop(L"LIVE_IMPORT_REMOVE_SELECTION_CHANGED"); return;
  }
  const auto menu = GetMenu(root);
  SendMessageW(root, WM_INITMENU, reinterpret_cast<WPARAM>(menu), 0);
  const auto command = Command(root, menu, L"Remove Files");
  const auto state = command.id == 188 ? GetMenuState(command.menu, command.position, MF_BYPOSITION) : UINT(-1);
  if (state == UINT(-1) || (state & (MF_DISABLED | MF_GRAYED)) ||
      !PostMessageW(root, WM_COMMAND, MAKEWPARAM(command.id, 0), 0)) {
    stop(L"LIVE_IMPORT_REMOVE_COMMAND_UNAVAILABLE"); return;
  }
  Result(request, L"{\"submitted\":true,\"retryMutation\":false}");
}

static void ModuleInspectExecute(LiveDataRequest *b, HWND root) {
  if (b->operation == 68) {
    TriggerGraphTransfer(b, root);
    return;
  }
  if (b->pid != GetCurrentProcessId() || !IsWindow(root) || !IsWindowEnabled(root) ||
      PlacementTitle(Text(root)) != PlacementTitle(b->title)) {
    Fail(b, L"LIVE_MODULE_CONTEXT_CHANGED");
    return;
  }
  const std::wstring field = b->field;
  if (b->operation == 50 && CutscenePreviewField(field)) {
    CutscenePreviewExecute(b, root); return;
  }
  if ((b->operation == 50 && field == L"text_create_prepare") ||
      (b->operation == 69 && field == L"text_create")) {
    TextCreateExecute(b, root); return;
  }
  if (b->operation == 69 && field == L"text_create_continue") {
    TextCreateContinue(b, root); return;
  }
  if ((b->operation == 50 && (field == L"text_remove_prepare" || field == L"text_remove_observe" ||
                              field == L"text_value_observe")) ||
      (b->operation == 69 && (field == L"text_remove" || field == L"text_value_set"))) {
    TextEntryExecute(b, root); return;
  }
  if ((b->operation == 50 && field == L"font_style_read") ||
      (b->operation == 69 && field == L"font_style_set")) {
    FontStyleExecute(b, root); return;
  }
  if ((b->operation == 50 && (field == L"font_style_create_prepare" || field == L"font_style_create_verify" || field == L"font_style_create_status")) ||
      (b->operation == 69 && field == L"font_style_create")) {
    FontStyleCreateExecute(b, root); return;
  }
  if (b->operation == 50 && field == L"import_remove") {
    RemoveImportResource(b, root);
    return;
  }
  if (b->operation == 50 && field == L"trigger_localized_text_key") {
    TriggerLocalizedTextKey(b, root);
    return;
  }
  if (b->operation == 50 && field == L"trigger_localized_text_source") {
    TriggerLocalizedTextSource(b, root);
    return;
  }
  if (b->operation == 50 && (field == L"trigger_localized_text_filter" || field == L"trigger_localized_text_restore")) {
    TriggerLocalizedTextFilter(b, root);
    return;
  }
  if ((b->operation == 50 && field == L"trigger_localized_text_read") ||
      (b->operation == 69 && field == L"trigger_localized_text_set")) {
    TriggerLocalizedTextValue(b, root);
    return;
  }
  if (b->operation == 50 && field == L"trigger_locale_menu") {
    TriggerLocaleMenu(b, root);
    return;
  }
  if (b->operation == 50 && field == L"text_locale_select") {
    SelectTextLocale(b, root);
    return;
  }
  if (b->operation == 50 && (field == L"trigger_row_flags" || field == L"trigger_nested_row_flags")) {
    TriggerReadRowFlags(b, root, field == L"trigger_nested_row_flags"); return;
  }
  if ((b->operation == 50 && field == L"trigger_state_read") ||
      (b->operation == 69 && field == L"trigger_state_set")) {
    TriggerStateField(b, root);
    return;
  }
  if ((b->operation == 50 && (field == L"trigger_script_read" || field == L"trigger_script_mode_read")) ||
      (b->operation == 69 && (field == L"trigger_script_set" || field == L"trigger_script_mode"))) {
    TriggerScriptField(b, root);
    return;
  }
  if ((b->operation == 50 && (field == L"trigger_hint_read" || field == L"trigger_grammar_read")) ||
      (b->operation == 69 && (field == L"trigger_hint_set" || field == L"trigger_grammar_mode" || field == L"trigger_grammar_text"))) {
    TriggerDefinitionText(b, root);
    return;
  }
  if (b->operation == 69 && field == L"trigger_member_delete") {
    HWND pane = TriggerMemberTarget(b, root);
    auto selected = pane ? SendMessageW(pane, TVM_GETNEXTITEM, TVGN_CARET, 0) : 0;
    if (!selected || Text(root).rfind(L"Triggers - [", 0) != 0 || TriggerPendingUserInput(root) ||
        SendMessageW(pane, TVM_GETNEXTITEM, TVGN_CHILD, selected) || !Invoke(root, L"Clear")) {
      Fail(b, L"LIVE_TRIGGER_MEMBER_DELETE_UNAVAILABLE"); return;
    }
    Result(b, L"{\"submitted\":true,\"retryMutation\":false}");
    return;
  }
  if (b->operation == 69) {
    TriggerDeclarationExecute(b, root);
    return;
  }
  if (b->operation == 50 && (field == L"trigger_usage" || field == L"trigger_member_usage" || field == L"trigger_dependency_usage")) {
    TriggerUsageRead(b, root);
    return;
  }
  if (b->operation == 50 && std::wstring(b->field) == L"trigger_usage_closed" &&
      Text(root).rfind(L"Triggers - [", 0) == 0) {
    const auto windows = TriggerUsageWindows();
    const bool open = std::any_of(windows.begin(), windows.end(), [&](HWND hwnd) {
      return std::to_wstring(reinterpret_cast<uintptr_t>(hwnd)) == b->unit;
    });
    Result(b, open ? L"{\"closed\":false}" : L"{\"closed\":true}");
    return;
  }
  if ((b->operation == 50 || b->operation == 31) && std::wstring(b->field) == L"module") {
    const auto module = std::wstring(b->unit);
    const auto state = DocumentRefreshInspect(root);
    if (module == L"Cutscenes" && b->operation == 31 && Text(root).rfind(L"Terrain - [", 0) == 0) {
      OpenCutscenesModule(b, root, state); return;
    }
    if ((module != L"Terrain" && module != L"Triggers" && module != L"Data" && module != L"UI" &&
         module != L"Text" && module != L"Import") ||
        state.pendingInput || state.pendingXml) {
      Fail(b, L"LIVE_MODULE_PENDING_INPUT_OR_UNSUPPORTED"); return;
    }
    if (!Invoke(root, module.c_str())) { Fail(b, L"LIVE_MODULE_OPEN_UNAVAILABLE"); return; }
    Result(b, L"{\"moduleRequested\":" + Quote(module) + L",\"mapMutation\":false}"); return;
  }
  if (b->operation == 55 || b->operation == 66 || b->operation == 67) {
    if (Text(root).rfind(L"Triggers - [", 0) == 0 && TriggerPendingUserInput(root)) {
      Fail(b, L"LIVE_TRIGGER_MANUAL_INLINE_PRESERVED"); return;
    }
    bool rename = b->operation == 66, editGraph = b->operation == 67;
    if (rename && Text(root).rfind(L"Triggers - [", 0) != 0) {
      Fail(b, L"LIVE_TRIGGER_RENAME_CONTEXT_REQUIRED");
      return;
    }
    wchar_t *end = nullptr;
    long id = wcstol(b->unit, &end, 10);
    if (!b->unit[0] || !end || *end || id < 1 || id > 10000) {
      Fail(b, L"LIVE_MODULE_TREE_ID_INVALID");
      return;
    }
    bool rootsOnly = !rename && std::wstring(b->value) == L"roots";
    HWND tree = TriggerControlTree(root, int(id));
    auto snapshot = tree ? ModuleTree(tree, rootsOnly) : ModuleTreeView{};
    if (!tree || !IsWindowVisible(tree) || snapshot.hash.empty() || snapshot.hash != b->expected) {
      Fail(b, L"LIVE_MODULE_TREE_CHANGED");
      return;
    }
    wchar_t *itemEnd = nullptr;
    auto raw = _wcstoui64(b->field, &itemEnd, 10);
    if (!b->field[0] || !itemEnd || *itemEnd || !raw) {
      Fail(b, L"LIVE_MODULE_TREE_ITEM_INVALID");
      return;
    }
    HTREEITEM target = reinterpret_cast<HTREEITEM>(static_cast<uintptr_t>(raw));
    // Validate membership by a bounded walk, never pass an arbitrary caller pointer.
    std::vector<HTREEITEM> pending;
    auto first = reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_ROOT, 0));
    if (first)
      pending.push_back(first);
    bool found = false;
    int visited = 0;
    while (!pending.empty() && visited++ < 8192) {
      auto item = pending.back();
      pending.pop_back();
      if (item == target) {
        found = true;
        break;
      }
      auto next = reinterpret_cast<HTREEITEM>(
               SendMessageW(tree, TVM_GETNEXTITEM, TVGN_NEXT, reinterpret_cast<LPARAM>(item))),
           child = reinterpret_cast<HTREEITEM>(
               SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(item)));
      if (next)
        pending.push_back(next);
      if (child && !rootsOnly)
        pending.push_back(child);
    }
    if (!found) {
      Fail(b, L"LIVE_MODULE_TREE_ITEM_INVALID");
      return;
    }
    if (editGraph) {
      const auto action = std::wstring(b->value);
      if (action == L"enable" || action == L"disable") {
        const auto rows = TriggerGraphRows(tree);
        const auto row = std::find_if(rows.begin(), rows.end(), [&](const TriggerGraphRow& r) { return r.handle == target; });
        if (Text(root).rfind(L"Triggers - [", 0) != 0 || id != 134 || row == rows.end() || row->parent < 0 || !TriggerFlagGroups(rows, true)[row->parent]) {
          Fail(b, L"LIVE_TRIGGER_FLAG_BRANCH_REQUIRED"); return;
        }
        SetActiveWindow(root); SetFocus(tree);
        if (!SelectTriggerFlagRow(tree, target, rows)) { Fail(b, L"LIVE_TRIGGER_GRAPH_SELECTION_CHANGED"); return; }
        const auto cmd = TriggerRowEnabledMenu(root);
        const auto state = cmd.menu ? GetMenuState(cmd.menu, cmd.position, MF_BYPOSITION) : UINT(-1);
        if (state == UINT(-1) || (state & (MF_DISABLED | MF_GRAYED))) { Fail(b, L"LIVE_TRIGGER_ROW_COMMAND_UNAVAILABLE"); return; }
        if (bool(state & MF_CHECKED) == (action == L"enable")) { Result(b, L"{\"submitted\":false}"); return; }
        SendMessageW(root, WM_COMMAND, cmd.id, 0);
        Result(b, L"{\"submitted\":true}"); return;
      }
      const bool deleteDeclaration = id == 28 && action == L"delete_declaration";
      const wchar_t *label = (action == L"delete" || deleteDeclaration) ? L"Clear"
                             : action == L"up"   ? L"Move Up"
                             : action == L"down" ? L"Move Down"
                             : action == L"in"   ? L"Move In"
                             : action == L"out"  ? L"Move Out"
                                                 : nullptr;
      if (Text(root).rfind(L"Triggers - [", 0) != 0 || (!deleteDeclaration && id != 134 && id != 154) || !label ||
          (deleteDeclaration && (!SendMessageW(tree, TVM_GETNEXTITEM, TVGN_PARENT, reinterpret_cast<LPARAM>(target)) ||
                                 SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CHILD, reinterpret_cast<LPARAM>(target)))) ||
          SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0)) {
        Fail(b, L"LIVE_TRIGGER_GRAPH_COMMAND_INVALID");
        return;
      }
      SetActiveWindow(root);
      SetFocus(tree);
      SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(target));
      if (GetFocus() != tree || reinterpret_cast<HTREEITEM>(
                                    SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0)) != target) {
        Fail(b, L"LIVE_TRIGGER_GRAPH_SELECTION_CHANGED");
        return;
      }
      if (!TriggerGraphSingleSelection(tree) || !Invoke(root, label)) {
        Fail(b, L"LIVE_TRIGGER_GRAPH_COMMAND_UNAVAILABLE");
        return;
      }
      Result(b, L"{\"submitted\":true,\"retryMutation\":false}");
      return;
    }
    if (rename) {
      auto name = std::wstring(b->value);
      const bool member = id == 134 || id == 154 || id == 234 || id == 274;
      if ((id != 28 && !member) || name.empty() || name.size() > (member ? 63 : 80) ||
          std::any_of(name.begin(), name.end(), [](wchar_t c) { return c < 32 || c == L'*' || c == L'/'; }) ||
          SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0)) {
        Fail(b, L"LIVE_TRIGGER_RENAME_INPUT_INVALID_OR_BUSY");
        return;
      }
      wchar_t old[512]{};
      TVITEMW item{};
      item.mask = TVIF_TEXT;
      item.hItem = target;
      item.pszText = old;
      item.cchTextMax = 512;
      if (!SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item))) {
        Fail(b, L"LIVE_TRIGGER_RENAME_ITEM_UNREADABLE");
        return;
      }
      if (member) {
        const auto rows = TriggerGraphRows(tree);
        auto row = std::find_if(rows.begin(), rows.end(), [&](const TriggerGraphRow &r) { return r.handle == target; });
        const auto group = row != rows.end() && row->parent >= 0 ? rows[row->parent].text : L"";
        if (!(id == 234 ? group == L"Values" : id == 274 ? group == L"Variables"
               : group == L"Local Variables" || group == L"Parameters")) {
          Fail(b, L"LIVE_TRIGGER_RENAME_DECLARATION_REQUIRED"); return;
        }
      }
      SetActiveWindow(root);
      SetFocus(tree);
      SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(target));
      if (!Invoke(root, L"Rename")) {
        Fail(b, L"LIVE_TRIGGER_RENAME_COMMAND_UNAVAILABLE");
        return;
      }
      HWND edit = reinterpret_cast<HWND>(SendMessageW(tree, TVM_GETEDITCONTROL, 0, 0));
      std::wstring label = old, editable = edit ? Text(edit) : L"";
      bool decorated = !editable.empty() && label.size() > editable.size() + 3 &&
                       (label.rfind(editable + L" <", 0) == 0 || label.rfind(editable + L" = ", 0) == 0) && label.back() == L'>';
      if (!edit || Class(edit) != L"Edit" || (editable != label && !decorated)) {
        if (edit && Class(edit) == L"Edit")
          SendMessageW(tree, TVM_ENDEDITLABELNOW, TRUE, 0);
        Fail(b, L"LIVE_TRIGGER_RENAME_INLINE_MISMATCH");
        return;
      }
      SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(name.c_str()));
      if (Text(edit) != name) {
        SendMessageW(tree, TVM_ENDEDITLABELNOW, TRUE, 0);
        Fail(b, L"LIVE_TRIGGER_RENAME_VALUE_UNCONFIRMED");
        return;
      }
      // The Editor can return zero even after its rename handler committed.
      // Treat the message as submitted and verify the actual tree separately.
      SendMessageW(tree, TVM_ENDEDITLABELNOW, FALSE, 0);
      Result(b, L"{\"submitted\":true,\"displaySuffix\":" +
                    Quote(decorated ? label.substr(editable.size()) : L"") +
                    L",\"retryMutation\":false}");
      return;
    }
    if (Text(root).rfind(L"UI - [", 0) == 0) {
      HWND edit = Control(root, 19, L"Scintilla");
      if (edit && SendMessageW(edit, 2159, 0, 0) && !SendMessageW(edit, 2140, 0, 0)) {
        auto selected =
            reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0));
        if (selected != target) {
          Fail(b, L"LIVE_UI_PENDING_BUFFER_PRESERVED");
          return;
        }
        Result(b, L"{\"selectionRequested\":true,\"unchanged\":true,\"mapMutation\":false}");
        return;
      }
    }
    SetActiveWindow(root);
    SetFocus(tree);
    SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(target));
    Result(b, L"{\"selectionRequested\":true,\"mapMutation\":false}");
    return;
  }
  if (std::wstring(b->field) == L"menus") {
    Result(b, L"{\"menus\":" + TerrainMenus(root, GetMenu(root)) + L",\"mapMutation\":false}");
    return;
  }
  if (std::wstring(b->field) == L"tree_page") {
    wchar_t *idEnd = nullptr, *offsetEnd = nullptr;
    long id = wcstol(b->unit, &idEnd, 10), offset = wcstol(b->value, &offsetEnd, 10);
    if (!b->unit[0] || !idEnd || *idEnd || id < 1 || id > 10000 || !b->value[0] || !offsetEnd ||
        *offsetEnd || offset < 0 || offset > 8192) {
      Fail(b, L"LIVE_MODULE_TREE_PAGE_INVALID");
      return;
    }
    HWND tree = TriggerControlTree(root, int(id));
    auto snapshot = tree ? ModuleTree(tree, false, int(offset), true) : ModuleTreeView{};
    if (!tree || !IsWindowVisible(tree) || snapshot.hash.empty()) {
      Fail(b, L"LIVE_MODULE_TREE_UNREADABLE");
      return;
    }
    if (b->expected[0] && snapshot.hash != b->expected) {
      Fail(b, L"LIVE_MODULE_TREE_CHANGED");
      return;
    }
    Result(b, L"{\"tree\":" + snapshot.json + L",\"mapMutation\":false}");
    return;
  }
  if (std::wstring(b->field) == L"trees" || std::wstring(b->field) == L"roots") {
    std::wstring out = L"{\"trees\":[";
    bool comma = false;
    for (HWND h : Children(root))
      if (IsWindowVisible(h) && Class(h) == L"SysTreeView32") {
        auto tree = ModuleTree(h, std::wstring(b->field) == L"roots");
        if (tree.json.empty()) {
          Fail(b, L"LIVE_MODULE_TREE_UNREADABLE");
          return;
        }
        if (comma)
          out += L",";
        comma = true;
        out += tree.json;
      }
    Result(b, out + L"],\"mapMutation\":false}");
    return;
  }
  std::wstring out = L"{\"title\":" + Quote(Text(root)) + L",\"controls\":[";
  bool comma = false;
  for (HWND h : Children(root))
    if (IsWindowVisible(h)) {
      if (comma)
        out += L",";
      comma = true;
      out += L"{\"id\":" + std::to_wstring(GetDlgCtrlID(h)) + L",\"type\":" + Quote(Class(h)) +
             L",\"text\":" + (Class(h) == L"Scintilla" ? L"null" : Quote(Text(h)));
      if (Class(h) == L"SysListView32")
        out += L",\"table\":" + Table(h, 8);
      if (Class(h) == L"ComboBox") {
        auto count = SendMessageW(h, CB_GETCOUNT, 0, 0);
        out += L",\"optionsTotal\":" + std::to_wstring(count) + L",\"optionsTruncated\":" +
               std::wstring(count < 0 || count > 32 ? L"true" : L"false") + L",\"options\":[";
        for (int i = 0; i < count && i < 32; i++) {
          auto length = SendMessageW(h, CB_GETLBTEXTLEN, i, 0);
          if (length < 0 || length > 1024) {
            Fail(b, L"LIVE_MODULE_COMBO_TEXT_BOUND");
            return;
          }
          std::vector<wchar_t> label(size_t(length) + 1);
          SendMessageW(h, CB_GETLBTEXT, i, reinterpret_cast<LPARAM>(label.data()));
          if (i)
            out += L",";
          out += L"{\"index\":" + std::to_wstring(i) + L",\"text\":" + Quote(label.data()) + L"}";
        }
        out += L"]";
      }
      out += L"}";
    }
  Result(b, out + L"],\"mapMutation\":false}");
}

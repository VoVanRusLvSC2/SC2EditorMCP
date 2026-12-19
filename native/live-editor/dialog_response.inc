static void ComponentRespond(LiveDataRequest *b, HWND root, bool currentEditor, std::wstring mode,
                             HWND dialog, bool renameLayout, bool ui) {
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

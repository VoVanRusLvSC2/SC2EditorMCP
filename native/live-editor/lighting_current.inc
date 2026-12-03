// Bounded original Lighting tool controls in the qualified 98745 GUI thread.
static HWND CurrentLightingWindow(HWND terrain) {
  HWND found = nullptr;
  for (HWND window : Roots()) {
    if (!IsWindowVisible(window) || Class(window) != L"#32770" ||
        Text(window) != L"Lighting - StarCraft II Editor" ||
        GetWindowThreadProcessId(window, nullptr) != GetWindowThreadProcessId(terrain, nullptr)) continue;
    if (found) return nullptr;
    found = window;
  }
  return found;
}

static std::wstring LightingMapName(std::wstring source) {
  std::replace(source.begin(), source.end(), L'\\', L'/');
  const auto separator = source.find_last_of(L'/');
  if (separator != std::wstring::npos) source = source.substr(separator + 1);
  std::transform(source.begin(), source.end(), source.begin(), [](wchar_t c) { return towlower(c); });
  const std::wstring extension = L".sc2map";
  return source.size() > extension.size() &&
      source.compare(source.size() - extension.size(), extension.size(), extension) == 0 ? source : L"";
}

static int CurrentLightingSource(HWND combo, const std::wstring &mapName) {
  const auto count = SendMessageW(combo, CB_GETCOUNT, 0, 0);
  if (mapName.empty() || count < 1 || count > 128) return -1;
  int found = -1;
  for (int index = 0; index < count; ++index) {
    wchar_t text[512]{};
    const auto length = SendMessageW(combo, CB_GETLBTEXTLEN, index, 0);
    if (length <= 0 || length >= _countof(text) ||
        SendMessageW(combo, CB_GETLBTEXT, index, reinterpret_cast<LPARAM>(text)) != length) return -1;
    if (LightingMapName(text) != mapName) continue;
    if (found >= 0) return -1;
    found = index;
  }
  return found;
}

static std::wstring LightingNodeLabel(HWND tree, HTREEITEM handle) {
  wchar_t text[256]{};
  TVITEMW item{};
  item.mask = TVIF_TEXT;
  item.hItem = handle;
  item.pszText = text;
  item.cchTextMax = _countof(text);
  return SendMessageW(tree, TVM_GETITEMW, 0, reinterpret_cast<LPARAM>(&item)) ? text : L"";
}

static HTREEITEM CurrentLightingTime(HWND tree, const std::wstring &preset, const std::wstring &time) {
  const auto count = SendMessageW(tree, TVM_GETCOUNT, 0, 0);
  if (count < 1 || count > 1024) return nullptr;
  const auto suffix = L" (" + preset + L")";
  auto next = [&](UINT relation, HTREEITEM item = nullptr) {
    return reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, relation, reinterpret_cast<LPARAM>(item)));
  };
  HTREEITEM light = nullptr, result = nullptr;
  for (auto group = next(TVGN_ROOT); group; group = next(TVGN_NEXT, group))
    for (auto item = next(TVGN_CHILD, group); item; item = next(TVGN_NEXT, item)) {
      const auto label = LightingNodeLabel(tree, item);
      if (label.size() <= suffix.size() || label.compare(label.size() - suffix.size(), suffix.size(), suffix) != 0)
        continue;
      if (light) return nullptr;
      light = item;
      for (auto child = next(TVGN_CHILD, item); child; child = next(TVGN_NEXT, child))
        if (LightingNodeLabel(tree, child) == time) {
          if (result) return nullptr;
          result = child;
        }
    }
  return result;
}

static void CurrentLightingCatalog(LiveDataRequest *request, HWND tree, unsigned offset) {
  const auto count = SendMessageW(tree, TVM_GETCOUNT, 0, 0);
  if (count < 0 || count > 1024) { Fail(request, L"LIVE_LIGHTING_CATALOG_BOUND"); return; }
  const auto next = [&](UINT relation, HTREEITEM item = nullptr) {
    return reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, relation, reinterpret_cast<LPARAM>(item)));
  };
  std::wstring rows;
  unsigned total = 0, returned = 0;
  for (auto group = next(TVGN_ROOT); group; group = next(TVGN_NEXT, group)) {
    for (auto item = next(TVGN_CHILD, group); item; item = next(TVGN_NEXT, item)) {
      const auto label = LightingNodeLabel(tree, item);
      const auto separator = label.rfind(L" (");
      if (separator == label.npos || separator + 3 >= label.size() || label.back() != L')') continue;
      if (total++ < offset || returned >= 16 || rows.size() > 24000) continue;
      const auto id = label.substr(separator + 2, label.size() - separator - 3);
      std::wstring times;
      for (auto child = next(TVGN_CHILD, item); child; child = next(TVGN_NEXT, child)) {
        if (!times.empty()) times += L",";
        times += Quote(LightingNodeLabel(tree, child));
        if (times.size() > 4096) { Fail(request, L"LIVE_LIGHTING_CATALOG_TIME_BOUND"); return; }
      }
      if (returned++) rows += L",";
      rows += L"{\"id\":" + Quote(id) + L",\"label\":" + Quote(label.substr(0, separator)) +
              L",\"times\":[" + times + L"]}";
    }
  }
  if (offset > total) { Fail(request, L"LIVE_LIGHTING_CATALOG_PAGE_INVALID"); return; }
  const auto nextOffset = offset + returned;
  Result(request, L"{\"status\":\"inspected\",\"total\":" + std::to_wstring(total) +
                  L",\"nextOffset\":" + (nextOffset < total ? std::to_wstring(nextOffset) : L"null") +
                  L",\"presets\":[" + rows + L"]}");
}

struct CurrentLightingAmbient {
  HWND sliders[3]{};
  int values[3]{};
};

static bool BindLightingAmbient(HWND window, CurrentLightingAmbient &ambient) {
  constexpr int sliderIds[]{18, 21, 24}, editIds[]{16, 19, 22};
  for (int index = 0; index < 3; ++index) {
    HWND slider = Control(window, sliderIds[index], L"msctls_trackbar32"),
         edit = Control(window, editIds[index], L"Edit");
    if (!slider || !edit || GetParent(slider) != window || !IsWindowVisible(slider) || !IsWindowVisible(edit) ||
        !IsWindowEnabled(slider) || !IsWindowEnabled(edit) || SendMessageW(slider, TBM_GETRANGEMIN, 0, 0) != 0 ||
        SendMessageW(slider, TBM_GETRANGEMAX, 0, 0) != 255) return false;
    const auto value = SendMessageW(slider, TBM_GETPOS, 0, 0);
    if (value < 0 || value > 255 || Text(edit) != std::to_wstring(value)) return false;
    ambient.sliders[index] = slider;
    ambient.values[index] = int(value);
  }
  return true;
}

static std::wstring LightingRgb(const int (&values)[3]) {
  return std::to_wstring(values[0]) + L"," + std::to_wstring(values[1]) + L"," + std::to_wstring(values[2]);
}

struct CurrentLightingMultipliers {
  HWND sliders[2]{};
  int positions[2]{};
};

static bool BindLightingMultipliers(HWND window, CurrentLightingMultipliers &values) {
  constexpr int sliderIds[]{47, 50}, editIds[]{45, 48};
  for (int index = 0; index < 2; ++index) {
    auto slider = Control(window, sliderIds[index], L"msctls_trackbar32");
    auto edit = Control(window, editIds[index], L"Edit");
    if (!slider || !edit || GetParent(slider) != window || !IsWindowVisible(slider) || !IsWindowVisible(edit) ||
        !IsWindowEnabled(slider) || !IsWindowEnabled(edit) || SendMessageW(slider, TBM_GETRANGEMIN, 0, 0) != 0 ||
        SendMessageW(slider, TBM_GETRANGEMAX, 0, 0) != 3200) return false;
    const auto position = SendMessageW(slider, TBM_GETPOS, 0, 0);
    auto text = Text(edit);
    wchar_t *end = nullptr;
    const auto value = wcstod(text.c_str(), &end);
    if (position < 0 || position > 3200 || end == text.c_str() || *end || !std::isfinite(value) ||
        std::abs(value * 100 - position) > 0.0001) return false;
    values.sliders[index] = slider;
    values.positions[index] = int(position);
  }
  return true;
}

static std::wstring LightingMultiplierPositions(const int (&positions)[2]) {
  return std::to_wstring(positions[0]) + L"," + std::to_wstring(positions[1]);
}

static void CurrentLightingExecute(LiveDataRequest *request, HWND root) {
  const auto caption = Text(root);
  const auto documentCaption = PlacementTitle(caption);
  const auto state = DocumentRefreshInspect(root);
  const std::wstring operation = request->field, preset = request->unit, packet = request->value;
  const auto separator = packet.find(L'|');
  const auto time = packet.substr(0, separator);
  const bool withMultipliers = operation == L"inspect_properties" || operation == L"set_properties";
  const bool write = operation == L"set" || operation == L"set_properties";
  const bool inspect = operation == L"inspect" || operation == L"inspect_properties";
  const bool catalog = operation == L"catalog";
  wchar_t *offsetEnd = nullptr;
  const auto offset = catalog ? wcstoul(packet.c_str(), &offsetEnd, 10) : 0;
  const auto end = documentCaption.rfind(L"] - StarCraft II Editor");
  constexpr auto prefix = sizeof(L"Terrain - [") / sizeof(wchar_t) - 1;
  if (request->pid != GetCurrentProcessId() || caption != request->title ||
      caption.rfind(L"Terrain - [", 0) != 0 || end <= prefix || end == std::wstring::npos ||
      !IsWindowEnabled(root) || state.documents != 1 || state.pendingInput || state.pendingXml ||
      (write && !state.ready) || (!inspect && !write && !catalog) ||
      (catalog ? packet.empty() || *offsetEnd || offset > 1024 || std::to_wstring(offset) != packet :
      (preset.empty() || preset.size() > 63 || std::any_of(preset.begin(), preset.end(), [](wchar_t c) {
        return !(c >= L'a' && c <= L'z') && !(c >= L'A' && c <= L'Z') &&
            !(c >= L'0' && c <= L'9') && c != L'_';
      }) || time.size() != 8 || time[2] != L':' || time[5] != L':' ||
      (write ? separator == std::wstring::npos : separator != std::wstring::npos)))) {
    Fail(request, L"LIVE_LIGHTING_CONTEXT_CHANGED"); return;
  }
  const auto loading = [&] { Result(request, L"{\"status\":\"loading\"}"); };
  HWND window = CurrentLightingWindow(root);
  if (!window) {
    if (!write && Invoke(root, L"Lighting")) loading();
    else Fail(request, L"LIVE_LIGHTING_WINDOW_UNAVAILABLE");
    return;
  }
  HWND focus = GetFocus();
  if (!IsWindowEnabled(window) || (focus && IsChild(window, focus) && Class(focus) == L"Edit" &&
      SendMessageW(focus, EM_GETMODIFY, 0, 0))) {
    Fail(request, L"LIVE_LIGHTING_MANUAL_INPUT"); return;
  }
  HWND combo = Control(window, 183, L"ComboBox"), tree = Control(window, 184, L"SysTreeView32");
  const auto source = combo ? CurrentLightingSource(combo, LightingMapName(documentCaption.substr(prefix, end - prefix))) : -1;
  if (source < 0 || !tree || !IsWindowVisible(tree) || !IsWindowEnabled(tree) ||
      !IsWindowVisible(combo) || !IsWindowEnabled(combo)) {
    Fail(request, L"LIVE_LIGHTING_MAP_SOURCE_UNAVAILABLE"); return;
  }
  if (SendMessageW(combo, CB_GETCURSEL, 0, 0) != source) {
    if (write || SendMessageW(combo, CB_SETCURSEL, source, 0) != source) {
      Fail(request, L"LIVE_LIGHTING_MAP_SOURCE_CHANGED"); return;
    }
    SendMessageW(window, WM_COMMAND, MAKEWPARAM(183, CBN_SELCHANGE), reinterpret_cast<LPARAM>(combo));
    loading(); return;
  }
  if (catalog) { CurrentLightingCatalog(request, tree, offset); return; }
  const auto item = CurrentLightingTime(tree, preset, time);
  if (!item) { Fail(request, L"LIVE_LIGHTING_PRESET_TIME_UNAVAILABLE"); return; }
  const auto caret = [&] {
    return reinterpret_cast<HTREEITEM>(SendMessageW(tree, TVM_GETNEXTITEM, TVGN_CARET, 0));
  };
  if (caret() != item) {
    if (write || !SendMessageW(tree, TVM_SELECTITEM, TVGN_CARET, reinterpret_cast<LPARAM>(item))) {
      Fail(request, L"LIVE_LIGHTING_SELECTION_CHANGED"); return;
    }
    loading(); return;
  }
  CurrentLightingAmbient before{};
  CurrentLightingMultipliers multipliers{};
  if (!BindLightingAmbient(window, before) || (withMultipliers && !BindLightingMultipliers(window, multipliers))) {
    Fail(request, L"LIVE_LIGHTING_CONTROLS_CHANGED"); return;
  }
  const auto currentPositions = withMultipliers ? LightingMultiplierPositions(multipliers.positions) : L"";
  const auto fingerprint = PlacementHash(state.fingerprint + L":" +
      std::to_wstring(reinterpret_cast<uintptr_t>(window)) + L":" + std::to_wstring(source) + L":" +
      std::to_wstring(reinterpret_cast<uintptr_t>(item)) + L":" + preset + L":" + time + L":" + LightingRgb(before.values) +
      (withMultipliers ? L":" + currentPositions : L""));
  if (!write) {
    Result(request, L"{\"status\":\"inspected\",\"fingerprint\":" + Quote(fingerprint) +
                    L",\"rgb\":[" + LightingRgb(before.values) + L"]" +
                    (withMultipliers ? L",\"positions\":[" + currentPositions + L"]" : L"") + L"}"); return;
  }
  int desired[3]{}, consumed = 0;
  const auto endRgb = packet.find(L'|', separator + 1);
  const auto rgb = packet.substr(separator + 1, endRgb - separator - 1);
  int positions[2]{}, positionsLength = 0;
  const auto positionText = endRgb == std::wstring::npos ? L"" : packet.substr(endRgb + 1);
  if (fingerprint != request->expected || swscanf_s(rgb.c_str(), L"%d,%d,%d%n", &desired[0], &desired[1], &desired[2], &consumed) != 3 ||
      consumed != rgb.size() || LightingRgb(desired) != rgb ||
      std::any_of(std::begin(desired), std::end(desired), [](int value) { return value < 0 || value > 255; }) ||
      (withMultipliers ? endRgb == std::wstring::npos ||
          swscanf_s(positionText.c_str(), L"%d,%d%n", &positions[0], &positions[1], &positionsLength) != 2 ||
          positionsLength != positionText.size() || LightingMultiplierPositions(positions) != positionText ||
          std::any_of(std::begin(positions), std::end(positions), [](int value) { return value < 0 || value > 3200; })
        : endRgb != std::wstring::npos)) {
    Fail(request, L"LIVE_LIGHTING_CONFIGURATION_STALE"); return;
  }
  // The original slider handler reads all three controls as one color.
  if (LightingRgb(before.values) != rgb) {
    for (int index = 0; index < 3; ++index)
      SendMessageW(before.sliders[index], TBM_SETPOS, TRUE, desired[index]);
    SendMessageW(window, WM_HSCROLL, TB_ENDTRACK, reinterpret_cast<LPARAM>(before.sliders[0]));
  }
  if (withMultipliers) {
    for (int index = 0; index < 2; ++index) {
      if (positions[index] == multipliers.positions[index]) continue;
      const auto slider = multipliers.sliders[index];
      SendMessageW(slider, TBM_SETPOS, TRUE, positions[index]);
      SendMessageW(window, WM_HSCROLL, TB_ENDTRACK, reinterpret_cast<LPARAM>(slider));
    }
  }
  CurrentLightingAmbient after{};
  CurrentLightingMultipliers updated{};
  if (caret() != item || SendMessageW(combo, CB_GETCURSEL, 0, 0) != source || !BindLightingAmbient(window, after) ||
      LightingRgb(after.values) != rgb || (withMultipliers && (!BindLightingMultipliers(window, updated) ||
          LightingMultiplierPositions(updated.positions) != positionText))) {
    Result(request, L"{\"status\":\"unknown\",\"retryMutation\":false}"); return;
  }
  Result(request, L"{\"status\":\"applied\",\"rgb\":[" + LightingRgb(after.values) + L"]" +
                  (withMultipliers ? L",\"positions\":[" + LightingMultiplierPositions(updated.positions) + L"]" : L"") +
                  L",\"retryMutation\":false}");
}

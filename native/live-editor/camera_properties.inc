// Original map camera list, capture button and properties dialog.
// Keep the five original pose fields first for existing requests.
struct CameraNumberField {
  int id;
  double minimum, maximum;
  double stepsPerUnit = 2;
};
static constexpr CameraNumberField kCameraPoseFields[]{
    {536, 0, 256},       // Target - X
    {539, 0, 256},       // Target - Y
    {518, 1, 256},       // Distance
    {534, 0, 89.5},      // Target - Pitch
    {543, 0, 359.5},     // Target - Yaw
    {488, 1, 179},       // Angle - Field Of View
    {492, -179.5, 179.5},// Angle - Roll
    {521, 1, 8192},      // Distance - Far Clip
    {524, 0.5, 256},     // Distance - Near Clip
    {527, 0, 8192},      // Distance - Shadow Clip
    {545, -256, 256},    // Target - Z Offset
    {500, 0, 1},         // Depth of Field - Amount
    {509, 0, 256},       // Depth of Field - Focus Depth
    {512, 0, 256},       // Depth of Field - Start
    {503, 0, 256},       // Depth of Field - End
    {515, 0, 256},       // Depth of Field - Start (Near)
    {506, 0, 256},       // Depth of Field - End (Near)
    {497, 0.5, 64},      // Bokeh - F Stop
    {494, 0, 64},        // Bokeh - CoC Diameter
    {530, 0, 1, 1},      // DoF - Type
};

static HWND CurrentCameraList(HWND root) {
  int labels = 0;
  for (HWND child : Children(root))
    if (IsWindowVisible(child) && Class(child) == L"Static" && Text(child) == L"Layer: Cameras") ++labels;
  return labels == 1 ? CurrentTerrainList(root, 927) : nullptr;
}

static std::wstring CameraSceneHash(HWND list) {
  if (!list) return L"";
  const auto count = SendMessageW(list, LVM_GETITEMCOUNT, 0, 0);
  if (count < 0 || count > 128) return L"";
  std::wstring fingerprint = std::to_wstring(count);
  for (int row = 0; row < count; ++row) {
    const auto name = Cell(list, row, 0);
    if (name.empty()) return L"";
    fingerprint += L"\x1e" + std::to_wstring(name.size()) + L":" + name;
  }
  return PlacementHash(fingerprint);
}

static bool SelectCurrentCamera(HWND root, const std::wstring &name, bool select) {
  auto list = CurrentCameraList(root);
  if (CameraSceneHash(list).empty() || name.empty()) return false;
  int row = -1;
  for (int i = 0; i < SendMessageW(list, LVM_GETITEMCOUNT, 0, 0); ++i) if (Cell(list, i, 0) == name) {
    if (row >= 0) return false;
    row = i;
  }
  if (row < 0) return false;
  if (select) SetActiveWindow(root);
  return select ? SelectRegionRow(list, row) : RegionRowSelected(list, row);
}

static bool CameraDialogName(HWND dialog, const std::wstring &name) {
  if (name.empty() || Text(dialog) != L"Camera Properties") return false;
  int labels = 0;
  for (HWND child : Children(dialog))
    if (IsWindowVisible(child) && Class(child) == L"Static" && Text(child) == name) ++labels;
  return labels == 1;
}

static HWND CameraCaptureButton(HWND root) {
  auto button = Control(root, 921, L"Button");
  return button && IsWindowVisible(button) && IsWindowEnabled(button) &&
      Clean(Text(button)) == L"Create Camera" ? button : nullptr;
}

static bool ConfigureCameraPose(HWND dialog, const std::wstring &name, const std::wstring &value) {
  if (!CameraDialogName(dialog, name)) return false;
  constexpr int fields = ARRAYSIZE(kCameraPoseFields);
  const int count = 1 + static_cast<int>(std::count(value.begin(), value.end(), L'|'));
  if (count != 5 && count != fields - 1 && count != fields) return false;
  HWND edits[fields]{};
  HWND container = nullptr;
  double before[fields]{}, target[fields]{};
  std::wstring values[fields];
  auto cursor = value.c_str();
  for (int index = 0; index < count; ++index) {
    const auto &field = kCameraPoseFields[index];
    const auto edit = Control(dialog, field.id, L"Edit");
    auto parent = edit ? GetParent(edit) : nullptr;
    if (!parent || !IsChild(dialog, parent) || Class(parent) != L"Container" ||
        (container && container != parent) || !IsWindowVisible(edit) || !IsWindowEnabled(edit) ||
        (GetWindowLongPtrW(edit, GWL_STYLE) & ES_READONLY)) return false;
    container = parent;
    edits[index] = edit;
    wchar_t *end = nullptr;
    auto text = Text(edit);
    before[index] = wcstod(text.c_str(), &end);
    if (!end || end == text.c_str() || *end || !std::isfinite(before[index])) return false;
    target[index] = wcstod(cursor, &end);
    if (!end || end == cursor || *end != (index == count - 1 ? 0 : L'|') || !std::isfinite(target[index])) return false;
    if (target[index] != before[index] && (target[index] < field.minimum || target[index] > field.maximum ||
        std::floor(target[index] * field.stepsPerUnit) != target[index] * field.stepsPerUnit)) return false;
    values[index].assign(cursor, static_cast<size_t>(end - cursor));
    cursor = end + 1;
  }
  constexpr int farClip = 7, nearClip = 8;
  if (count > nearClip && (target[farClip] != before[farClip] || target[nearClip] != before[nearClip]) &&
      target[nearClip] >= target[farClip]) return false;
  for (int index = 0; index < count; ++index) {
    const auto edit = edits[index];
    const auto id = kCameraPoseFields[index].id;
    if (target[index] == before[index]) continue;
    if (!SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(values[index].c_str()))) return false;
    SendMessageW(container, WM_COMMAND, MAKEWPARAM(id, EN_CHANGE), reinterpret_cast<LPARAM>(edit));
    SendMessageW(container, WM_COMMAND, MAKEWPARAM(id, EN_KILLFOCUS), reinterpret_cast<LPARAM>(edit));
  }
  for (int index = 0; index < count; ++index) {
    auto text = Text(edits[index]);
    wchar_t *end = nullptr;
    if (wcstod(text.c_str(), &end) != target[index] || !end || end == text.c_str() || *end) return false;
  }
  return CameraDialogName(dialog, name);
}

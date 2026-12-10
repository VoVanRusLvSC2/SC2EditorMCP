// Each pair of stock swatches addresses the two ends of the same color gradient.
struct FontColorControl {
  const wchar_t *property;
  int id;
};

static constexpr FontColorControl fontColors[] = {
  {L"textColorStart", 32}, {L"textColorEnd", 33},
  {L"disabledColorStart", 34}, {L"disabledColorEnd", 35},
  {L"highlightColorStart", 36}, {L"highlightColorEnd", 37},
  {L"hotkeyColorStart", 38}, {L"hotkeyColorEnd", 39},
  {L"hyperlinkColorStart", 40}, {L"hyperlinkColorEnd", 41},
  {L"glowColor", 42},
};

static std::wstring FontSwatchColor(HWND button) {
  if (!button || !(GetWindowLongW(button, GWL_STYLE) & BS_BITMAP)) return {};
  const auto image = reinterpret_cast<HBITMAP>(SendMessageW(button, BM_GETIMAGE, IMAGE_BITMAP, 0));
  BITMAP bitmap{};
  if (!image || GetObjectW(image, sizeof(bitmap), &bitmap) != sizeof(bitmap) ||
      bitmap.bmWidth < 5 || bitmap.bmWidth > 128 || bitmap.bmHeight < 5 || bitmap.bmHeight > 128) return {};
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(info.bmiHeader);
  info.bmiHeader.biWidth = bitmap.bmWidth;
  info.bmiHeader.biHeight = -bitmap.bmHeight;
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  std::vector<RGBQUAD> pixels(size_t(bitmap.bmWidth) * bitmap.bmHeight);
  const auto dc = GetDC(button);
  if (!dc) return {};
  const auto lines = GetDIBits(dc, image, 0, bitmap.bmHeight, pixels.data(), &info, DIB_RGB_COLORS);
  ReleaseDC(button, dc);
  if (lines != bitmap.bmHeight) return {};
  const int x = bitmap.bmWidth / 2, y = bitmap.bmHeight / 2;
  const auto index = [&](int dx, int dy) { return size_t(y + dy) * bitmap.bmWidth + x + dx; };
  const auto center = pixels[index(0, 0)];
  for (int dy = -1; dy <= 1; ++dy) {
    for (int dx = -1; dx <= 1; ++dx) {
      const auto pixel = pixels[index(dx, dy)];
      if (pixel.rgbRed != center.rgbRed || pixel.rgbGreen != center.rgbGreen || pixel.rgbBlue != center.rgbBlue) return {};
    }
  }
  wchar_t hex[7]{};
  swprintf_s(hex, std::size(hex), L"%02X%02X%02X", unsigned(center.rgbRed), unsigned(center.rgbGreen), unsigned(center.rgbBlue));
  return hex;
}

struct FontColorDialog {
  HWND root;
  unsigned before, target;
  UINT_PTR timer = 0;
  ULONGLONG deadline;
  bool answered = false, accepted = false;
};

static thread_local FontColorDialog *fontColorDialog = nullptr;

static bool FontColorNumber(HWND edit, unsigned expected) {
  return edit && Text(edit) == std::to_wstring(expected);
}

static void CALLBACK CompleteFontColor(HWND, UINT, UINT_PTR timer, DWORD) {
  const auto task = fontColorDialog;
  if (!task || task->timer != timer || task->answered || IsWindowEnabled(task->root)) return;
  const auto dialog = GetActiveWindow();
  if (!dialog || !IsWindowEnabled(dialog) || GetWindow(dialog, GW_OWNER) != task->root ||
      Class(dialog) != L"#32770" || Text(dialog) != L"Color") return;
  const auto ok = TextVisibleControl(dialog, IDOK, L"Button"), cancel = TextVisibleControl(dialog, IDCANCEL, L"Button");
  if (!ok || !cancel || Text(cancel) != L"Cancel") return;
  const HWND rgb[] = { TextVisibleControl(dialog, 706, L"Edit"),
                       TextVisibleControl(dialog, 707, L"Edit"), TextVisibleControl(dialog, 708, L"Edit") };
  constexpr unsigned shifts[] = {16, 8, 0};
  bool ready = GetTickCount64() < task->deadline;
  for (int i = 0; i < 3 && ready; ++i) {
    ready = FontColorNumber(rgb[i], (task->before >> shifts[i]) & 255) && IsWindowEnabled(rgb[i]);
  }
  for (int i = 0; i < 3 && ready; ++i) {
    const auto text = std::to_wstring((task->target >> shifts[i]) & 255);
    ready = SendMessageW(rgb[i], WM_SETTEXT, 0, reinterpret_cast<LPARAM>(text.c_str())) != FALSE;
  }
  for (int i = 0; i < 3 && ready; ++i) ready = FontColorNumber(rgb[i], (task->target >> shifts[i]) & 255);
  task->accepted = ready && IsWindowEnabled(ok) && PostMessageW(ok, BM_CLICK, 0, 0);
  task->answered = task->accepted || PostMessageW(cancel, BM_CLICK, 0, 0);
}

static void SetFontColor(LiveDataRequest *request, HWND root, HWND button, const std::wstring &before) {
  const std::wstring target = request->value;
  if (target.size() != 6 || !std::all_of(target.begin(), target.end(), [](wchar_t ch) {
    return (ch >= L'0' && ch <= L'9') || (ch >= L'A' && ch <= L'F');
  })) { Fail(request, L"LIVE_FONT_STYLE_COLOR_INVALID"); return; }
  if (target == before) { Result(request, L"{\"status\":\"unchanged\"}"); return; }
  if (fontColorDialog || !button || before.empty() || !IsWindowEnabled(button) || FontSwatchColor(button) != before) {
    Fail(request, L"LIVE_FONT_STYLE_COLOR_CHANGED"); return;
  }
  SetActiveWindow(root);
  SetFocus(button);
  if (GetActiveWindow() != root || GetFocus() != button) { Fail(request, L"LIVE_FONT_STYLE_COLOR_CHANGED"); return; }
  FontColorDialog task{root, unsigned(wcstoul(before.c_str(), nullptr, 16)),
    unsigned(wcstoul(target.c_str(), nullptr, 16)), 0, GetTickCount64() + 4000};
  task.timer = SetTimer(nullptr, 0, 30, CompleteFontColor);
  if (!task.timer) { Fail(request, L"LIVE_FONT_STYLE_COLOR_UNAVAILABLE"); return; }
  fontColorDialog = &task;
  SendMessageW(button, BM_CLICK, 0, 0);
  KillTimer(nullptr, task.timer);
  fontColorDialog = nullptr;
  if (!task.accepted || FontSwatchColor(button) != target || !DocumentRefreshInspect(root).dirty) {
    Fail(request, L"LIVE_FONT_STYLE_COLOR_WRITE_UNCONFIRMED"); return;
  }
  Result(request, L"{\"status\":\"applied\"}");
}

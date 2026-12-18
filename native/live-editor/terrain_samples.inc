static bool TerrainWorldCoordinate(const wchar_t* text, float& value) {
  wchar_t* end = nullptr;
  errno = 0;
  value = wcstof(text, &end);
  return !errno && end != text && !*end && std::isfinite(value) && std::abs(value) <= 65536.0f;
}

// Operation 95 only. The first point negotiates support before any group
// is requested. Parse all coordinates before observing the terrain.
static bool TerrainSampleCoordinates(const std::wstring &packet, std::vector<TerrainWorldPoint>& out) {
  if (packet.empty() || packet.size() >= 128) return false;
  size_t start = 0;
  while (true) {
    if (out.size() == 16) return false;
    const auto end = packet.find(L';', start);
    const auto pair = packet.substr(start, end - start);
    const auto comma = pair.find(L',');
    TerrainWorldPoint point{};
    if (comma == std::wstring::npos ||
        !TerrainWorldCoordinate(pair.substr(0, comma).c_str(), point.x) ||
        !TerrainWorldCoordinate(pair.substr(comma + 1).c_str(), point.y)) return false;
    out.push_back(point);
    if (end == std::wstring::npos) return true;
    start = end + 1;
  }
}

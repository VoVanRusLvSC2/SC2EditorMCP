#pragma once
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
constexpr unsigned kLiveMemoryMagic = 0x5343324c;
constexpr unsigned kLiveMemoryVersion = 1;
constexpr unsigned kLiveTerrainPoint = 95;
constexpr unsigned kLiveTerrainRaise = 96;
constexpr unsigned kLiveTerrainPaint = 100;
constexpr unsigned kLiveTerrainCliff = 101;
constexpr unsigned kLiveTerrainVision = 102;
constexpr unsigned kLiveTerrainAttributeHistory = 103;
constexpr unsigned kLiveTerrainWater = 104;
constexpr unsigned kLiveTerrainPathing = 106;
constexpr unsigned kLiveTerrainVisibility = 107;
constexpr unsigned kLiveArchiveOpen = 108;
constexpr unsigned kLiveHistoryMenu = 109;
constexpr unsigned kLiveLightingAmbient = 110;
constexpr unsigned kLiveRegionCreate = 111;
constexpr unsigned kLiveDataShortcuts = 112;
constexpr unsigned kLiveTriggerPatchHistory = 113;
#ifndef SC2_LIVE_BUILD_TAG
#define SC2_LIVE_BUILD_TAG "dev"
#endif
#define LIVE_WIDEN_(x) L##x
#define LIVE_WIDEN(x) LIVE_WIDEN_(x)
constexpr wchar_t kLiveMemoryMessage[] =
    L"SC2EditorToolkit.LiveData.v1." LIVE_WIDEN(SC2_LIVE_BUILD_TAG);
struct LiveDataRequest {
  unsigned magic, version, operation;
  volatile LONG state;
  unsigned error, pid;
  unsigned long long window;
  wchar_t title[1024], unit[128], field[128], expected[128], value[128], token[64];
  wchar_t result[32768];
};

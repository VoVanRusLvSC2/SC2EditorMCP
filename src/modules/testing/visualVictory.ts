import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const readText = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
} | Select-Object -First 1
function ReadAsync($operation,[Type]$resultType) {
  $task=$asTask.MakeGenericMethod($resultType).Invoke($null,@($operation))
  if (-not $task.Wait(8000)) { throw 'OCR operation timed out' }
  return $task.Result
}
$storage=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$streamType=[Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
$decoderType=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$bitmapType=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$ocr=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$resultType=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$language=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]::new('en-US')
$engine=$ocr::TryCreateFromLanguage($language)
if (-not $engine) { throw 'English OCR unavailable' }
$file=ReadAsync ($storage::GetFileFromPathAsync($env:SC2_OCR_FRAME)) $storage
$stream=ReadAsync ($file.OpenReadAsync()) $streamType
try {
  $decoder=ReadAsync ($decoderType::CreateAsync($stream)) $decoderType
  $bitmap=ReadAsync ($decoder.GetSoftwareBitmapAsync()) $bitmapType
  try {
    $result=ReadAsync ($engine.RecognizeAsync($bitmap)) $resultType
  } finally { $bitmap.Dispose() }
  # A dark frame may have only a few small HUD labels. Re-read the same stream once.
  if (@($result.Lines | ForEach-Object { $_.Text }).Count -eq 0 -and
      [long]$decoder.PixelWidth * $decoder.PixelHeight -le 2500000 -and
      2 * [Math]::Max($decoder.PixelWidth,$decoder.PixelHeight) -le $ocr::MaxImageDimension) {
    $scale=[Windows.Graphics.Imaging.BitmapTransform,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::new()
    $scale.ScaledWidth=$decoder.PixelWidth * 2
    $scale.ScaledHeight=$decoder.PixelHeight * 2
    $format=[Windows.Graphics.Imaging.BitmapPixelFormat,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::Bgra8
    $alpha=[Windows.Graphics.Imaging.BitmapAlphaMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::Ignore
    $orientation=[Windows.Graphics.Imaging.ExifOrientationMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::IgnoreExifOrientation
    $color=[Windows.Graphics.Imaging.ColorManagementMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::DoNotColorManage
    $scaled=ReadAsync ($decoder.GetSoftwareBitmapAsync($format,$alpha,$scale,$orientation,$color)) $bitmapType
    try {
      $result=ReadAsync ($engine.RecognizeAsync($scaled)) $resultType
    } finally { $scaled.Dispose() }
  }
  ConvertTo-Json -Compress -InputObject @($result.Lines | ForEach-Object { $_.Text })
} finally { $stream.Dispose() }
`;

type Frame = { file: string; sha256: string };
async function readFrame(directory: string, frame: Frame) {
  if (path.dirname(path.resolve(frame.file)) !== path.resolve(directory) ||
      path.extname(frame.file).toLowerCase() !== ".png")
    throw Error("VICTORY_FRAME_PATH_INVALID");
  const checkFrame = async () => {
    const stat = await fs.lstat(frame.file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 6 * 1024 * 1024 ||
        createHash("sha256").update(await fs.readFile(frame.file)).digest("hex") !== frame.sha256)
      throw Error("VICTORY_FRAME_CHANGED");
  };
  await checkFrame();
  const { stdout } = await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", readText], {
    windowsHide: true, timeout: 12000, maxBuffer: 64 * 1024,
    env: { ...process.env, SC2_OCR_FRAME: frame.file },
  });
  await checkFrame();
  const lines: unknown = JSON.parse(stdout.trim());
  if (!Array.isArray(lines) || lines.some((line) => typeof line !== "string"))
    throw Error("VICTORY_FRAME_TEXT_INVALID");
  return { ...frame, lines: lines as string[] };
}

export function matchesResultDialog(title: string, before: string[], after: string[]): boolean {
  const normalize = (text: string) => text.trim().replace(/[!.]+$/, "").trim().toLowerCase();
  const expected = normalize(title);
  const beforeLines = before.map(normalize).filter(Boolean);
  const afterLines = new Set(after.map(normalize));
  if (!beforeLines.length || beforeLines.includes(expected) || !afterLines.has(expected)) return false;
  const scoreMenu = afterLines.has("score screen") && afterLines.has("return to game");
  const defeatMenu = expected === "defeat" && afterLines.has("load") && afterLines.has("rewind");
  return scoreMenu || defeatMenu;
}

/** Match the English native result dialog in two hash-bound game captures. */
export async function inspectVictoryFrames(directory: string, title: string, before: Frame, after: Frame) {
  if (process.platform !== "win32") return;
  const start = await readFrame(directory, before), finish = await readFrame(directory, after);
  const confirmed = matchesResultDialog(title, start.lines, finish.lines);
  return { method: "Windows OCR en-US", expected: title, confirmed, before: start, after: finish };
}

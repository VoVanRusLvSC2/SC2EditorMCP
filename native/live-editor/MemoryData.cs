// Explicit opt-in IPC to our separate live Data adapter, on the selected GUI thread.
// No private Toolkit binary, process-memory patch, map file replacement or physical input.
using System;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
internal static class MemoryData {
  static readonly int StateOffset = Marshal.OffsetOf(typeof(Request), "state").ToInt32();

  // C++ publishes the completed reply with InterlockedExchange. Never decode
  // the result while the window thread is still writing it. Keep the original
  // 20 ms slow poll and pending thresholds for unfinished operations.
  internal static int PollState(MemoryMappedViewAccessor view, bool first) {
    if (first) {
      var clock = Stopwatch.StartNew();
      int delay = 1;
      while (true) {
        int state = view.ReadInt32(StateOffset);
        if (state == 2 || clock.ElapsedMilliseconds >= 20) return state;
        int remaining = 20 - (int)clock.ElapsedMilliseconds;
        if (remaining > 0) Thread.Sleep(Math.Min(delay, remaining));
        delay = Math.Min(8, delay * 2);
      }
    }
    Thread.Sleep(20);
    return view.ReadInt32(StateOffset);
  }

  internal static bool TextEntryValueField(string field) {
    return field=="text_create"||field=="text_value_set";
  }
  internal static bool TriggerTextWriteField(string field) {
    return field=="trigger_hint_set"||field=="trigger_grammar_mode"||field=="trigger_grammar_text"||
        field=="trigger_script_set"||field=="trigger_script_mode"||field=="trigger_localized_text_set";
  }
  internal static bool TerrainBatchOperation(uint operation) {
    return operation==96||operation==100||operation==102||operation==104||operation==106||operation==107;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  sealed class Request {
    public uint magic = 0x5343324c, version = 1, operation;
    public int state;
    public uint error, pid;
    public ulong window;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 1024)]
    public string title = "";
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
    public string unit = "";
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
    public string field = "";
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
    public string expected = "";
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
    public string value = "";
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
    public string token = "";
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32768)]
    public string result = "";
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern ushort GlobalAddAtom(string name);
  [DllImport("kernel32.dll")]
  static extern ushort GlobalDeleteAtom(ushort atom);
  [DllImport("user32.dll")]
  static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern uint RegisterWindowMessage(string name);
  [DllImport("user32.dll", SetLastError = true)]
  static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll", SetLastError = true)]
  static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr wp, IntPtr lp,
                                          uint flags, uint timeout, out IntPtr result);
  static byte[] Encode(Request r) {
    int size = Marshal.SizeOf(typeof(Request));
    var p = Marshal.AllocHGlobal(size);
    try {
      Marshal.StructureToPtr(r, p, false);
      var b = new byte[size];
      Marshal.Copy(p, b, 0, size);
      return b;
    } finally {
      Marshal.FreeHGlobal(p);
    }
  }
  static Request Decode(byte[] bytes) {
    var p = Marshal.AllocHGlobal(bytes.Length);
    try {
      Marshal.Copy(bytes, 0, p, bytes.Length);
      return (Request)Marshal.PtrToStructure(p, typeof(Request));
    } finally {
      Marshal.FreeHGlobal(p);
    }
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr GetProp(IntPtr hwnd, string name);
  static IntPtr TriggerDialogEndpoint(IntPtr root, string property, uint thread, uint process) {
    uint owner;
    var window = GetProp(root, property);
    return window != IntPtr.Zero && window != root &&
        GetWindowThreadProcessId(window, out owner) == thread && owner == process ? window : IntPtr.Zero;
  }
  internal static string Verify(string home, string file, string expected) {
    // Re-hash on every command. Stream through the Windows crypto provider without a full DLL
    // allocation on the large object heap, even after a successful prior check.
    using (var source = new FileStream(Path.Combine(home, file), FileMode.Open,
        FileAccess.Read, FileShare.Read, 65536, FileOptions.SequentialScan))
    using (var sha = new SHA256CryptoServiceProvider()) {
      string got =
          BitConverter.ToString(sha.ComputeHash(source))
              .Replace("-", "")
              .ToLowerInvariant();
      if (got != expected)
        throw new Exception("LIVE_MEMORY_BINARY_MISMATCH");
      return Path.Combine(home, file);
    }
  }
  static string RuntimeDirectory() {
    var directory = new DirectoryInfo(Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory));
    if (directory.Parent != null && directory.Parent.Name == "live-bridge" && directory.Parent.Parent != null)
      return directory.Parent.Parent.FullName;
    return directory.FullName;
  }
  static Dictionary<string, object> ReadConfiguration(string directory) {
    return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
        File.ReadAllText(Path.Combine(directory, "sc2-mcp-live-memory.json")));
  }
  public static bool SupportsFeature(string feature) {
    string directory = RuntimeDirectory();
    if (!File.Exists(Path.Combine(directory, "sc2-mcp-live-memory.json"))) return false;
    object supported;
    return ReadConfiguration(directory).TryGetValue(feature, out supported) && supported is bool && (bool)supported;
  }
  public static object Call(IntPtr hwnd, uint operation, string unit = "", string field = "",
                            string expected = "", string value = "", string token = "",
                            bool currentEditor = false, string payload = "") {
    uint pid;
    uint thread = GetWindowThreadProcessId(hwnd, out pid);
    var title = new StringBuilder(1024);
    GetWindowText(hwnd, title, 1024);
    bool regionalTerrain=operation==95||operation==96||(operation>=100&&operation<=104)||operation==106||operation==107;
    bool guiOpen = operation == 108 && currentEditor && title.ToString() == "Terrain - StarCraft II Editor";
    bool historyMenu = operation == 109 && currentEditor;
    bool lighting = operation == 110 && currentEditor;
    bool regionCreate = operation == 111 && currentEditor;
    bool dataShortcuts = operation == 112 && currentEditor;
    bool triggerPatchHistory = operation == 113 && currentEditor;
    bool triggerTextWrite = operation == 69 && currentEditor &&
        TriggerTextWriteField(field) &&
        title.ToString().StartsWith("Triggers - [", StringComparison.Ordinal);
    bool textEntryValue = operation == 69 && currentEditor && TextEntryValueField(field) &&
        title.ToString().StartsWith("Text - [", StringComparison.Ordinal);
    bool terrainBatch = currentEditor && TerrainBatchOperation(operation) && unit == "@batch" &&
        field.Length == 0 && expected.Length == 0 && title.ToString().StartsWith("Terrain - [", StringComparison.Ordinal);
    if ((guiOpen ? payload.Length == 0 || payload.Length > 4096 :
        triggerTextWrite || textEntryValue ? payload.Length > (field == "trigger_script_set" ? 8192 : 499) :
        terrainBatch ? payload.Length == 0 || payload.Length >= 2048 || payload.IndexOf('\0') >= 0 : payload.Length != 0) ||
        (!guiOpen && !historyMenu && !lighting && !regionCreate && !dataShortcuts && !triggerPatchHistory && !regionalTerrain && operation > 6 && (operation<91||operation>93) && (operation<24||operation>26) && operation!=63 && operation!=64 && operation!=65 && operation!=66 && operation!=67 && operation!=68 && operation!=69 && (operation < 60 || operation > 62) && (operation < 50 || operation > 59) && (operation < 30 || operation > 39) && (operation < 40 || operation > 45)) || title.Length >= 1023 || unit.Length >= 128 || field.Length >= 128 ||
        expected.Length >= 128 || value.Length >= 128 || token.Length >= 64)
      throw new Exception("LIVE_MEMORY_REQUEST_INVALID");
    var request =
        new Request { pid = pid,
                      window = (ulong)hwnd.ToInt64(),
                      operation = operation,
                      title = title.ToString(),
                      unit = unit,
                      field = field,
                      expected = expected,
                      value = value,
                      result = payload,
                      token = operation == 3 && token.Length == 0 ? Guid.NewGuid().ToString("N")
                                                                  : token };
    string baseDir = RuntimeDirectory();
    var config = ReadConfiguration(baseDir);
    string home = Path.GetFullPath(Path.Combine(baseDir, (string)config["home"]));
    if (!home.StartsWith(Path.Combine(baseDir, "live-memory") + Path.DirectorySeparatorChar,
                         StringComparison.OrdinalIgnoreCase))
      throw new Exception("LIVE_MEMORY_RUNTIME_PATH_INVALID");
    string message = (string)config["message"];
    var files = (Dictionary<string, object>)config["files"];
    Verify(home, "sc2-mcp-live-data.dll", (string)files["sc2-mcp-live-data.dll"]);
    string loader =
        Verify(home, "sc2-mcp-live-loader.exe", (string)files["sc2-mcp-live-loader.exe"]);
    if (GetProp(hwnd, message) != new IntPtr(1)) {
      string profile = "";
      if (regionalTerrain || currentEditor)
        profile = request.title.StartsWith("Terrain - ", StringComparison.Ordinal) ? " terrain-98745" : " controls-98745";
      string args = pid + " " + Process.GetProcessById((int)pid).StartTime.ToUniversalTime().Ticks +
                    " " + hwnd.ToInt64() + profile;
      using (var process = Process.Start(new ProcessStartInfo(loader, args) {
        UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
        RedirectStandardOutput = true
      })) {
        if (!process.WaitForExit(35000))
          throw new Exception("LIVE_MEMORY_LOADER_UNCERTAIN");
        if (process.ExitCode != 0)
          throw new Exception("LIVE_MEMORY_LOADER_FAILED: " + process.ExitCode + " " +
                              process.StandardOutput.ReadToEnd());
      }
      if (GetProp(hwnd, message) != new IntPtr(1))
        throw new Exception("LIVE_MEMORY_DISPATCH_UNCONFIRMED");
    }
    ushort atom = 0;
    string name = "Local\\SC2LiveData-" + Guid.NewGuid().ToString("N");
    try {
      var bytes = Encode(request);
      using (var mapping = MemoryMappedFile.CreateNew(name, bytes.Length)) using (
          var view = mapping.CreateViewAccessor()) {
        view.WriteArray(0, bytes, 0, bytes.Length);
        atom = GlobalAddAtom(name);
        if (atom == 0)
          throw new Exception("LIVE_MEMORY_SUBMIT_FAILED");
        bool ownedTriggerDialog = currentEditor && token.Length != 0 &&
            request.title.StartsWith("Triggers - [", StringComparison.Ordinal) &&
            (operation == 52 || operation == 54 || operation == 58 || operation == 59);
        string dialogProperty = ownedTriggerDialog ? message + ".TriggerDialog." + token : "";
        var dialogEndpoint = ownedTriggerDialog ? TriggerDialogEndpoint(hwnd, dialogProperty, thread, pid) : IntPtr.Zero;
        uint dispatch = RegisterWindowMessage(message);
        if (operation == 0 || operation == 108 || ownedTriggerDialog) {
          IntPtr response;
          SendMessageTimeout(dialogEndpoint == IntPtr.Zero ? hwnd : dialogEndpoint, dispatch,
                             new IntPtr(atom), IntPtr.Zero, 2, 3000, out response);
        } else if (!PostMessage(hwnd, dispatch, new IntPtr(atom), IntPtr.Zero))
          throw new Exception("LIVE_MEMORY_SUBMIT_FAILED");
        // Cold catalogs can rebuild the dependency list when opening a local
        // XML view or switching and restoring filters. Keep those view-only
        // requests alive while the editor finishes processing them.
        bool triggerKeyView = currentEditor && operation == 50 && field == "trigger_localized_text_key" &&
            request.title.StartsWith("Triggers - [", StringComparison.Ordinal);
        int polls = operation == 1 || operation == 2 || operation == 42 || triggerKeyView ||
                    (operation >= 91 && operation <= 93) ? 1200 : 400;
        for (int i = 0; i < polls; i++) {
          request.state = PollState(view, i == 0);
          if (ownedTriggerDialog && dialogEndpoint == IntPtr.Zero && request.state == 0) {
            dialogEndpoint = TriggerDialogEndpoint(hwnd, dialogProperty, thread, pid);
            if (dialogEndpoint != IntPtr.Zero) {
              // The chooser became ready after the first delivery. Both routes use the
              // same request and native Dispatch can claim its state only once.
              IntPtr response;
              SendMessageTimeout(dialogEndpoint, dispatch, new IntPtr(atom), IntPtr.Zero, 2, 3000, out response);
            }
          }
          if ((operation == 32 || operation == 35 || operation == 41 || operation == 51) && request.state == 1 && i >= 9)
            return new { status = "pending", token = request.token, retryMutation = false };
          if (operation == 24 && request.state == 1 && i >= 9)
            return new { status = "save_pending", saveRequested = true, retryMutation = false };
          if(operation==39&&request.state==1&&i>=9)
            return new{status="delete_pending",deleteRequested=true,retryMutation=false};
          if (operation == 3 && request.state == 1 && i >= 9)
            return new { status = "pending", token = request.token, nativeState = request.state,
                         commitRequested = false };
          if (request.state == 2) {
            Thread.MemoryBarrier();
            view.ReadArray(0, bytes, 0, bytes.Length);
            request = Decode(bytes);
            if (request.state != 2) throw new Exception("LIVE_MEMORY_RESPONSE_UNSTABLE");
            if (request.error != 0)
              throw new Exception(request.result.Length > 0
                                      ? request.result
                                      : "LIVE_MEMORY_NATIVE_ERROR: " + request.error);
            return new JavaScriptSerializer().DeserializeObject(request.result);
          }
        }
        return new { status = "unknown",
                     nativeState = request.state,
                     retryMutation = false,
                     error = "LIVE_MEMORY_NATIVE_TIMEOUT",
                     hookCalls = GetProp(hwnd, "SC2LiveData.Debug.Calls").ToInt64(),
                     nativeError = GetProp(hwnd, "SC2LiveData.Debug.Error").ToInt64(),
                     requestBytes = bytes.Length,
                     threadId = thread };
      }
    } finally {
      if (atom != 0)
        GlobalDeleteAtom(atom);
    }
  }
  public static object Inspect(IntPtr window) { return Call(window, 0); }
}

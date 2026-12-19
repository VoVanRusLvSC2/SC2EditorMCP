// Inventory/file-drop does not load a DLL. Explicit memory-* commands use our
// separate opt-in visible Data adapter, never the hidden native test worker.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

internal static partial class LiveEditor {
  private delegate bool EnumWindow(IntPtr hwnd, IntPtr arg);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, IntPtr arg);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
  [DllImport("user32.dll", SetLastError=true)] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
  [DllImport("kernel32.dll")] private static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
  [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr handle);
  [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr handle);
  [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr handle);

  private sealed class Window {
    public string windowId; public int processId; public string processStart;
    public string title; public bool enabled; public bool acceptsFiles;
  }
  private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  // Window inventory needs only the image path and creation time, not the process module list.
  // Read both through the same query-only handle so a reused PID cannot mix identities.
  [DllImport("kernel32.dll", EntryPoint="OpenProcess")]
  private static extern Microsoft.Win32.SafeHandles.SafeProcessHandle OpenIdentityHandle(
      uint access, bool inherit, uint processId);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
  private static extern bool QueryFullProcessImageName(
      Microsoft.Win32.SafeHandles.SafeProcessHandle process, uint flags, StringBuilder image, ref uint capacity);
  [DllImport("kernel32.dll")]
  private static extern bool GetProcessTimes(Microsoft.Win32.SafeHandles.SafeProcessHandle process,
      out long created, out long exited, out long kernel, out long user);
  private static Window Read(IntPtr hwnd) {
    if (!IsWindowVisible(hwnd)) return null;
    uint pid; GetWindowThreadProcessId(hwnd, out pid);
    StringBuilder title = new StringBuilder(8192); GetWindowText(hwnd, title, title.Capacity);
    if (!title.ToString().Contains("StarCraft II Editor")) {
      // Native parameter/function dialogs omit the product name. Include
      // owned modal windows in read-only inventory instead of hiding the
      // reason a document frame is disabled. Other process names still refuse.
      StringBuilder kind = new StringBuilder(64); GetClassName(hwnd, kind, kind.Capacity);
      if(kind.ToString()!="#32770" || GetWindow(hwnd,4)==IntPtr.Zero) return null;
    }
    const uint QueryLimitedInformation = 0x1000;
    using (var process = OpenIdentityHandle(QueryLimitedInformation, false, pid)) {
      if (process.IsInvalid) return null;
      var image = new StringBuilder(32768);
      uint capacity = (uint)image.Capacity;
      long created, exited, kernel, user;
      if (!QueryFullProcessImageName(process, 0, image, ref capacity) ||
          !GetProcessTimes(process, out created, out exited, out kernel, out user))
        return null;
      string name = Path.GetFileName(image.ToString());
      if (!String.Equals(name, "SC2Editor_x64.exe", StringComparison.OrdinalIgnoreCase) &&
          !String.Equals(name, "SC2Editor.exe", StringComparison.OrdinalIgnoreCase)) return null;
      uint owner; GetWindowThreadProcessId(hwnd, out owner);
      if (owner != pid) return null;
      return new Window { windowId=hwnd.ToInt64().ToString(), processId=(int)pid,
        processStart=DateTime.FromFileTimeUtc(created).Ticks.ToString(), title=title.ToString(),
        enabled=IsWindowEnabled(hwnd), acceptsFiles=(GetWindowLongPtr(hwnd,-20).ToInt64() & 16)!=0 };
    }
  }
  private static bool TriggerTextWriteRequest(string[] args) {
    return args.Length==12&&args[0]=="memory-command"&&args[5]=="69"&&
        MemoryData.TriggerTextWriteField(args[7]);
  }
  private static bool TextEntryValueRequest(string[] args) {
    return args.Length==12&&args[0]=="memory-command"&&args[5]=="69"&&MemoryData.TextEntryValueField(args[7]);
  }
  private static bool TerrainBatchRequest(string[] args) {
    uint operation;
    return args.Length==12&&args[0]=="memory-command"&&UInt32.TryParse(args[5],out operation)&&
        MemoryData.TerrainBatchOperation(operation)&&args[6]=="@batch"&&args[7]==""&&args[8]=="";
  }
  private static string CurrentCaptionKey(string title) {
    var caption = title.Replace("*]", "]");
    if (caption.StartsWith("Cutscenes - [",StringComparison.Ordinal)) {
      var scene = caption.IndexOf(" > ", StringComparison.Ordinal);
      if (scene > 0 && caption[scene-1] == '*') caption = caption.Remove(scene-1, 1);
    }
    return caption;
  }
  private static object Run(string[] args) {
    if(args.Length==2&&args[0]=="window")return Read(new IntPtr(Int64.Parse(args[1])));
    if(args.Length==6&&args[0]=="archive-owner") {
      IntPtr hwnd=new IntPtr(Int64.Parse(args[1]));Window w=Read(hwnd);
      if(w==null||w.processId.ToString()!=args[2]||w.processStart!=args[3]||w.title!=args[4])
        throw new Exception("LIVE_MAP_IDENTITY_WINDOW_CHANGED");
      return ReadArchiveIdentity(hwnd,w,args[5]);
    }
    if((args.Length==5&&args[0]=="memory-inspect")||(args.Length==11&&args[0]=="memory-command")||TriggerTextWriteRequest(args)||TextEntryValueRequest(args)||TerrainBatchRequest(args)){
      uint operation=args.Length==5?0:UInt32.Parse(args[5]);
      IntPtr hwnd=new IntPtr(Int64.Parse(args[1]));Window w=Read(hwnd);
      if(operation==109) {
        if(w==null||!w.enabled||w.processId.ToString()!=args[2]||w.processStart!=args[3]||w.title!=args[4]||
           !Array.Exists(new[]{"Triggers","Data","UI","Text","Import"},module=>w.title.StartsWith(module+" - [",StringComparison.Ordinal))||
           args[7]!="state"||args[6].Length!=0||args[8].Length!=0||args[9].Length!=0||args[10].Length!=0)
          throw new Exception("LIVE_MODULE_STATE_CONTEXT_CHANGED");
        if(!PortableRefreshEditor(w)||!MemoryData.SupportsFeature("guiHistoryMenu")) return new {activated=false};
        var state=PortableInspect(hwnd,w);
        if(HistoryBlocked(hwnd,w,state)) throw new Exception("LIVE_MODULE_STATE_INPUT_PRESENT");
        return MemoryData.Call(hwnd,109,field:"state",currentEditor:true);
      }
      if(operation>=97&&operation<=99) {
        bool sameTitle=w!=null&& (operation==97 ? CurrentCaptionKey(w.title)==CurrentCaptionKey(args[4]) : w.title==args[4]);
        if(!sameTitle||w.processId.ToString()!=args[2]||w.processStart!=args[3]||!HistoryFrame(w.title))
          throw new Exception("LIVE_HISTORY_WINDOW_CHANGED");
        if(!PortableRefreshEditor(w)) throw new Exception("LIVE_HISTORY_BUILD_UNSUPPORTED");
        return PortableHistoryCommand(hwnd,w,operation,args[8]);
      }
      if(operation==112) {
        if(w==null||w.processId.ToString()!=args[2]||w.processStart!=args[3]||
           w.title.Replace("*]","]")!=args[4].Replace("*]","]")||!w.title.StartsWith("Data - [")||
           !PortableRefreshEditor(w)) throw new Exception("LIVE_DATA_SHORTCUT_CONTEXT_CHANGED");
        return MemoryData.Call(hwnd,operation,args[6],args[7],args[8],args[9],args[10],currentEditor:true);
      }
      if(operation==113) {
        if(w==null||w.processId.ToString()!=args[2]||w.processStart!=args[3]||
           w.title.Replace("*]","]")!=args[4].Replace("*]","]")||!w.title.StartsWith("Triggers - [")||
           !PortableRefreshEditor(w)) throw new Exception("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
        return MemoryData.Call(hwnd,operation,args[6],args[7],args[8],args[9],args[10],currentEditor:true);
      }
      bool regionalTerrain=operation==95||operation==96||operation==100||operation==101||operation==102||
                           operation==104||operation==106||operation==107;
      bool lighting=operation==110;
      bool regionCreate=operation==111;
      bool terrain=regionalTerrain||lighting||regionCreate||operation==105||(operation>=24&&operation<=26)||operation==63||(operation>=30&&operation<=39)||(operation>=43&&operation<=45);
      bool modalPlacement=operation==25||operation==30||operation==36||operation==38||(operation>=52&&operation<=54)||(operation>=56&&operation<=59);
      bool textWrite=operation==69&&(args[7]=="font_style_set"||args[7]=="font_style_create"||args[7]=="text_create_continue"||args[7]=="text_remove"||TextEntryValueRequest(args))&&w!=null&&w.title.StartsWith("Text - [");
      bool cutsceneContext=operation==50&&(args[7]=="cutscene_animation_layer_add"||args[7]=="cutscene_property_layer_add"||args[7]=="cutscene_actor_flag"||args[7]=="cutscene_curve_open")&&w!=null&&w.title.StartsWith("Cutscenes - [");
      bool cutscenePreview=cutsceneContext||(operation==50&&(args[7]=="cutscene_preview_read"||args[7]=="cutscene_preview_command"||args[7]=="cutscene_node_rename"||args[7]=="cutscene_node_add"||args[7]=="cutscene_node_remove"||args[7]=="cutscene_node_rotate"||args[7]=="cutscene_node_height_offset"||args[7]=="cutscene_node_move"||args[7]=="cutscene_model_filter"||args[7]=="cutscene_model_candidates"||args[7]=="cutscene_model_add"||args[7]=="cutscene_sound_filter"||args[7]=="cutscene_sound_candidates"||args[7]=="cutscene_sound_add"||args[7]=="cutscene_scene_activate"||args[7]=="cutscene_scene_create")&&w!=null&&w.title.StartsWith("Cutscenes - ["));
      bool cutsceneTransfer=w!=null&&w.title.StartsWith("Cutscenes - [")&&
          ((operation==51&&args[7]=="cutscene.export")||(operation>=52&&operation<=54)||operation==64);
      bool inspection=textWrite||cutscenePreview||cutsceneTransfer||(((operation>=50&&operation<=59)||(operation>=60&&operation<=62)||operation==64||operation==65)&&w!=null&&(w.title.StartsWith("Triggers - [")||w.title.StartsWith("UI - [")||w.title.StartsWith("Import - [")||w.title.StartsWith("Text - [")||w.title.StartsWith("Terrain - [")||w.title.StartsWith("Data - [")))||((operation==66||operation==67||operation==68||operation==69)&&w!=null&&w.title.StartsWith("Triggers - ["));
      if(w==null||w.processId.ToString()!=args[2]||w.processStart!=args[3]||CurrentCaptionKey(w.title)!=CurrentCaptionKey(args[4])||(!w.enabled&&(operation<4||operation>6)&&!modalPlacement)||(!inspection&&!w.title.StartsWith(terrain?"Terrain - [":"Data - [")))throw new Exception(terrain?"LIVE_EXACT_TERRAIN_WINDOW_REQUIRED":"LIVE_MEMORY_EXACT_DATA_WINDOW_REQUIRED");
      if(operation>=24&&operation<=26&&PortableRefreshEditor(w))
        return PortableDocumentCommand(hwnd,w,operation,args[8],args[10]);
      if(operation==63&&PortableRefreshEditor(w)) {
        for(int i=6;i<args.Length;i++)
          if(args[i].Length!=0) throw new Exception("LIVE_TERRAIN_INSPECT_OPERATION_UNSUPPORTED");
        return PortableTerrainInspect(hwnd,w);
      }
      if(operation==105) {
        if(!PortableRefreshEditor(w)) throw new Exception("LIVE_TERRAIN_BUILD_UNSUPPORTED");
        for(int i=7;i<args.Length;i++)
          if(args[i].Length!=0) throw new Exception("LIVE_TERRAIN_LAYER_OPERATION_UNSUPPORTED");
        return PortableTerrainSelectLayer(hwnd,w,args[6]);
      }
      if(regionalTerrain&&!PortableRefreshEditor(w))
        throw new Exception("LIVE_TERRAIN_BUILD_UNSUPPORTED");
      if(lighting&&!PortableRefreshEditor(w)) throw new Exception("LIVE_LIGHTING_BUILD_UNSUPPORTED");
      if(regionCreate&&!PortableRefreshEditor(w)) throw new Exception("LIVE_REGION_BUILD_UNSUPPORTED");
      bool currentPlacement=(operation>=30&&operation<=39&&operation!=33&&operation!=34)||(operation>=43&&operation<=45);
      bool currentTrigger=operation==50||(w.title.StartsWith("Triggers - [")&&
          ((operation>=51&&operation<=55)||operation==58||operation==59||operation==64||(operation>=66&&operation<=68)||
           (operation==69&&(args[7]=="preflight"||args[7]=="read"||args[7]=="create"||args[7]=="type"||
                            args[7]=="prepare_create"||args[7]=="inspect_create"||
                            args[7]=="subtype"||args[7]=="base_type"||args[7]=="script_value"||
                            args[7]=="constant"||args[7]=="option"||args[7]=="array"||
                            args[7]=="dimensions"||args[7]=="size"||args[7]=="default_enabled"||
                            args[7]=="trigger_state_set"||TriggerTextWriteRequest(args)))));
      bool currentData=w.title.StartsWith("Data - [")&&(operation<=2||(operation>=40&&operation<=42)||operation==64||(operation>=91&&operation<=93));
      bool currentUi=w.title.StartsWith("UI - [")&&((operation>=51&&operation<=56)||(operation>=60&&operation<=62)||operation==64||operation==65);
      bool currentFiles=(w.title.StartsWith("Text - [")||w.title.StartsWith("Import - ["))&&
          ((operation>=51&&operation<=54)||(operation>=57&&operation<=59)||operation==64);
      bool currentSettings=w.title.StartsWith("Terrain - [")&&
          ((operation==51&&(args[7]=="settings.options"||args[7]=="settings.player"||args[7]=="settings.variants"||args[7]=="settings.region"||args[7]=="settings.region_shapes"||args[7]=="settings.region_name"||args[7]=="settings.camera"))||(operation>=52&&operation<=54)||operation==58||operation==59);
      bool currentDataAdd=w.title.StartsWith("Data - [")&&
          ((operation==51&&(args[7]=="data.unit_add"||args[7]=="data.effect_add"||
                            args[7]=="data.ability_add"||args[7]=="data.actor_add"))||
          (operation>=52&&operation<=54)||operation==58||operation==59);
      bool currentEditor=regionalTerrain||lighting||regionCreate||((currentPlacement||currentTrigger||currentData||currentUi||currentFiles||currentSettings||currentDataAdd||textWrite||cutsceneTransfer)&&PortableRefreshEditor(w));
      if(operation==50&&(args[7]=="ui_layout_remove"||args[7]=="ui_layout_remove_check"||args[7]=="ui_layout_remove_status")&&
         (!currentEditor||!w.title.StartsWith("UI - [")))
        throw new Exception("LIVE_UI_REMOVE_BUILD_UNSUPPORTED");
      if(textWrite&&!currentEditor)throw new Exception("LIVE_TEXT_WRITE_BUILD_UNSUPPORTED");
      if(cutsceneContext&&!currentEditor)throw new Exception("LIVE_CUTSCENE_WRITE_BUILD_UNSUPPORTED");
      if(cutsceneTransfer&&!currentEditor)throw new Exception("LIVE_CUTSCENE_EXPORT_BUILD_UNSUPPORTED");
      if(cutscenePreview&&(args[7]=="cutscene_node_rename"||args[7]=="cutscene_node_add"||args[7]=="cutscene_node_remove"||args[7]=="cutscene_node_rotate"||args[7]=="cutscene_node_height_offset"||args[7]=="cutscene_node_move"||args[7]=="cutscene_model_filter"||args[7]=="cutscene_model_candidates"||args[7]=="cutscene_model_add"||args[7]=="cutscene_sound_filter"||args[7]=="cutscene_sound_candidates"||args[7]=="cutscene_sound_add"||args[7]=="cutscene_scene_activate"||args[7]=="cutscene_scene_create")&&!currentEditor)throw new Exception("LIVE_CUTSCENE_WRITE_BUILD_UNSUPPORTED");
      if(operation==69&&MemoryData.TriggerTextWriteField(args[7])&&(!TriggerTextWriteRequest(args)||!currentEditor))
        throw new Exception(args[7]=="trigger_hint_set"?"LIVE_TRIGGER_HINT_BUILD_UNSUPPORTED":
            args[7].StartsWith("trigger_grammar_")?"LIVE_TRIGGER_GRAMMAR_BUILD_UNSUPPORTED":
            args[7]=="trigger_localized_text_set"?"LIVE_TRIGGER_TEXT_BUILD_UNSUPPORTED":"LIVE_TRIGGER_SCRIPT_BUILD_UNSUPPORTED");
      return args.Length==5?MemoryData.Inspect(hwnd):MemoryData.Call(hwnd,operation,args[6],args[7],args[8],args[9],args[10],currentEditor,args.Length==12?args[11]:"");
    }
    if (args.Length == 1 && args[0] == "list") {
      List<Window> result = new List<Window>();
      EnumWindows(delegate(IntPtr hwnd, IntPtr unused) { try { Window w=Read(hwnd); if(w!=null) result.Add(w); } catch { } return true; },IntPtr.Zero);
      return result;
    }
    if (args.Length != 6 || args[0] != "open") throw new Exception("LIVE_ARGUMENTS_INVALID");
    IntPtr target = new IntPtr(Int64.Parse(args[1])); Window current = Read(target);
    if (current == null || current.processId.ToString()!=args[2] || current.processStart!=args[3] || current.title!=args[4])
      throw new Exception("LIVE_WINDOW_CHANGED");
    bool guiOpen=current.title=="Terrain - StarCraft II Editor"&&PortableRefreshEditor(current)&&MemoryData.SupportsFeature("guiArchiveOpen");
    if(guiOpen&&!current.enabled) return new {status="open_waiting",openSubmitted=false,reason="native_editor_busy"};
    if (!current.enabled || current.title.Contains("*]")) throw new Exception("LIVE_SAVE_OR_DIALOG_REQUIRED");
    if (!current.acceptsFiles) throw new Exception("LIVE_FILE_DROP_UNSUPPORTED");
    string archive=Path.GetFullPath(args[5]);
    if (!File.Exists(archive) || (!archive.EndsWith(".SC2Map",StringComparison.OrdinalIgnoreCase) && !archive.EndsWith(".SC2Mod",StringComparison.OrdinalIgnoreCase)))
      throw new Exception("LIVE_ARCHIVE_REQUIRED");
    if(guiOpen)
      return MemoryData.Call(target,108,currentEditor:true,payload:archive);
    byte[] names=Encoding.Unicode.GetBytes(archive+"\0\0");
    IntPtr block=GlobalAlloc(0x42,new UIntPtr((uint)(20+names.Length)));
    if(block==IntPtr.Zero) throw new Exception("LIVE_ALLOCATION_FAILED");
    bool transferred=false;
    try {
      IntPtr pointer=GlobalLock(block); if(pointer==IntPtr.Zero) throw new Exception("LIVE_ALLOCATION_FAILED");
      try { Marshal.WriteInt32(pointer,0,20); Marshal.WriteInt32(pointer,16,1); Marshal.Copy(names,0,IntPtr.Add(pointer,20),names.Length); }
      finally { GlobalUnlock(block); }
      if(!PostMessage(target,0x233,block,IntPtr.Zero)) throw new Exception("LIVE_OPEN_REQUEST_FAILED");
      transferred=true;
      return new { status="open_requested", nativeLoadConfirmed=false, saveDialogsHandled=false };
    } finally { if(!transferred) GlobalFree(block); }
  }
  public static void Main(string[] args) {
    Console.InputEncoding=new UTF8Encoding(false);
    Console.OutputEncoding=new UTF8Encoding(false);
    try { DesktopContext.Initialize(); }
    catch(Exception error) { Console.WriteLine(Json.Serialize(new {error=error.Message}));return; }
    if(args.Length==1&&args[0]=="memory-stdio"){
      string line;
      while((line=Console.ReadLine())!=null){
        try {
          if(line.Length>16384)throw new Exception("LIVE_MEMORY_REQUEST_BOUND");
          var request=Json.Deserialize<string[]>(line);
          if(request==null||!((request.Length==11&&request[0]=="memory-command")||TriggerTextWriteRequest(request)||TextEntryValueRequest(request)||TerrainBatchRequest(request)||(request.Length==1&&request[0]=="list")||(request.Length==2&&request[0]=="window")||(request.Length==6&&(request[0]=="archive-owner"||request[0]=="open"))))throw new Exception("LIVE_MEMORY_REQUEST_INVALID");
          Console.WriteLine(Json.Serialize(Run(request)));
        }catch(Exception error){Console.WriteLine(Json.Serialize(new {error=error.Message}));}
      }
      return;
    }
    try { Console.WriteLine(Json.Serialize(Run(args))); }
    catch(Exception error) { Console.WriteLine(Json.Serialize(new { error=error.Message })); }
  }
}

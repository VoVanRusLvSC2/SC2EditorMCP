using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

internal static partial class LiveEditor {
  private sealed class HistoryAction {
    public string label;
    public uint id;
    public bool enabled;
  }

  private sealed class HistoryState {
    public HistoryAction undo, redo;
    public string fingerprint;
    public bool blocked, documentDirty;
  }

  private static bool HistoryFrame(string title) {
    return title.IndexOf(" - [",StringComparison.Ordinal)>0 &&
           title.EndsWith("] - StarCraft II Editor",StringComparison.Ordinal);
  }

  private static HistoryAction FindHistoryAction(IntPtr menu, string operation) {
    HistoryAction found = null;
    for (var index=0; index<GetMenuItemCount(menu); ++index) {
      var label=MenuLabel(menu,index);
      if (label!=operation && !label.StartsWith(operation+" ",StringComparison.Ordinal)) continue;
      var id=GetMenuItemID(menu,index);
      if(found!=null||id==0||id>65535) throw new Exception("LIVE_HISTORY_MENU_AMBIGUOUS");
      var flags=GetMenuState(menu,(uint)index,0x400);
      found=new HistoryAction {label=label,id=id,enabled=flags!=UInt32.MaxValue&&(flags&3)==0};
    }
    return found;
  }

  private static bool HistoryBlocked(IntPtr hwnd, Window window, PortableRefreshState document) {
    uint pid;
    var thread=GetWindowThreadProcessId(hwnd,out pid);
    var input=new GuiThreadInfo {size=(uint)Marshal.SizeOf(typeof(GuiThreadInfo))};
    return !window.enabled||!document.nativeStateComplete||document.dialogs.Count>0||document.pendingInput||
           document.pendingXmlBuffers!=0||thread==0||!GetGUIThreadInfo(thread,ref input)||
           input.capture!=IntPtr.Zero||input.menuOwner!=IntPtr.Zero||input.moveSize!=IntPtr.Zero;
  }

  private static HistoryState ReadHistory(IntPtr hwnd, Window window) {
    var document=PortableInspect(hwnd,window);
    var blocked=HistoryBlocked(hwnd,window,document);
    if(!blocked&&MemoryData.SupportsFeature("guiHistoryMenu")&&
       Array.Exists(new[]{"Terrain","Triggers","Data","UI","Text","Import"}, module=>window.title.StartsWith(module+" - [",StringComparison.Ordinal))) {
      var refreshed=MemoryData.Call(hwnd,109,currentEditor:true) as Dictionary<string,object>;
      if(refreshed==null||!refreshed.ContainsKey("menuRefreshed")||!(bool)refreshed["menuRefreshed"])
        throw new Exception("LIVE_HISTORY_MENU_REFRESH_UNCONFIRMED");
      var fresh=Read(hwnd);
      if(fresh==null||fresh.processId!=window.processId||fresh.processStart!=window.processStart||
         fresh.title.Replace("*]","]")!=window.title.Replace("*]","]"))
        throw new Exception("LIVE_HISTORY_WINDOW_CHANGED");
      window=fresh;
      document=PortableInspect(hwnd,fresh);
      blocked=HistoryBlocked(hwnd,fresh,document);
    }
    var menu=PortableMenu(hwnd,"Edit");
    var undo=FindHistoryAction(menu,"Undo");
    var redo=FindHistoryAction(menu,"Redo");
    var fingerprint=Json.Serialize(new {window.title,document.refreshFingerprint,undo,redo,blocked});
    using(var sha=SHA256.Create()) {
      return new HistoryState {undo=undo,redo=redo,blocked=blocked,documentDirty=document.documentDirty,
        fingerprint=Digest(sha.ComputeHash(Encoding.UTF8.GetBytes(fingerprint)))};
    }
  }

  private static object PortableHistoryCommand(IntPtr hwnd, Window window, uint operation, string expected) {
    var before=ReadHistory(hwnd,window);
    if(operation==97) return before;
    if(before.blocked) throw new Exception("LIVE_HISTORY_EDITOR_BUSY");
    if(before.fingerprint!=expected) throw new Exception("LIVE_HISTORY_STALE");
    var action=operation==98?before.undo:before.redo;
    if(action==null||!action.enabled) throw new Exception("LIVE_HISTORY_ACTION_UNAVAILABLE");
    var same=Read(hwnd);
    if(same==null||!same.enabled||same.title!=window.title||same.processId!=window.processId||same.processStart!=window.processStart)
      throw new Exception("LIVE_HISTORY_WINDOW_CHANGED");
    string terrainHistoryToken=null;
    if(window.title.StartsWith("Terrain - [",StringComparison.Ordinal) &&
       action.label==(operation==98?"Undo":"Redo")) {
      var token=Guid.NewGuid().ToString("N");
      var regional=MemoryData.Call(hwnd,103,operation==98?"undo":"redo",token:token) as Dictionary<string,object>;
      if(regional==null||!regional.ContainsKey("handled"))
        throw new Exception("LIVE_HISTORY_TERRAIN_SUBMISSION_UNCERTAIN");
      if((bool)regional["handled"])
        terrainHistoryToken=token;
      var fresh=Read(hwnd);
      if(fresh==null||!fresh.enabled||fresh.title!=window.title||fresh.processId!=window.processId||
         fresh.processStart!=window.processStart||ReadHistory(hwnd,fresh).fingerprint!=before.fingerprint)
        throw new Exception("LIVE_HISTORY_STALE");
    }
    UIntPtr result;
    var responded=SendMessageTimeout(hwnd,0x0111,new IntPtr(action.id),IntPtr.Zero,0x22,3000,out result)!=IntPtr.Zero;
    if(terrainHistoryToken!=null) {
      for(int attempt=0;attempt<5;++attempt) {
        var saved=MemoryData.Call(hwnd,103,"finish",token:terrainHistoryToken) as Dictionary<string,object>;
        if(saved==null||!saved.ContainsKey("settled"))
          throw new Exception("LIVE_HISTORY_TERRAIN_SUBMISSION_UNCERTAIN");
        if((bool)saved["settled"])
          return new {submitted=true,responded,action=action.label};
        Thread.Sleep(100);
      }
      throw new Exception("LIVE_HISTORY_TERRAIN_SUBMISSION_UNCERTAIN");
    }
    return new {submitted=true,responded,action=action.label};
  }
}

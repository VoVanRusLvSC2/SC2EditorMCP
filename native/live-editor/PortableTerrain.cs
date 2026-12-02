using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

internal static partial class LiveEditor {
  [StructLayout(LayoutKind.Sequential)]
  private struct TerrainClientRect {
    public int left, top, right, bottom;
  }

  [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window,out TerrainClientRect rect);
  [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", ExactSpelling=true)]
  private static extern IntPtr SendTerrainTextMessage(IntPtr hwnd,uint message,IntPtr wparam,IntPtr lparam,uint flags,uint ms,out UIntPtr value);

  private static void ReadTextureSetOptions(IntPtr combo, Dictionary<string,object> row) {
    ulong count, selected;
    if (!PortableMessage(combo,0x0146,out count) || count==0 || count>16 ||
        !PortableMessage(combo,0x0147,out selected) || selected>=count) return;
    var labels=new List<string>();
    var buffer=Marshal.AllocHGlobal(256);
    try {
      for (var index=0; index<(int)count; ++index) {
        UIntPtr result;
        if (SendTerrainTextMessage(combo,0x0149,new IntPtr(index),IntPtr.Zero,0x22,250,out result)==IntPtr.Zero) return;
        var length=result.ToUInt64();
        if (length==0 || length>=128 ||
            SendTerrainTextMessage(combo,0x0148,new IntPtr(index),buffer,0x22,250,out result)==IntPtr.Zero ||
            result.ToUInt64()!=length) return;
        labels.Add(Marshal.PtrToStringUni(buffer,(int)length));
      }
    } finally { Marshal.FreeHGlobal(buffer); }
    row.Add("selected",(int)selected);
    row.Add("items",labels);
  }

  private static string CurrentTerrainLayer(IntPtr root) {
    string layer=null;
    bool ambiguous=false;
    EnumChildWindows(root, delegate(IntPtr child, IntPtr unused) {
      if(!IsWindowVisible(child)||PortableClass(child)!="Static") return true;
      var text=PortableText(child);
      if(!text.StartsWith("Layer: ",StringComparison.Ordinal)) return true;
      if(layer!=null) { ambiguous=true; return false; }
      layer=text.Substring(7);
      return true;
    },IntPtr.Zero);
    if(ambiguous) throw new Exception("LIVE_TERRAIN_LAYER_AMBIGUOUS");
    return layer;
  }

  private static object PortableTerrainSelectLayer(IntPtr root, Window window, string layer) {
    if(layer!="Terrain"&&layer!="Pathing"&&layer!="Regions"&&layer!="Cameras") throw new Exception("LIVE_TERRAIN_LAYER_UNSUPPORTED");
    if(CurrentTerrainLayer(root)==layer) return new {layer,changed=false};
    var menu=PortableMenu(root,"Layer");
    var match=-1;
    for(int index=0;index<GetMenuItemCount(menu);++index) {
      if(MenuLabel(menu,index)!=layer) continue;
      if(match>=0||GetSubMenu(menu,index)!=IntPtr.Zero) throw new Exception("LIVE_TERRAIN_LAYER_MENU_CHANGED");
      match=index;
    }
    if(match<0||(GetMenuState(menu,(uint)match,0x400)&3)!=0)
      throw new Exception("LIVE_TERRAIN_LAYER_MENU_CHANGED");
    var commandId=GetMenuItemID(menu,match);
    if(commandId==0||commandId>=ushort.MaxValue) throw new Exception("LIVE_TERRAIN_LAYER_MENU_CHANGED");
    UIntPtr result;
    SendMessageTimeout(root,0x111,new IntPtr(commandId),IntPtr.Zero,0x22,1500,out result);
    for(int attempt=0;attempt<15;attempt++) {
      var current=Read(root);
      if(current==null||!current.enabled||current.title!=window.title||
         current.processId!=window.processId||current.processStart!=window.processStart)
        throw new Exception("LIVE_TERRAIN_LAYER_WINDOW_CHANGED");
      if(CurrentTerrainLayer(root)==layer) return new {layer,changed=true};
      Thread.Sleep(50);
    }
    throw new Exception("LIVE_TERRAIN_LAYER_NOT_CONFIRMED");
  }

  private static object PortableTerrainInspect(IntPtr root, Window window) {
    var controls=new List<Dictionary<string,object>>();
    var viewport=IntPtr.Zero;
    int terrainLayers=0;
    string pointerStatus=null;
    var pointerCount=0;
    string issue=null;
    EnumChildWindows(root, delegate(IntPtr child, IntPtr unused) {
      if (!IsWindowVisible(child)) return true;
      var type=PortableClass(child);
      var id=GetDlgCtrlID(child);
      if (type=="GfxViewClass" && id==19) {
        if (viewport!=IntPtr.Zero) { issue="LIVE_TERRAIN_VIEWPORT_AMBIGUOUS"; return false; }
        viewport=child;
      }
      var isTextureSet=type=="ComboBox" && id==494;
      if (type!="Static" && type!="Button" && type!="Edit" && type!="SysTabControl32" && !isTextureSet) return true;
      var text=PortableText(child);
      if (type=="Static" && (text=="Layer: Terrain" || text=="Layer: Pathing")) ++terrainLayers;
      if (type=="Static" && text.StartsWith("Point: ",StringComparison.Ordinal)) {
        pointerStatus=text;
        ++pointerCount;
      }
      if (controls.Count==512) { issue="LIVE_TERRAIN_PANEL_BOUND"; return false; }
      var row=new Dictionary<string,object> {{ "id",id },{ "type",type },{ "text",text }};
      ulong value;
      if (type=="Button" && PortableMessage(child,0x00F0,out value) && value<=2)
        row.Add("checked",(int)value);
      if (type=="SysTabControl32" && PortableMessage(child,0x130B,out value) && value<16)
        row.Add("selected",(int)value);
      if (isTextureSet) ReadTextureSetOptions(child,row);
      controls.Add(row);
      return true;
    },IntPtr.Zero);
    if (issue!=null) throw new Exception(issue);
    if (terrainLayers!=1) throw new Exception("LIVE_TERRAIN_LAYER_INACTIVE");
    TerrainClientRect rect;
    if (viewport==IntPtr.Zero || !GetClientRect(viewport,out rect) || rect.right<100 || rect.bottom<100)
      throw new Exception("LIVE_TERRAIN_VIEWPORT_UNAVAILABLE");
    var current=Read(root);
    if (current==null || !current.enabled || current.title!=window.title ||
        current.processId!=window.processId || current.processStart!=window.processStart)
      throw new Exception("LIVE_TERRAIN_BRUSH_CONTEXT_CHANGED");
    return new {
      viewport=new {width=rect.right,height=rect.bottom},
      controls,
      pointerStatus=pointerCount==1 ? pointerStatus : null,
      backend="portable_window_messages_98745",
      mapMutation=false,worldPickingQualified=false,mutationAvailable=false,
      coordinateSource="Current pointer status"
    };
  }
}

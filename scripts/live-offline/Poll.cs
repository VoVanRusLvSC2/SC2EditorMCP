using System;
using System.IO.MemoryMappedFiles;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
internal static class OfflineProbe {
  static int Main() {
    using(var map = MemoryMappedFile.CreateNew(null, 64))
    using(var view = map.CreateViewAccessor()) {
      foreach(int state in new[] {0, 1, 2}) {
        view.Write(12, state);
        if (MemoryData.PollState(view, true) != state) return 1;
      }
      var watch = Stopwatch.StartNew();
      for(int i=0; i<1000; ++i) if(MemoryData.PollState(view,true)!=2) return 2;
      Console.WriteLine("1000 ready replies in {0} ms, no Editor", watch.Elapsed.TotalMilliseconds);
    }
    var file = Path.GetTempFileName();
    try {
      var data = new byte[1172480];
      new Random(7).NextBytes(data);
      File.WriteAllBytes(file,data);
      string expected = "";
      var watch = Stopwatch.StartNew();
      for(int i=0;i<32;++i) {
        using(var sha = SHA256.Create())
          expected = BitConverter.ToString(sha.ComputeHash(File.ReadAllBytes(file))).Replace("-","").ToLowerInvariant();
      }
      var before = watch.Elapsed.TotalMilliseconds;
      watch.Restart();
      for(int i=0;i<32;++i) MemoryData.Verify(Path.GetDirectoryName(file),Path.GetFileName(file),expected);
      Console.WriteLine("32 file checks in {0} -> {1} ms",before,watch.Elapsed.TotalMilliseconds);
      data[0] ^= 1;
      File.WriteAllBytes(file,data);
      try {
        MemoryData.Verify(Path.GetDirectoryName(file),Path.GetFileName(file),expected);
        return 3;
      } catch(Exception error) {
        if(error.Message!="LIVE_MEMORY_BINARY_MISMATCH") throw;
      }
    } finally { File.Delete(file); }
    return 0;
  }
}

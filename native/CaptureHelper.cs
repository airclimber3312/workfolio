using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;
[ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
 [PreserveSig] int Initialize(int mode,uint flags,long duration,long periodicity,IntPtr format,IntPtr session);
 [PreserveSig] int GetBufferSize(out uint frames);
 [PreserveSig] int GetStreamLatency(out long latency);
 [PreserveSig] int GetCurrentPadding(out uint frames);
 [PreserveSig] int IsFormatSupported(int mode,IntPtr format,out IntPtr closest);
 [PreserveSig] int GetMixFormat(out IntPtr format);
 [PreserveSig] int GetDevicePeriod(out long normal,out long minimum);
 [PreserveSig] int Start(); [PreserveSig] int Stop(); [PreserveSig] int Reset();
 [PreserveSig] int SetEventHandle(IntPtr handle);
 [PreserveSig] int GetService(ref Guid iid,[MarshalAs(UnmanagedType.IUnknown)] out object service);
}
[ComImport,Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient {
 [PreserveSig] int GetBuffer(out IntPtr data,out uint frames,out uint flags,out ulong position,out ulong qpc);
 [PreserveSig] int ReleaseBuffer(uint frames);
 [PreserveSig] int GetNextPacketSize(out uint frames);
}
[ComImport,Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivateOperation { [PreserveSig] int GetActivateResult(out int hr,[MarshalAs(UnmanagedType.IUnknown)] out object audio); }
[ComVisible(true),Guid("41D949AB-9862-444A-80F6-C261334DA5EB"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IActivateCallback { [PreserveSig] int ActivateCompleted(IActivateOperation operation); }
[ComVisible(true),Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAgileObject {}
[ComVisible(true),ClassInterface(ClassInterfaceType.None)]
public class Activation : IActivateCallback,IAgileObject {
 public ManualResetEvent Done=new ManualResetEvent(false);public object Audio;public int Result;
 public int ActivateCompleted(IActivateOperation operation){try{int result;object audio;Result=operation.GetActivateResult(out result,out audio);if(Result>=0)Result=result;Audio=audio;}catch(Exception e){Result=Marshal.GetHRForException(e);}finally{Done.Set();}return 0;}
}
[ComImport,Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
 [PreserveSig] int EnumAudioEndpoints(int flow,uint mask,out IntPtr devices);
 [PreserveSig] int GetDefaultAudioEndpoint(int flow,int role,out IMMDevice device);
 [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)]string id,out IMMDevice device);
 [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr callback);
 [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr callback);
}
[ComImport,Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
 [PreserveSig] int Activate(ref Guid iid,uint context,IntPtr activation,[MarshalAs(UnmanagedType.IUnknown)]out object service);
 [PreserveSig] int OpenPropertyStore(uint mode,out IntPtr store);
 [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)]out string id);
 [PreserveSig] int GetState(out uint state);
}
[StructLayout(LayoutKind.Explicit,Size=24)]
struct PropVariant { [FieldOffset(0)]public ushort Type;[FieldOffset(8)]public uint Size;[FieldOffset(16)]public IntPtr Data; }
[StructLayout(LayoutKind.Sequential,Pack=2)]
struct WaveFormat {public ushort Tag,Channels;public uint Samples,Bytes;public ushort Align,Bits,Extra;}
class CaptureHelper{
 [DllImport("Mmdevapi.dll",ExactSpelling=true,CharSet=CharSet.Unicode)]
 static extern int ActivateAudioInterfaceAsync(string device,ref Guid iid,ref PropVariant parameters,IActivateCallback callback,out IActivateOperation operation);
 [DllImport("ntdll.dll",CharSet=CharSet.Unicode)]static extern int RtlGetVersion(ref VersionInfo info);
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]struct VersionInfo{public uint Size,Major,Minor,Build,Platform;[MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string ServicePack;}
 static volatile bool stopped=false;static readonly JavaScriptSerializer json=new JavaScriptSerializer();static readonly object outputLock=new object();
 static void Emit(object value){lock(outputLock){Console.WriteLine(json.Serialize(value));Console.Out.Flush();}}
 static void Check(int hr){if(hr<0)Marshal.ThrowExceptionForHR(hr);}
 [MTAThread]static int Main(string[] args){
  Console.OutputEncoding=new System.Text.UTF8Encoding(false);
  try{
   if(args.Length==1&&args[0]=="--list"){foreach(var process in Process.GetProcesses()){using(process){try{if(process.MainWindowHandle!=IntPtr.Zero)Emit(new{type="process",id=process.Id,name=process.ProcessName,title=process.MainWindowTitle});}catch{}}}return 0;}
   if(args.Length==0)throw new Exception("Choose microphone, system, or application PID.");
   string mode=args[0];IAudioClient client;Guid iid=new Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2");Activation callback=null;IActivateOperation operation=null;
   if(mode=="application"){
    if(args.Length!=2)throw new Exception("A process ID is required.");uint pid=uint.Parse(args[1]);using(var target=Process.GetProcessById((int)pid)){if(target.HasExited)throw new Exception("The selected process has exited.");}
    VersionInfo info=new VersionInfo();info.Size=(uint)Marshal.SizeOf(info);RtlGetVersion(ref info);if(info.Build<20348)throw new Exception("Per-process capture requires Windows build 20348 or later. No system-audio fallback is used.");
    IntPtr data=Marshal.AllocHGlobal(12);Marshal.WriteInt32(data,0,1);Marshal.WriteInt32(data,4,(int)pid);Marshal.WriteInt32(data,8,0);PropVariant parameters=new PropVariant{Type=65,Size=12,Data=data};callback=new Activation();
    try{Check(ActivateAudioInterfaceAsync("VAD\\Process_Loopback",ref iid,ref parameters,callback,out operation));if(!callback.Done.WaitOne(15000))throw new Exception("Process-audio activation timed out.");Check(callback.Result);client=(IAudioClient)callback.Audio;}finally{Marshal.FreeHGlobal(data);}
   }else if(mode=="microphone"||mode=="system"){
    var enumerator=(IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));IMMDevice device;Check(enumerator.GetDefaultAudioEndpoint(mode=="microphone"?1:0,1,out device));object service;Check(device.Activate(ref iid,23,IntPtr.Zero,out service));client=(IAudioClient)service;Marshal.ReleaseComObject(device);Marshal.ReleaseComObject(enumerator);
   }else throw new Exception("Unsupported capture source.");
   WaveFormat format=new WaveFormat{Tag=1,Channels=1,Samples=16000,Bytes=32000,Align=2,Bits=16,Extra=0};IntPtr wave=Marshal.AllocHGlobal(Marshal.SizeOf(format));Marshal.StructureToPtr(format,wave,false);
   try{Check(client.Initialize(0,(mode=="microphone"?0U:0x20000U)|0x80000000U|0x08000000U,1000000,0,wave,IntPtr.Zero));}finally{Marshal.FreeHGlobal(wave);}
   Guid captureGuid=new Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317");object captureObject;Check(client.GetService(ref captureGuid,out captureObject));var capture=(IAudioCaptureClient)captureObject;
   var reader=new Thread(()=>{try{while(Console.ReadLine()!=null){stopped=true;break;}}catch{}stopped=true;});reader.IsBackground=true;reader.Start();
   Check(client.Start());Emit(new{type="ready",mode=mode,sampleRate=16000,channels=1});var samples=new List<byte>();var clock=Stopwatch.StartNew();long lastEmit=0;
   try{while(!stopped){uint available;Check(capture.GetNextPacketSize(out available));while(available>0){
    IntPtr buffer;uint frames,flags;ulong position,qpc;Check(capture.GetBuffer(out buffer,out frames,out flags,out position,out qpc));
    try{byte[] raw=new byte[frames*2];if((flags&2)==0)Marshal.Copy(buffer,raw,0,raw.Length);
     samples.AddRange(raw);
    }finally{Check(capture.ReleaseBuffer(frames));}Check(capture.GetNextPacketSize(out available));
   }
   if(clock.ElapsedMilliseconds-lastEmit>=100){lastEmit=clock.ElapsedMilliseconds;Emit(new{type="audio",pcm=Convert.ToBase64String(samples.ToArray()),elapsed=clock.Elapsed.TotalSeconds});samples.Clear();}
   Thread.Sleep(5);
   }}finally{client.Stop();if(samples.Count>0)Emit(new{type="audio",pcm=Convert.ToBase64String(samples.ToArray()),elapsed=clock.Elapsed.TotalSeconds});Marshal.ReleaseComObject(captureObject);Marshal.ReleaseComObject(client);GC.KeepAlive(callback);GC.KeepAlive(operation);}
   Emit(new{type="stopped"});return 0;
  }catch(Exception e){Emit(new{type="error",message=e.Message});return 1;}
 }
}

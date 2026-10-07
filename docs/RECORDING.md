# Recording and live transcription

In **Live**, choose a source and start recording. **Application** captures the chosen process and descendants. **System** explicitly captures all output audio. **Microphone** captures the default microphone. **Chrome** pairs with the extension and creates independent call-tab sessions.

Process capture requires Windows build **20348 or newer**, normally Windows 11 or Server 2022+. Unsupported process capture reports an error and never falls back to system audio. Microphone/system capture also use WASAPI. The helper is compiled from native/CaptureHelper.cs with the .NET Framework compiler.

## Chrome extension

1. Choose Chrome in Live, configure model/device and optional mic, then **Prepare Chrome tab session**.
2. **Show Chrome pairing** and copy configuration.
3. Open chrome://extensions in Chrome, enable Developer mode, and choose **Load unpacked**.
4. Select the source extension folder, or resources/extension beside the installed app.
5. Open **Workfolio Call Capture**, paste configuration, and save pairing.
6. Select the call tab, click the extension, then **Capture active tab**.

Each additional tab creates a separate recording/socket/audio context. Tab playback is preserved. Stop capture in the extension or Live. Pairing uses authenticated, rate-limited localhost transport and expires with the desktop run. Pair again after restarting Workfolio; keep the token private. Chrome 116+ is required.

Automated checks cover paired transport, session isolation, files and playback. The actual toolbar/tab permission flow still needs a manual check in the user's Chrome installation.

## Saved files

The legacy profile remains **%APPDATA%\meeting-transcriber** to preserve upgrades. New recordings go under:

    %APPDATA%\meeting-transcriber\recordings\YYYY\MM\DD\<meeting-or-session-id>\<session-id>\
      microphone.wav
      remote.wav
      audio.wav
      video.webm

Tracks are mono 16 kHz PCM. audio.wav is the final mix; optional video.webm contains screen/window video with that audio. Live shows the exact folder; Recordings provides **Open folder** and **Show file**. Imported source videos stay at their original path.

Audio is written throughout capture with updated WAV headers. Closing Workfolio stops owned helpers and finalizes tracks. Interrupted sessions are labeled on relaunch. Each WAV session is limited to 24 hours.

## Transcription and controls

Sessions share one faster-whisper model/device; choose matching settings for concurrent calls. Fair source queues use VAD and emit provisional/final text. Low/balanced/accuracy presets use 2/3/6-second final chunks. Live defaults survive relaunch.

Mic text is **Me**; remote stays **Remote speaker** until final diarization. Live chunks can miss boundary words; full-track post-processing improves results. Levels and queue lag are shown. If inference cannot keep up, audio stays available for finalization.

Pause/resume, audio/transcription toggles, marked moments and timestamped notes work per session. New file GPU work is blocked during live GPU inference; CPU work remains available. Finalization uses CPU while live GPU inference is active.

## Finalization and review

Stop, then use **Transcribe / retranscribe** or **Transcribe + diarize** in Recordings. Optional automatic WhisperX finalization is available before capture.

The original WhisperX queue processes mic and remote tracks separately, retains **Me**, optionally diarizes remote audio, and merges aligned timelines. Remote diarization requires Hugging Face model access. All six existing export formats remain available.

Standalone capture creates a linked meeting automatically. Live/final transcripts link to recordings/meetings. Timestamped notes beside recording playback jump to their saved time. The transcript library supports text, date, meeting and workspace profile filters. Open them from Recordings, Home, calendar details, or search. Cards/Conversation editing keeps timestamps/speaker assignments fixed; text is editable, and global speaker names use the separate manager. Video review uses saved video when available.

## Logs and backup

Logs are at **%APPDATA%\meeting-transcriber\logs\diagnostics.jsonl**. Use **Logs → Open log folder** for the actual profile location.

Close Workfolio before backing up its entire profile, including SQLite, recordings, caches, and encrypted credential files. Credentials are tied to the Windows user; reconnect accounts on another machine.

[Microsoft process-loopback reference](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/) and [Chrome tab-capture reference](https://developer.chrome.com/docs/extensions/reference/api/tabCapture).

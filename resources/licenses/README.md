The packager requires `FFmpeg-NOTICE.txt` beside the actual licenses shipped by the selected FFmpeg distributor. Do not ship an installer without matching notices and source availability for its exact binaries.

Use a **shared LGPL** build, including DLLs, not just ffmpeg.exe and ffprobe.exe. TorchCodec needs compatible libav DLLs. Preserve the upstream copyright, LGPL text, build configuration, source commit and distributor source/build links. The application launches the executables as separate processes; TorchCodec also loads the shared DLLs. Recipients must be able to replace those DLLs.

`scripts/prepare-ffmpeg.ps1` copies an existing extracted distributor archive and generates a notice from explicit build/source provenance. It does not download or silently change FFmpeg.

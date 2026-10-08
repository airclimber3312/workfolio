import re

def redact(text, secrets=()):
    text = str(text)
    for secret in secrets:
        if secret:
            text = text.replace(secret, '[REDACTED]')
    return re.sub(r'hf_[A-Za-z0-9]+', '[REDACTED]', text)

def friendly_error(error):
    text = str(error).lower()
    status = getattr(getattr(error, 'response', None), 'status_code', None)
    if status == 401 or '401' in text or 'invalid token' in text:
        return 'Hugging Face authentication failed. Check your token.'
    if status == 403 or '403' in text or 'gated repo' in text:
        return 'Your Hugging Face account does not have access to the selected diarization model.'
    if 'out of memory' in text or 'cuda_error_out_of_memory' in text:
        return 'GPU memory is insufficient for this model or batch size. Try a smaller model, smaller batch size, int8_float16, or CPU mode.'
    if 'torchcodec' in text:
        return 'TorchCodec could not load required FFmpeg libraries. Some audio decoding or diarization features may fail.'
    if isinstance(error, ModuleNotFoundError):
        cause=error
        while cause.__cause__ is not None:
            cause=cause.__cause__
        module=getattr(cause,'name',None) or 'an internal library module'
        return f'A required backend dependency is missing: {module}. Check System diagnostics and the installation guide.'
    if 'ffmpeg could not' in text or 'ffprobe could not' in text:
        return 'FFmpeg could not be found. Configure its executable in Settings.'
    if 'could not be decoded' in text:
        return 'The selected file could not be decoded by FFmpeg.'
    if 'cuda is not available' in text:
        return 'CUDA is not available. Choose Auto or CPU in transcription settings.'
    if 'download failed' in text or 'timed out' in text or 'connection' in text:
        return 'A model download or connection failed. Check your network and retry; successful processing stages remain cached.'
    if isinstance(error, (ValueError, FileNotFoundError, PermissionError, FileExistsError)):
        return redact(str(error))
    return 'Processing failed. See Diagnostics for technical details. Earlier successful stages remain cached.'

from backend.transcription.service import callback_kwargs, release

def align(result, audio, device, model_root, progress):
    import whisperx
    from backend.storage.support import alignment_ready,alignment_directory
    language=result['language']
    if not alignment_ready(model_root.parent,language):
        raise ValueError('Word alignment support for '+language+' is not prepared. Select that language in Settings, download its Alignment support in Models, then retry; the speech transcript remains cached.')
    from backend.runtime.downloads import torch_downloads
    with torch_downloads(lambda p: progress('alignment', .55, f'Downloading alignment model · {p:.0%}')):
        model, metadata = whisperx.load_align_model(language_code=language, device=device, model_dir=str(alignment_directory(model_root.parent,language)), model_cache_only=True)
    try:
        aligned = whisperx.align(result['segments'], model, metadata, audio, device, return_char_alignments=False, **callback_kwargs(whisperx.align, lambda p: progress('alignment', .55 + .17 * p, 'Aligning words')))
        aligned['language'] = result['language']
        return aligned
    finally:
        del model
        release()

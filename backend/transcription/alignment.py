from backend.transcription.service import callback_kwargs, release

def align(result, audio, device, model_root, progress):
    import whisperx
    from backend.runtime.downloads import torch_downloads
    with torch_downloads(lambda p: progress('alignment', .55, f'Downloading alignment model · {p:.0%}')):
        model, metadata = whisperx.load_align_model(language_code=result['language'], device=device, model_dir=str(model_root))
    try:
        aligned = whisperx.align(result['segments'], model, metadata, audio, device, return_char_alignments=False, **callback_kwargs(whisperx.align, lambda p: progress('alignment', .55 + .17 * p, 'Aligning words')))
        aligned['language'] = result['language']
        return aligned
    finally:
        del model
        release()

"""NDJSON supervisor. Each heavy job owns an isolated, cancellable process."""
import concurrent.futures
import os
import shutil
import subprocess
import sys
import threading
import traceback
from pathlib import Path

if not getattr(sys, 'frozen', False):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.core.protocol import decode, emit, reserve_stdout, add_secret
from backend.core.errors import friendly_error, redact
from backend.storage.cache import Cache
from backend.media.ffmpeg import CREATE_NO_WINDOW

reserve_stdout()
_children = {}
_guard = threading.RLock()
_shutdown = threading.Event()
_executor = concurrent.futures.ThreadPoolExecutor(max_workers=2)
_live_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
_model_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
_notes_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)

def configure():
    import socket
    socket.setdefaulttimeout(120)
    root = Path(os.environ.get('TRANSCRIBER_DATA', str(Path.home() / '.meeting-transcriber'))).resolve()
    root.mkdir(parents=True, exist_ok=True)
    os.environ['TRANSCRIBER_DATA'] = str(root)
    os.environ['HF_HOME'] = str(root / 'huggingface')
    os.environ['TORCH_HOME'] = str(root / 'torch')
    os.environ['PYANNOTE_METRICS_ENABLED'] = '0'
    os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
    ffmpeg = os.environ.get('TRANSCRIBER_FFMPEG_DIR')
    if ffmpeg:
        os.environ['PATH'] = ffmpeg + os.pathsep + os.environ.get('PATH', '')
    return root

def command():
    return [sys.executable, '--worker'] if getattr(sys, 'frozen', False) else [sys.executable, '-u', str(Path(__file__).resolve()), '--worker']

def terminate(child):
    if child.poll() is not None:
        return
    if os.name == 'nt':
        # Target only the supervisor-owned worker tree (includes an active FFmpeg decode).
        subprocess.run(['taskkill', '/PID', str(child.pid), '/T', '/F'], capture_output=True, creationflags=CREATE_NO_WINDOW)
    else:
        import signal
        os.killpg(child.pid, signal.SIGTERM)

def start(message):
    job_id = message['jobId']
    if not isinstance(job_id, str) or len(job_id) > 100:
        raise ValueError('Invalid job ID.')
    token = message.get('token')
    add_secret(token)
    with _guard:
        if _shutdown.is_set():raise ValueError('Backend is shutting down.')
        if job_id in _children:
            raise ValueError('Job is already running.')
        child = subprocess.Popen(command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8', creationflags=CREATE_NO_WINDOW, start_new_session=os.name != 'nt')
        _children[job_id] = child
    import json
    child.stdin.write(json.dumps(message) + '\n')
    child.stdin.close()

    from backend.runtime.inference_watchdog import InferenceWatchdog
    watchdog=InferenceWatchdog(message.get('settings',{}))
    stopped=threading.Event()
    stalled={}

    def monitor():
        while not stopped.wait(1):
            if child.poll() is not None:return
            update=watchdog.poll()
            if not update:continue
            if update['action']=='heartbeat':emit(update['event']);continue
            with _guard:
                if _children.get(job_id) is not child:return
                stalled.update(update)
            terminate(child)
            return

    def forward_errors():
        for line in child.stderr:
            emit({'type': 'debug', 'jobId': job_id, 'message': redact(line.strip(), [token])})

    def forward():
        terminal = None
        try:
            for line in child.stdout:
                event = decode(line)
                watchdog.update(event)
                if event.get('type') in ('complete', 'error'):
                    terminal = event
                    stopped.set()
                else:
                    with _guard:
                        if _children.get(job_id) is child:
                            emit(event)
            stopped.set()
            code = child.wait()
            with _guard:
                owned = _children.pop(job_id, None) if _children.get(job_id) is child else None
                if owned and not terminal and stalled and not _shutdown.is_set():
                    if stalled['action']=='cpu':
                        event=stalled['event']
                        emit({'type':'progress','jobId':job_id,'stage':'transcription','progress':event.get('progress',.2),'message':'GPU made no inference progress for 5 minutes; restarting isolated worker on CPU using cached models.','cacheKey':event.get('cacheKey')})
                        replacement={**message,'settings':{**message.get('settings',{}),'device':'cpu','computeType':'auto'},'cacheKey':event.get('cacheKey') or message.get('cacheKey')}
                        start(replacement)
                    else:
                        emit({'type':'error','jobId':job_id,'message':'CUDA made no inference progress for 5 minutes. The worker was stopped. Choose Auto or CPU and retry; no model downloads occurred.'})
                    return
            if owned:
                # The queue can immediately reuse this ID for export or retry.
                emit(terminal or {'type': 'error', 'jobId': job_id, 'message': f'Backend worker stopped unexpectedly (exit {code}). Cached stages can be retried.'})
        except Exception as error:
            stopped.set()
            with _guard:
                if _children.get(job_id) is child:
                    _children.pop(job_id)
                    terminate(child)
                    emit({'type': 'error', 'jobId': job_id, 'message': friendly_error(error)})

    threading.Thread(target=monitor, daemon=True).start()
    threading.Thread(target=forward_errors, daemon=True).start()
    threading.Thread(target=forward, daemon=True).start()

def rpc(message, root):
    try:
        action = message['type']
        settings = message.get('settings', {})
        if action in ('liveStart', 'liveFeed', 'liveFinish', 'liveAbort'):
            from backend.streaming import service as live
            if action == 'liveStart':
                data = live.start(message, root)
            elif action == 'liveAbort':
                live.abort(message['sessionId'])
                data = True
            else:
                data = live.feed(message, final=action == 'liveFinish')
        elif action in ('noteModelStatus','noteModelPrepare'):
            from backend.notes.ollama import status, prepare
            data = (status if action == 'noteModelStatus' else prepare)(message['model'])
        elif action == 'makeNotes':
            from backend.notes.assistant import assistant
            data = assistant(message, root)
        elif action == 'probe':
            from backend.media.ffmpeg import probe
            data = probe(message['path'], settings.get('ffmpegPath', ''))
        elif action == 'system':
            from backend.runtime.system_check import check
            data = check(settings)
        elif action == 'testToken':
            from backend.runtime.system_check import test_token
            add_secret(message.get('token'))
            data = test_token(message.get('token'), message['model'])
        elif action in ('modelLibrary','modelDownload','modelRemove'):
            from backend.storage.library import inventory, prepare, remove
            add_secret(message.get('token'))
            data = inventory(root,settings) if action == 'modelLibrary' else remove(root,message['id']) if action == 'modelRemove' else prepare(root,message['id'],message.get('token'),settings)
        elif action == 'models':
            from backend.storage.models import model_info
            data = model_info(root / 'models')
        elif action == 'deleteModel':
            from backend.storage.models import remove_model
            data = remove_model(root / 'models', message['name'])
        elif action == 'clearCache':
            cache = root / 'cache'
            if cache.is_symlink() or cache.resolve().parent != root:
                raise ValueError('Invalid cache directory.')
            if cache.exists():
                shutil.rmtree(cache)
            from backend.storage.database import clear
            clear(root)
            data = True
        elif action in ('transcript', 'saveTranscript'):
            cache = Cache(root / 'cache', message['cacheKey'])
            if action == 'saveTranscript':
                cache.write('final', message['transcript'])
                data = True
            else:
                data = cache.read('final')
                if not data:
                    raise FileNotFoundError('Cached transcript is unavailable. Retry the job.')
        else:
            raise ValueError('Unknown backend command.')
        emit({'type': 'response', 'requestId': message['requestId'], 'data': data})
    except Exception as error:
        emit({'type': 'response', 'requestId': message.get('requestId'), 'error': friendly_error(error), 'details': redact(traceback.format_exc(), [message.get('token')])})

def main():
    root = configure()
    if '--worker' in sys.argv:
        from backend.transcription.worker import run
        message = {}
        try:
            message = decode(sys.stdin.readline())
            run(message)
        except Exception as error:
            emit({'type': 'error', 'jobId': message.get('jobId'), 'message': friendly_error(error), 'details': redact(traceback.format_exc(), [message.get('token')])})
        return
    from backend.runtime.download_progress import enable
    enable()
    if '--streaming' in sys.argv:
        # Initialize native libraries on the main thread before waiting on IPC.
        from backend.runtime.environment import configure_libraries
        configure_libraries({})
        import torch
        import sherpa_onnx
    if '--notes' in sys.argv:
        from backend.runtime.environment import configure_libraries
        configure_libraries({})
        import torch
        from transformers.models.qwen2 import modeling_qwen2
    emit({'type': 'ready', 'protocol': 1})
    try:
        for line in sys.stdin:
            message = {}
            try:
                message = decode(line)
                action = message['type']
                if action in ('start', 'retryDiarization', 'export'):
                    start(message)
                elif action == 'cancel':
                    with _guard:
                        child = _children.pop(message['jobId'], None)
                    if child:
                        terminate(child)
                    emit({'type': 'cancelled', 'jobId': message['jobId']})
                elif action == 'shutdown':
                    break
                elif action == 'system':
                    # Windows BLAS DLL imports can stall on a background thread.
                    # Streaming has its own process, so diagnostics cannot block it.
                    rpc(message, root)
                else:
                    executor = _live_executor if action in ('liveFeed', 'liveFinish', 'liveAbort') else _model_executor if action == 'liveStart' else _notes_executor if action in ('makeNotes','noteModelPrepare','modelDownload') else _executor
                    executor.submit(rpc, message, root)
            except Exception as error:
                emit({'type': 'error', 'jobId': message.get('jobId'), 'message': friendly_error(error), 'details': redact(traceback.format_exc(), [message.get('token')])})
    finally:
        _shutdown.set()
        with _guard:
            remaining=list(_children.values());_children.clear()
        for child in remaining:
            terminate(child)
        _executor.shutdown(wait=True, cancel_futures=True)
        _live_executor.shutdown(wait=True, cancel_futures=True)
        _model_executor.shutdown(wait=True, cancel_futures=True)
        _notes_executor.shutdown(wait=True, cancel_futures=True)

if __name__ == '__main__':
    main()

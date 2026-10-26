"""Supervisor detection: heartbeat messages are not inference checkpoints."""
import threading
import time


class InferenceWatchdog:
    def __init__(self, settings, now=time.monotonic, timeout=300, heartbeat=10):
        self.settings = settings
        self.now = now
        self.timeout = timeout
        self.heartbeat = heartbeat
        self.last = now()
        self.sent = self.last
        self.event = None
        self.lock = threading.Lock()

    def update(self, event):
        if event.get('type') in ('complete', 'error'):
            with self.lock:
                self.event = None
            return
        if event.get('type') != 'progress' or event.get('heartbeat'):
            return
        with self.lock:
            self.event = dict(event)
            self.last = self.now()
            self.sent = self.last

    def poll(self):
        with self.lock:
            if not self.event:
                return None
            event = dict(self.event)
            elapsed = self.now() - self.last
            stages = ('loading model', 'transcription', 'voice detection', 'language detection')
            if event.get('device') == 'cuda' and event.get('stage') in stages and elapsed >= self.timeout:
                action = 'cpu' if self.settings.get('device', 'auto') == 'auto' else 'error'
                return {'action': action, 'event': event}
            if self.now() - self.sent >= self.heartbeat:
                self.sent = self.now()
                event['heartbeat'] = True
                event['message'] = event.get('message', 'Processing') + f' (still running; {int(elapsed)}s since last checkpoint)'
                return {'action': 'heartbeat', 'event': event}
            return None

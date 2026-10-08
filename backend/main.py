"""Stable CLI entry point for source runs and the packaged executable."""
import sys
from pathlib import Path
if not getattr(sys, 'frozen', False):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.app.supervisor import main
if __name__ == '__main__':
    main()

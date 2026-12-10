"""Compatibility entry point for the Matrix brand asset generator."""

import runpy
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
runpy.run_path(str(ROOT / "tools/build-matrix-icons.py"), run_name="__main__")
raise SystemExit(0)

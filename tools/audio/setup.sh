#!/usr/bin/env bash
# Sets up Auto-sync's local audio tools and pre-downloads the models, so the first run isn't a long wait.
#   .venv-audio   Python 3 (Homebrew default): mlx-whisper (words) + librosa (beats)
#   .venv-demucs  Python 3.12: Demucs (vocal separation). Demucs doesn't install on newer Pythons yet.
# Run from the repo root: bash tools/audio/setup.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing $1. Install it with: brew install $2" >&2; exit 1; }; }
need yt-dlp yt-dlp
need ffmpeg ffmpeg
need python3 python
PY312="$(command -v python3.12 || true)"
[ -n "$PY312" ] || { echo "Missing Python 3.12. Install it with: brew install python@3.12" >&2; exit 1; }

echo "== .venv-audio (Whisper + librosa)"
[ -x .venv-audio/bin/python ] || python3 -m venv .venv-audio
.venv-audio/bin/pip install -q --upgrade pip
.venv-audio/bin/pip install -q -r tools/audio/requirements.txt

echo "== .venv-demucs (vocal separation)"
[ -x .venv-demucs/bin/python ] || "$PY312" -m venv .venv-demucs
.venv-demucs/bin/pip install -q --upgrade pip
.venv-demucs/bin/pip install -q -r tools/audio/requirements-demucs.txt

echo "== Speech model (about 1.6 GB, first time only)"
.venv-audio/bin/python -c "import huggingface_hub as h; print(h.snapshot_download('mlx-community/whisper-large-v3-turbo'))"

echo "== Vocals model (about 80 MB, first time only)"
.venv-demucs/bin/python -c "from demucs.pretrained import get_model; get_model('htdemucs'); print('htdemucs ready')"

echo "Done. Auto-sync is ready."

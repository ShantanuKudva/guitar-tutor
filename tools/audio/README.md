# Audio tools for Auto-sync

Two Python scripts that Auto-sync runs on this computer. Nothing is uploaded anywhere.

| Script | Runs in | Does |
| --- | --- | --- |
| `analyze.py` | `.venv-audio` | Finds the sung words with mlx-whisper (`whisper-large-v3-turbo`, word timestamps) and the beat with librosa. Writes `{duration, tempo, beats, words}`. |
| `separate.py` | `.venv-demucs` | Splits the vocals out of the record with Demucs (`htdemucs`, two stems) and saves them as AAC (`vocals.m4a`). |

## Setup

You need Homebrew's `yt-dlp`, `ffmpeg`, `python` and `python@3.12`:

```sh
brew install yt-dlp ffmpeg python python@3.12
bash tools/audio/setup.sh
```

`setup.sh` creates both venvs, installs the pinned requirements and downloads the two models (about 1.6 GB for Whisper, 80 MB for Demucs) so the first Auto-sync doesn't stall on them.

There are two venvs because Demucs (through its `sphn` dependency) has no wheels for Python 3.15 yet, while mlx-whisper and librosa are happy on it. If Demucs is missing, Auto-sync still works; it just skips the vocals.

By hand:

```sh
python3 -m venv .venv-audio
.venv-audio/bin/pip install -r tools/audio/requirements.txt
python3.12 -m venv .venv-demucs
.venv-demucs/bin/pip install -r tools/audio/requirements-demucs.txt
```

## Running a script yourself

```sh
.venv-audio/bin/python tools/audio/analyze.py song.m4a --out analysis.json [--beats-audio mix.m4a] [--language en]
.venv-demucs/bin/python tools/audio/separate.py song.m4a --out vocals.m4a
```

Both print one progress word per line on stderr (`loading`, `model`, `download <done> <total>`, `transcribing` / `separating`, `beats` / `encoding`, `done`). The app reads those lines to show progress.

The app looks for the interpreters at `.venv-audio/bin/python` and `.venv-demucs/bin/python`. Override them with `GT_AUDIO_PYTHON` and `GT_DEMUCS_PYTHON`.

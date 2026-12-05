#!/usr/bin/env python3
"""Analyse a song recording for Guitar Tutor's Auto-sync.

    analyze.py <audio> --out <json> [--beats-audio <file>] [--language en] [--model <hf repo>]

Words come from <audio> (best on an isolated vocals stem); beats come from --beats-audio
(the full mix) when given, else from <audio> too.

Writes {duration, tempo, beats: [s], words: [{w, start, end}]}.
Progress goes to stderr, one per line: "loading", "model", "download <bytes done> <bytes total>"
(first run only, while the speech model downloads), "transcribing", "beats", "done".
Everything runs locally (mlx-whisper on Apple silicon, librosa for the beat grid).
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import time

DEFAULT_MODEL = "mlx-community/whisper-large-v3-turbo"
SR = 22050


def progress(step: str) -> None:
    print(step, file=sys.stderr, flush=True)


def to_wav(src: str, dst: str) -> None:
    """Decode any format ffmpeg reads into mono 22.05 kHz WAV for librosa."""
    subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src, "-ac", "1", "-ar", str(SR), dst],
        check=True,
    )


def ensure_model(repo: str) -> str:
    """Local path of the speech model, downloading it first (with progress lines) if it isn't cached."""
    if os.path.isdir(repo):
        return repo
    import huggingface_hub
    from tqdm.std import tqdm

    try:
        return huggingface_hub.snapshot_download(repo, local_files_only=True)
    except Exception:
        pass

    state = {"bars": {}, "last": 0.0}

    def report(force: bool = False) -> None:
        now = time.monotonic()
        if not force and now - state["last"] < 2:
            return
        state["last"] = now
        done = sum(b[0] for b in state["bars"].values())
        total = sum(b[1] for b in state["bars"].values())
        if total:
            progress(f"download {int(done)} {int(total)}")

    class Progress(tqdm):
        def __init__(self, *a, **kw):
            kw["disable"] = True  # no terminal bar; we print our own lines
            super().__init__(*a, **kw)
            self._bytes = kw.get("unit") == "B"
            self._done = 0
            if self._bytes:
                state["bars"][id(self)] = [0, kw.get("total") or 0]

        def update(self, n=1):
            if self._bytes and n:
                self._done += n
                bar = state["bars"].setdefault(id(self), [0, self.total or 0])
                bar[0] = self._done
                bar[1] = max(bar[1], self.total or 0)
                report()
            return super().update(n)

    path = huggingface_hub.snapshot_download(repo, tqdm_class=Progress)
    report(force=True)
    return path


def transcribe(path: str, language: str, model: str) -> list:
    import mlx_whisper  # imported late so --help works without the venv

    result = mlx_whisper.transcribe(
        path,
        path_or_hf_repo=model,
        word_timestamps=True,
        language=language or None,
        condition_on_previous_text=False,
        verbose=None,
    )
    words = []
    for seg in result.get("segments", []):
        for w in seg.get("words", []) or []:
            text = (w.get("word") or "").strip()
            if not text:
                continue
            words.append({"w": text, "start": round(float(w["start"]), 3), "end": round(float(w["end"]), 3)})
    return words


def beats(wav: str) -> tuple:
    import librosa
    import numpy as np

    y, sr = librosa.load(wav, sr=SR, mono=True)
    duration = float(len(y)) / sr
    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    tempo, frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, units="frames")
    tempo = float(np.atleast_1d(tempo)[0])
    times = librosa.frames_to_time(frames, sr=sr)
    return duration, tempo, [round(float(t), 3) for t in times]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("audio")
    ap.add_argument("--out", required=True)
    ap.add_argument("--beats-audio", default=None, help="full mix to find the beat in (default: <audio>)")
    ap.add_argument("--language", default="en")
    ap.add_argument("--model", default=os.environ.get("GT_WHISPER_MODEL", DEFAULT_MODEL))
    args = ap.parse_args()

    for f in [args.audio] + ([args.beats_audio] if args.beats_audio else []):
        if not os.path.isfile(f):
            print(f"error: no such file {f}", file=sys.stderr)
            return 2

    progress("loading")
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "audio.wav")
        to_wav(args.audio, wav)
        progress("model")
        model = ensure_model(args.model)
        progress("transcribing")
        words = transcribe(wav, args.language, model)
        progress("beats")
        beat_wav = wav
        if args.beats_audio:
            beat_wav = os.path.join(tmp, "mix.wav")
            to_wav(args.beats_audio, beat_wav)
        duration, tempo, beat_times = beats(beat_wav)

    out = {"duration": round(duration, 3), "tempo": round(tempo, 2), "beats": beat_times, "words": words}
    tmp_out = args.out + ".tmp"
    with open(tmp_out, "w") as f:
        json.dump(out, f)
    os.replace(tmp_out, args.out)
    progress("done")
    return 0


if __name__ == "__main__":
    sys.exit(main())

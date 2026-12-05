#!/usr/bin/env python3
"""Split the vocals out of a song recording for Guitar Tutor (Demucs htdemucs, two stems).

    separate.py <audio> --out <vocals.m4a> [--model htdemucs] [--bitrate 128k]

Writes the vocals stem as AAC in an .m4a (browsers play it). Uses Apple's GPU ("mps") when torch
has it, otherwise the CPU. Progress goes to stderr, one per line: "loading", "model",
"download <bytes done> <bytes total>" (first run only, while the model downloads), "separating",
"encoding", "done".

Runs in its own venv (.venv-demucs, Python 3.12): Demucs doesn't install on Python 3.15.
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time

# htdemucs weights: the file name torch.hub saves and its approximate size, for progress lines
HTDEMUCS_FILE = "955717e8-8726e21a.th"
HTDEMUCS_BYTES = 84_000_000


def progress(step: str) -> None:
    print(step, file=sys.stderr, flush=True)


def ensure_model(name: str) -> None:
    """Loads the model once so it is cached; prints download progress lines on the first run."""
    import torch
    from demucs.pretrained import get_model

    ckpt = os.path.join(torch.hub.get_dir(), "checkpoints")
    if name != "htdemucs" or os.path.isfile(os.path.join(ckpt, HTDEMUCS_FILE)):
        get_model(name)
        return
    os.makedirs(ckpt, exist_ok=True)
    before = set(os.listdir(ckpt))
    err: list = []

    def load() -> None:
        try:
            get_model(name)
        except Exception as e:  # reported after the thread ends
            err.append(e)

    t = threading.Thread(target=load, daemon=True)
    t.start()
    while t.is_alive():
        t.join(2)
        new = [os.path.join(ckpt, f) for f in os.listdir(ckpt) if f not in before]
        done = sum(os.path.getsize(f) for f in new if os.path.isfile(f))
        if done:
            progress(f"download {min(done, HTDEMUCS_BYTES)} {HTDEMUCS_BYTES}")
    if err:
        raise err[0]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("audio")
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="htdemucs")
    ap.add_argument("--bitrate", default="128k")
    args = ap.parse_args()
    if not os.path.isfile(args.audio):
        print(f"error: no such file {args.audio}", file=sys.stderr)
        return 2

    progress("loading")
    import torch  # imported late so --help works without the venv
    import demucs.separate

    progress("model")
    ensure_model(args.model)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "input.wav")
        # decode first: Demucs reads WAV reliably, m4a depends on the torchaudio backend
        subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", args.audio, "-ac", "2", "-ar", "44100", wav], check=True)
        progress("separating")
        demucs.separate.main(["--two-stems", "vocals", "-n", args.model, "-d", device, "-o", tmp, "--filename", "{stem}.{ext}", wav])
        stem = os.path.join(tmp, args.model, "vocals.wav")
        if not os.path.isfile(stem):
            print("error: demucs wrote no vocals stem", file=sys.stderr)
            return 1
        progress("encoding")
        tmp_out = os.path.join(tmp, "vocals.m4a")
        subprocess.run(
            ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", stem, "-c:a", "aac", "-b:a", args.bitrate, "-movflags", "+faststart", tmp_out],
            check=True,
        )
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        shutil.move(tmp_out, args.out + ".tmp")
        os.replace(args.out + ".tmp", args.out)
    progress("done")
    return 0


if __name__ == "__main__":
    sys.exit(main())

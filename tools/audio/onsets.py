#!/usr/bin/env python3
"""Find where the guitar's notes start in a song recording, for Guitar Tutor's "Fix rhythm from recording".

Two steps, each run in the venv that has its library:

    onsets.py separate <audio> --out <guitar.wav>           (.venv-demucs: Demucs)
    onsets.py detect <guitar.wav> --out <onsets.json> [--beats-audio <mix>]   (.venv-audio: librosa)

`separate` splits the guitar out with Demucs `htdemucs_6s` (it has a "guitar" stem) on Apple's GPU
("mps") when torch has it, otherwise the CPU. If the 6-stem model fails it falls back to `htdemucs`
and keeps everything but the vocals. Writes a mono 22.05 kHz WAV. Progress lines on stderr: "loading",
"model", "download <bytes done> <bytes total>" (first run only), "separating", "fallback", "writing", "done".

`detect` finds note onsets on the guitar stem (librosa onset_detect with backtrack, plus the onset
strength at each one, normalised to 0..1) and the beat grid (from --beats-audio when given, else the
stem). Each onset also carries the pitch classes that start there (12 numbers 0..1, C first).
Writes {onsets: [{t, strength, chroma}], beats: [s], tempo, duration, stem}. Progress lines: "loading",
"onsets", "beats", "done".
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading

SR = 22050
HOP = 256  # ~11.6 ms at 22.05 kHz: fine enough to tell 16th notes apart at any tempo the app allows
# Approximate download sizes, for progress lines. Demucs 4.1 fetches the weights from the Hugging Face hub
# (adefossez/HTDemucs-6s, adefossez/HTDemucs); older versions use torch.hub.
MODEL_BYTES = {"htdemucs_6s": 54_900_000, "htdemucs": 84_000_000}
HF_REPOS = {"htdemucs_6s": "adefossez/HTDemucs-6s", "htdemucs": "adefossez/HTDemucs"}


def progress(step: str) -> None:
    print(step, file=sys.stderr, flush=True)


def model_dirs(name: str) -> list:
    """Folders a model download lands in (Hugging Face blobs and the torch.hub checkpoints)."""
    import torch

    dirs = [os.path.join(torch.hub.get_dir(), "checkpoints")]
    try:
        from huggingface_hub import constants

        repo = HF_REPOS.get(name, "")
        dirs.append(os.path.join(constants.HF_HUB_CACHE, "models--" + repo.replace("/", "--"), "blobs"))
    except Exception:
        pass
    return dirs


def is_cached(name: str) -> bool:
    try:
        from huggingface_hub import hf_hub_download

        repo = HF_REPOS[name]
        hf_hub_download(repo, f"{name}.yaml", local_files_only=True)
        return True
    except Exception:
        return False


def ensure_model(name: str) -> None:
    """Loads the model once so it is cached; prints download progress lines on the first run."""
    from demucs.pretrained import get_model

    if is_cached(name):
        get_model(name)
        return
    total = MODEL_BYTES.get(name, 80_000_000)
    dirs = model_dirs(name)
    before = {}
    for d in dirs:
        os.makedirs(d, exist_ok=True)
        before[d] = set(os.listdir(d))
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
        done = 0
        for d in dirs:
            for f in os.listdir(d):
                p = os.path.join(d, f)
                if f not in before[d] and os.path.isfile(p):
                    done += os.path.getsize(p)
        if done:
            progress(f"download {min(done, total)} {total}")
    if err:
        raise err[0]


def write_mono(src: str, dst: str) -> None:
    """Any audio file → mono 22.05 kHz 16-bit WAV at `dst` (atomically)."""
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    tmp = dst + ".tmp.wav"
    subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src, "-ac", "1", "-ar", str(SR), "-c:a", "pcm_s16le", tmp], check=True)
    os.replace(tmp, dst)


def separate(args) -> int:
    progress("loading")
    import torch  # imported late so --help works without the venv
    import demucs.separate

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "input.wav")
        # decode first: Demucs reads WAV reliably, m4a depends on the torchaudio backend
        subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", args.audio, "-ac", "2", "-ar", "44100", wav], check=True)
        stem = None
        kind = "guitar"
        try:
            progress("model")
            ensure_model("htdemucs_6s")
            progress("separating")
            demucs.separate.main(["-n", "htdemucs_6s", "-d", device, "-o", tmp, "--filename", "{stem}.{ext}", wav])
            p = os.path.join(tmp, "htdemucs_6s", "guitar.wav")
            if os.path.isfile(p):
                stem = p
        except Exception as e:  # fall back below
            print(f"6-stem separation failed: {e}", file=sys.stderr, flush=True)
        if stem is None:
            progress("fallback")
            kind = "no_vocals"
            ensure_model("htdemucs")
            demucs.separate.main(["--two-stems", "vocals", "-n", "htdemucs", "-d", device, "-o", tmp, "--filename", "{stem}.{ext}", wav])
            p = os.path.join(tmp, "htdemucs", "no_vocals.wav")
            if not os.path.isfile(p):
                print("error: demucs wrote no stem", file=sys.stderr)
                return 1
            stem = p
        progress("writing")
        write_mono(stem, args.out)
        with open(args.out + ".json", "w") as f:
            json.dump({"stem": kind, "device": device}, f)
    progress("done")
    return 0


def load(path: str):
    import librosa

    with tempfile.TemporaryDirectory() as tmp:
        wav = path
        if not path.lower().endswith(".wav"):
            wav = os.path.join(tmp, "a.wav")
            write_mono(path, wav)
        y, _ = librosa.load(wav, sr=SR, mono=True)
    return y


def detect(args) -> int:
    progress("loading")
    import librosa  # imported late so --help works without the venv
    import numpy as np

    y = load(args.stem)
    duration = float(len(y)) / SR
    progress("onsets")
    env = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
    # a low threshold: quiet picked notes count too; the fit weighs each onset by its strength
    frames = librosa.onset.onset_detect(onset_envelope=env, sr=SR, hop_length=HOP, backtrack=False, units="frames", delta=args.delta)
    # backtrack moves each onset to the energy minimum just before it: closer to the pick attack
    back = librosa.onset.onset_backtrack(frames, librosa.feature.rms(y=y, hop_length=HOP)[0]) if len(frames) else frames
    peak = float(env.max()) or 1.0
    # pitch classes that start at each onset: chroma just after it minus chroma just before it, so the
    # notes still ringing from earlier don't count. Index 0 is C.
    chroma = librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=HOP)
    n = chroma.shape[1]
    onsets = []
    for f, b in zip(frames, back):
        # backtracking can jump a long way back over a sustained note; never more than 50 ms
        t = librosa.frames_to_time(b if f - b <= int(0.05 * SR / HOP) else f, sr=SR, hop_length=HOP)
        after = chroma[:, min(n - 1, f):min(n, f + 7)].mean(axis=1)
        before = chroma[:, max(0, f - 5):max(1, f - 1)].mean(axis=1)
        new = np.maximum(after - before, 0)
        top = float(new.max())
        pcs = [round(float(v) / top, 2) for v in new] if top > 1e-6 else [0.0] * 12
        onsets.append({"t": round(float(t), 3), "strength": round(float(env[f]) / peak, 3), "chroma": pcs})

    progress("beats")
    by = load(args.beats_audio) if args.beats_audio else y
    benv = librosa.onset.onset_strength(y=by, sr=SR)
    tempo, bframes = librosa.beat.beat_track(onset_envelope=benv, sr=SR, units="frames")
    beats = [round(float(t), 3) for t in librosa.frames_to_time(bframes, sr=SR)]
    stem = "guitar"
    try:
        with open(args.stem + ".json") as f:
            stem = json.load(f).get("stem", stem)
    except Exception:
        pass
    out = {"onsets": onsets, "beats": beats, "tempo": round(float(np.atleast_1d(tempo)[0]), 2), "duration": round(duration, 3), "stem": stem}
    tmp_out = args.out + ".tmp"
    with open(tmp_out, "w") as f:
        json.dump(out, f)
    os.replace(tmp_out, args.out)
    progress("done")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("separate", help="split the guitar out (Demucs)")
    s.add_argument("audio")
    s.add_argument("--out", required=True)
    d = sub.add_parser("detect", help="find note onsets and beats (librosa)")
    d.add_argument("stem")
    d.add_argument("--out", required=True)
    d.add_argument("--beats-audio", default=None, help="full mix to find the beat in (default: the stem)")
    d.add_argument("--delta", type=float, default=0.02, help="onset peak threshold (librosa default 0.07)")
    args = ap.parse_args()
    for f in [getattr(args, "audio", None), getattr(args, "stem", None), getattr(args, "beats_audio", None)]:
        if f and not os.path.isfile(f):
            print(f"error: no such file {f}", file=sys.stderr)
            return 2
    if shutil.which("ffmpeg") is None:
        print("error: ffmpeg not found", file=sys.stderr)
        return 2
    return separate(args) if args.cmd == "separate" else detect(args)


if __name__ == "__main__":
    sys.exit(main())

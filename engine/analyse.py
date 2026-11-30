"""Turn a song link or file into stems, lyrics, beats and sections for the visualiser.

usage: analyse.py <job_dir> --url <link> | --file <path>

Writes <job_dir>/status.json while it runs and <job_dir>/track.json when done:
  schema (1),   title, duration, bpm, beats [s], downbeats [s], sections [{start, end}] (5), stems {name: relative mp3 path}, lyrics [{t ms, word}]
Stems come from Demucs htdemucs (drums, bass, other, vocals). Lyrics come from faster-whisper on the vocals stem.
"""
import json, os, signal, subprocess, sys, time
from pathlib import Path

JOB = Path(sys.argv[1]).resolve()
JOB.mkdir(parents=True, exist_ok=True)
PY = sys.executable
WHISPER = os.environ.get("WHISPER_MODEL", "base")


def status(stage, pct, msg="", error=None):
    (JOB / "status.json").write_text(json.dumps({"stage": stage, "pct": pct, "msg": msg, "error": error, "at": time.time(), "pid": os.getpid()}))


CHILD = None


def on_term(*_):
    if CHILD and CHILD.poll() is None:
        CHILD.terminate()
    status("error", 0, "", "cancelled")
    os._exit(1)


signal.signal(signal.SIGTERM, on_term)


def run(cmd, log, env=None):
    global CHILD
    with open(JOB / "log.txt", "a") as f:
        f.write("\n$ " + " ".join(map(str, cmd)) + "\n")
        f.flush()
        CHILD = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, env=env)
        rc = CHILD.wait()
    if rc:
        raise RuntimeError(f"{log} failed (exit {rc}); see log.txt")


def fetch(args):
    src = JOB / "src.wav"
    if src.exists() and (JOB / "title.txt").exists():
        return src, (JOB / "title.txt").read_text().strip().splitlines()[0]
    if args[0] == "--url":
        status("download", 5, "fetching audio from the link")
        run(["yt-dlp", "-x", "--audio-format", "wav", "--no-playlist", "-o", str(JOB / "src.%(ext)s"),
             "--print-to-file", "%(title)s", str(JOB / "title.txt"), args[1]], "yt-dlp")
        title = (JOB / "title.txt").read_text().strip().splitlines()[0]
    else:
        status("download", 5, "converting the file")
        run(["ffmpeg", "-y", "-i", args[1], "-ac", "2", "-ar", "44100", str(src)], "ffmpeg")
        title = Path(args[1]).stem
        (JOB / "title.txt").write_text(title)
    return src, title


def separate(src):
    d = JOB / "sep" / "htdemucs" / src.stem
    if all((d / f"{n}.mp3").exists() for n in ("drums", "bass", "other", "vocals")):
        return {n: str((d / f"{n}.mp3").relative_to(JOB)) for n in ("drums", "bass", "other", "vocals")}
    status("separate", 15, "separating stems with Demucs (this is the slow part)")
    env = {**os.environ, "PYTORCH_ENABLE_MPS_FALLBACK": "1"}
    dev = os.environ.get("PP_DEVICE", "mps")
    cmd = lambda d: [PY, "-m", "demucs", "-n", "htdemucs", "--mp3", "--mp3-bitrate", "160", "-d", d, "-o", str(JOB / "sep"), str(src)]
    try:
        run(cmd(dev), "demucs", env)
    except RuntimeError as e:
        if dev != "mps":
            raise
        with open(JOB / "log.txt", "a") as f:
            f.write(f"\ndemucs on mps failed ({e}); retrying with -d cpu\n")
        run(cmd("cpu"), "demucs", env)
    d = JOB / "sep" / "htdemucs" / src.stem
    return {n: str((d / f"{n}.mp3").relative_to(JOB)) for n in ("drums", "bass", "other", "vocals")}


def beats_and_sections(src, stems):
    import numpy as np, librosa
    status("beats", 70, "tracking beats and sections")
    y, sr = librosa.load(str(src), sr=22050, mono=True)
    dur = len(y) / sr
    tempo, bf = librosa.beat.beat_track(y=y, sr=sr, units="frames")
    bt = librosa.frames_to_time(bf, sr=sr)
    tempo = float(np.atleast_1d(tempo)[0])
    # Downbeat phase: the beat offset (0..3) where the drums' low band lands hardest.
    yd, _ = librosa.load(str(JOB / stems["drums"]), sr=sr, mono=True)
    low = librosa.onset.onset_strength(y=yd, sr=sr, fmax=150)
    lf = np.clip(bf, 0, len(low) - 1)
    phase = int(np.argmax([low[lf[k::4]].sum() for k in range(4)])) if len(bf) >= 4 else 0
    downbeats = bt[phase::4]
    # Five sections: agglomerative segmentation of beat-synchronous chroma + MFCC.
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
    mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13)
    X = np.vstack([librosa.util.sync(chroma, bf), librosa.util.sync(mfcc, bf)])
    X = (X - X.mean(1, keepdims=True)) / (X.std(1, keepdims=True) + 1e-6)
    k = min(5, max(1, X.shape[1] - 1))
    bounds = librosa.segment.agglomerative(X, k) if k > 1 else np.array([0])
    # Snap each boundary to the nearest downbeat so a jump lands on a bar line; drop boundaries under 4 s apart.
    snap = lambda t: float(downbeats[np.argmin(np.abs(downbeats - t))]) if len(downbeats) else float(t)
    starts = [0.0]
    for b in sorted(bounds):
        t = snap(bt[min(b, len(bt) - 1)] if len(bt) else 0.0)
        if t - starts[-1] >= 4.0 and dur - t >= 4.0:
            starts.append(t)
    # Pad to five by splitting the longest section at its middle downbeat.
    while len(starts) < 5:
        ends = starts[1:] + [dur]
        i = int(np.argmax([e - s for s, e in zip(starts, ends)]))
        mid = snap((starts[i] + ends[i]) / 2)
        if mid - starts[i] < 4.0 or ends[i] - mid < 4.0:
            mid = (starts[i] + ends[i]) / 2
        starts.insert(i + 1, mid)
    starts = sorted(starts)[:5]
    sections = [{"start": s, "end": starts[i + 1] if i + 1 < len(starts) else dur} for i, s in enumerate(starts)]
    return dur, round(tempo), [float(t) for t in bt], [float(t) for t in downbeats], sections


def lyrics(stems):
    status("lyrics", 85, f"transcribing the vocals with whisper {WHISPER}")
    from faster_whisper import WhisperModel
    model = WhisperModel(WHISPER, device="cpu", compute_type="int8")
    import librosa
    # Decode here: faster-whisper's own PyAV decoder breaks on newer av releases.
    audio, _ = librosa.load(str(JOB / stems["vocals"]), sr=16000, mono=True)
    segs, _ = model.transcribe(audio, word_timestamps=True, vad_filter=True)
    out = []
    for s in segs:
        for w in s.words or []:
            out.append({"t": int(w.start * 1000), "word": w.word.strip()})
    return out


def main():
    try:
        src, title = fetch(sys.argv[2:4])
        stems = separate(src)
        dur, bpm, bt, db, sections = beats_and_sections(src, stems)
        words = lyrics(stems)
        (JOB / "track.json").write_text(json.dumps({"schema": 1, "title": title, "duration": dur, "bpm": bpm, "beats": bt, "downbeats": db,
                                                    "sections": sections, "stems": stems, "lyrics": words}))
        status("done", 100, "ready")
    except Exception as e:  # the page shows the message
        status("error", 0, "", str(e))
        sys.exit(1)


if __name__ == "__main__":
    main()

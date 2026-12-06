/*
 * Auto-sync alignment (pure; no I/O). Lines up the words a recording was transcribed to with the song's
 * lyric lines, in timeline order, and turns that into a sync.json plus a drift report.
 *
 * 1. Every lyric line (instrumental lines too) is put in the order the song plays it, with its app start:
 *    absolute slot × seconds per slot at the song's bpm, which is exactly the default musical timing.
 * 2. Lyric and transcript words are normalised (lowercase, no accents, no punctuation, contractions
 *    joined: "don't" → "dont") and aligned with a monotonic dynamic programme (Needleman-Wunsch with free
 *    transcript ends). Fuzzy matches score by Levenshtein similarity, skipped transcript words (fillers,
 *    ad-libs) are cheap, skipped lyric words cost more. Because the alignment can only move forward,
 *    repeated choruses map in order.
 * 3. A second pass adds a small time prior from a line fit of the first pass (record time ≈ a + b × app
 *    time), so a chorus the singer repeats more often than the sheet does still picks the right copy.
 * 4. Each sung line's start is its first matched word minus a short lead (backed off by the words before
 *    it that weren't heard). Lines matched below `minConfidence` are interpolated between neighbours and
 *    flagged. An instrumental intro opening the song goes to the first beat (or 0). Other instrumental
 *    lines are placed by the music (interpolated by slot), shown in the report, and not written to
 *    sync.json, so a break never squeezes the sung line before it.
 * 5. Chord anchor: when a line has chords, what the player must hit is the first chord change, so the line
 *    is anchored to the word under its first chord (`chords[0].pos`), not its first word; a sung pickup
 *    ("A thousand candles…" with the chord on "thousand") then doesn't drag the chord early. If that chord is at
 *    pos 0 or starts the line's slot range, start = the word's time; otherwise start = word time minus the
 *    slots from fromSlot to the chord's slot at the record's tempo, less the same short lead as line starts.
 * 6. Beat snap: each anchored start moves to a beat from the beat tracker within ±0.15 s. When several are
 *    that close, it takes the one that makes the gap from the previous anchored line closest to a whole
 *    number of bars at the record's tempo. No beat that close: the start stays as it was. When the beat
 *    tracker runs at about twice the line tempo (double time), only every other beat is a real beat:
 *    snapping uses the half (even or odd beats) that lies closest to the anchored starts overall, so a
 *    line never lands on an off-beat.
 */
import type { Song } from "@/lib/song/schema";

export type AnalysisWord = { w: string; start: number; end: number };
export type AlignInput = { duration: number; tempo: number; beats: number[]; words: AnalysisWord[] };

/** Same shape as data/songs/<slug>/sync.json (owned by the manual sync feature). */
export type SyncFile = {
  version: 1;
  createdAt: string;
  lines: { section: number; line: number; start: number; sung?: number }[];
  end?: number;
};

export type LineStatus = "matched" | "instrumental" | "interpolated" | "missing";

export type ReportLine = {
  section: number;
  line: number;
  sectionName: string;
  /** First four words of the lyric, or "" for an instrumental line. */
  lyricPreview: string;
  appStart: number;
  recordStart: number;
  /** recordStart − appStart, seconds. */
  drift: number;
  /** Matched words / line words; 1 for an instrumental line. */
  confidence: number;
  flagged: boolean;
  status: LineStatus;
  /** Whether the start was anchored to the word under the line's first chord. */
  chordAnchored: boolean;
  /** Milliseconds the start moved to land on a beat (snapped − unsnapped), or null when not snapped. */
  snapMs: number | null;
};

export type ReportSummary = {
  /** Mean absolute drift, seconds. */
  avgDrift: number;
  maxDrift: number;
  flagged: number;
  sungLines: number;
  matchedLines: number;
  /** 0 to 100: share of the lyric's words found in the recording. */
  score: number;
  text: string;
};

export type DriftReport = {
  /** Record tempo from the beat tracker, folded to the octave nearest the song (bpm). */
  tempo: number;
  /** Record tempo implied by where the lines fall, when there are enough of them (bpm). */
  lineTempo: number | null;
  songBpm: number;
  duration: number;
  lines: ReportLine[];
  summary: ReportSummary;
};

export type AlignResult = { sync: SyncFile; report: DriftReport };

export type AlignOptions = {
  /** Seconds before the first sung word that a line starts. */
  lead?: number;
  /** Lines matched below this are interpolated and flagged. */
  minConfidence?: number;
  createdAt?: string;
};

const WORD_GAP = 0.3;
/** Beats this close (seconds) to an anchored start can take it. */
/** How far a start may move to reach a beat. Kept small: a wide window pulled starts a whole beat off. */
const SNAP_WINDOW = 0.15;

// ---------- words ----------

/** "Don't", "rock’n’roll!" → ["dont"], ["rocknroll"]. Hyphens and slashes split words. */
export function normalizeWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[‘’ʼ`']/g, "")
    .replace(/[-–—/]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 0 to 1. Short words (3 letters or fewer) must match exactly. */
export function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const len = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) <= 3 && len <= 4) return 0;
  return 1 - levenshtein(a, b) / len;
}

const MATCH_AT = 0.75;

// ---------- song lines ----------

export type OrderedLine = {
  section: number;
  line: number;
  sectionName: string;
  lyric: string;
  /** Absolute slots (16ths) from the start of the song. */
  from: number;
  to: number;
  /** Character position of the line's first chord in `lyric`, or null when the line has no chords. */
  chordPos: number | null;
  /** Slots from the line's start to where that chord starts in the riff (0 when it starts the line). */
  chordOffset: number;
};

/** Slots from fromSlot to the start of the riff chord named `name` inside [fromSlot, toSlot); 0 if carried over. */
function chordOffset(song: Song, riffId: string, name: string, fromSlot: number, toSlot: number): number {
  const riff = song.riffs.find((r) => r.id === riffId);
  if (!riff) return 0;
  for (const c of riff.chords) if (c.slot >= fromSlot && c.slot < toSlot && c.name === name) return c.slot - fromSlot;
  return 0;
}

/** Index of the whitespace-separated word at character `pos` (or the next word after it). */
export function wordIndexAt(lyric: string, pos: number): number {
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  let i = 0;
  let last = 0;
  while ((m = re.exec(lyric))) {
    if (pos < m.index + m[0].length) return i;
    last = i++;
  }
  return last;
}

/** Every lyric line in the order the song plays it, with absolute slots (same order as the player). */
export function orderedLines(song: Song): OrderedLine[] {
  const total = (riffId: string) => song.riffs.find((r) => r.id === riffId)?.length ?? 0;
  const off = [0];
  for (const a of song.arrangement) off.push(off[off.length - 1] + total(a.riffId));
  const out: OrderedLine[] = [];
  song.sections.forEach((sec, section) =>
    sec.lines.forEach((l, line) => {
      const base = off[l.pass];
      if (base === undefined) return;
      const first = l.chords[0];
      out.push({
        section,
        line,
        sectionName: sec.name,
        lyric: l.lyric,
        from: base + l.fromSlot,
        to: base + l.toSlot,
        chordPos: first ? first.pos : null,
        chordOffset: first ? chordOffset(song, l.riffId, first.name, l.fromSlot, l.toSlot) : 0,
      });
    }),
  );
  return out.sort((a, b) => a.from - b.from || a.section - b.section || a.line - b.line);
}

// ---------- alignment ----------

type LTok = { text: string; line: number; pos: number; appTime: number };
type TTok = { text: string; start: number; end: number };

const GAP_LYRIC = 0.6;
const GAP_TRANSCRIPT = 0.4;
const MISMATCH = -1.2;

/**
 * Monotonic alignment of lyric tokens to transcript tokens. Returns, per lyric token, the index of the
 * transcript token it matched or -1. `predict` (optional) gives an expected record time per lyric token.
 */
export function alignTokens(lyric: { text: string }[], transcript: TTok[], predict?: (i: number) => number): number[] {
  const n = lyric.length;
  const m = transcript.length;
  const W = m + 1;
  const S = new Float64Array((n + 1) * W);
  const T = new Uint8Array((n + 1) * W); // 1 diag, 2 up (skip lyric), 3 left (skip transcript)
  for (let i = 1; i <= n; i++) {
    S[i * W] = -GAP_LYRIC * i;
    T[i * W] = 2;
  }
  for (let j = 1; j <= m; j++) T[j] = 3; // leading transcript words are free
  const sims = new Float32Array(m);
  for (let i = 1; i <= n; i++) {
    const a = lyric[i - 1].text;
    const expected = predict ? predict(i - 1) : NaN;
    for (let j = 1; j <= m; j++) sims[j - 1] = wordSimilarity(a, transcript[j - 1].text);
    for (let j = 1; j <= m; j++) {
      const sim = sims[j - 1];
      let pair = MISMATCH;
      if (sim >= MATCH_AT) {
        pair = 1 + sim;
        if (!Number.isNaN(expected)) pair -= 0.8 * Math.min(1, Math.abs(transcript[j - 1].start - expected) / 20);
      }
      const d = S[(i - 1) * W + j - 1] + pair;
      const u = S[(i - 1) * W + j] - GAP_LYRIC;
      const l = S[i * W + j - 1] - GAP_TRANSCRIPT;
      if (d >= u && d >= l) {
        S[i * W + j] = d;
        T[i * W + j] = 1;
      } else if (u >= l) {
        S[i * W + j] = u;
        T[i * W + j] = 2;
      } else {
        S[i * W + j] = l;
        T[i * W + j] = 3;
      }
    }
  }
  // trailing transcript words are free too
  let j = 0;
  for (let k = 1; k <= m; k++) if (S[n * W + k] > S[n * W + j]) j = k;
  const out = new Array<number>(n).fill(-1);
  let i = n;
  while (i > 0) {
    const t = j === 0 ? 2 : T[i * W + j];
    if (t === 1) {
      if (wordSimilarity(lyric[i - 1].text, transcript[j - 1].text) >= MATCH_AT) out[i - 1] = j - 1;
      i--;
      j--;
    } else if (t === 2) i--;
    else j--;
  }
  return out;
}

/** Least-squares y = a + b·x, after dropping points far from a first fit. null with fewer than 3 points. */
export function robustFit(xs: number[], ys: number[]): { a: number; b: number } | null {
  const fit = (idx: number[]) => {
    if (idx.length < 3) return null;
    const mx = idx.reduce((s, i) => s + xs[i], 0) / idx.length;
    const my = idx.reduce((s, i) => s + ys[i], 0) / idx.length;
    let sxx = 0;
    let sxy = 0;
    for (const i of idx) {
      sxx += (xs[i] - mx) ** 2;
      sxy += (xs[i] - mx) * (ys[i] - my);
    }
    if (sxx === 0) return null;
    const b = sxy / sxx;
    return { a: my - b * mx, b };
  };
  let idx = xs.map((_, i) => i);
  let f = fit(idx);
  for (let round = 0; f && round < 2; round++) {
    const res = idx.map((i) => Math.abs(ys[i] - (f!.a + f!.b * xs[i])));
    const sorted = [...res].sort((p, q) => p - q);
    const limit = Math.max(4, 3 * sorted[Math.floor(sorted.length / 2)]);
    const kept = idx.filter((_, k) => res[k] <= limit);
    if (kept.length === idx.length) break;
    idx = kept;
    f = fit(idx) ?? f;
  }
  return f && f.b > 0 ? f : null;
}

/** The candidate among tempo × ½, 1, 2 closest (by ratio) to `ref`. */
export function foldTempo(tempo: number, ref: number): number {
  if (!(tempo > 0) || !(ref > 0)) return tempo > 0 ? tempo : ref;
  return [tempo / 2, tempo, tempo * 2].reduce((best, t) => (Math.abs(Math.log(t / ref)) < Math.abs(Math.log(best / ref)) ? t : best));
}

type LineMatch = { start: number; end: number; confidence: number; times: Map<number, number> } | null;

/** Where one line was sung: robust to a stray common word matched far from the rest. */
function lineMatch(tokens: LTok[], matched: (TTok | null)[], appDuration: number, lead: number): LineMatch {
  const hits = tokens.map((t, k) => ({ pos: t.pos, tok: matched[k] })).filter((h): h is { pos: number; tok: TTok } => !!h.tok);
  if (!hits.length) return null;
  const times = hits.map((h) => h.tok.start).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const window = Math.max(6, appDuration * 1.5);
  const kept = hits.filter((h) => Math.abs(h.tok.start - median) <= window);
  if (!kept.length) return null;
  const first = kept[0];
  const last = kept[kept.length - 1];
  const gap = last.pos > first.pos ? Math.min(0.8, Math.max(0.15, (last.tok.start - first.tok.start) / (last.pos - first.pos))) : WORD_GAP;
  return {
    start: Math.max(0, first.tok.start - first.pos * gap - lead),
    end: last.tok.end,
    confidence: kept.length / tokens.length,
    times: new Map(kept.map((h) => [h.pos, h.tok.start])),
  };
}

const round2 = (x: number) => Math.round(x * 100) / 100;

function fmtBpm(x: number) {
  return String(Math.round(x));
}

export function summaryText(s: Omit<ReportSummary, "text">, tempo: number, songBpm: number): string {
  const parts = [`Record is ${fmtBpm(tempo)} bpm, song is ${songBpm}.`, `Average drift ${s.avgDrift.toFixed(1)} s.`];
  parts.push(s.flagged === 0 ? "Every line was found." : `${s.flagged} ${s.flagged === 1 ? "line needs" : "lines need"} a check.`);
  return parts.join(" ");
}

/**
 * The beats a line start may snap to. When the tracker's tempo is about twice `lineTempo` (double time),
 * keep only every other beat: the even or odd half, whichever is closer to the anchored `starts` overall.
 */
export function snapBeats(beats: number[], tempo: number, lineTempo: number, starts: number[]): number[] {
  const sorted = [...beats].sort((x, y) => x - y);
  const ratio = tempo / lineTempo;
  if (!(ratio > 1.75 && ratio < 2.3) || sorted.length < 4 || !starts.length) return sorted;
  const half = (p: number) => sorted.filter((_, i) => i % 2 === p);
  const miss = (bs: number[]) =>
    starts.reduce((sum, t) => sum + Math.min(SNAP_WINDOW, ...bs.map((b) => Math.abs(b - t))), 0);
  const even = half(0);
  const odd = half(1);
  return miss(even) <= miss(odd) ? even : odd;
}

/** Aligns the transcript to the song and builds the sync file and the drift report. */
export function alignSong(song: Song, analysis: AlignInput, opts: AlignOptions = {}): AlignResult {
  const lead = opts.lead ?? 0.15;
  const minConfidence = opts.minConfidence ?? 0.4;
  const songBpm = song.meta.bpm;
  const slotSec = 60 / songBpm / 4;
  const lines = orderedLines(song);
  const appStart = lines.map((l) => l.from * slotSec);

  const lyricTokens: LTok[] = [];
  const lineTokens: LTok[][] = lines.map(() => []);
  /** Token position of the word under each line's first chord, or null. */
  const chordTok: (number | null)[] = lines.map((l) => {
    if (l.chordPos === null || !l.lyric.trim()) return null;
    const k = wordIndexAt(l.lyric, l.chordPos);
    const before = l.lyric.split(/\s+/).filter(Boolean).slice(0, k);
    return normalizeWords(before.join(" ")).length;
  });
  lines.forEach((l, li) => {
    const words = normalizeWords(l.lyric);
    const dur = (l.to - l.from) * slotSec;
    words.forEach((text, pos) => {
      const tok = { text, line: li, pos, appTime: appStart[li] + (dur * pos) / Math.max(1, words.length) };
      lyricTokens.push(tok);
      lineTokens[li].push(tok);
    });
  });
  const transcript: TTok[] = analysis.words.flatMap((w) => normalizeWords(w.w).map((text) => ({ text, start: w.start, end: w.end })));

  // pass 1: words only; pass 2: words plus a soft time prior from pass 1
  let match = alignTokens(lyricTokens, transcript);
  const firstHit = (m: number[]) => {
    const xs: number[] = [];
    const ys: number[] = [];
    lyricTokens.forEach((t, i) => {
      if (m[i] >= 0) {
        xs.push(t.appTime);
        ys.push(transcript[m[i]].start);
      }
    });
    return robustFit(xs, ys);
  };
  const fit1 = firstHit(match);
  if (fit1) match = alignTokens(lyricTokens, transcript, (i) => fit1.a + fit1.b * lyricTokens[i].appTime);

  const tokIndex = new Map(lyricTokens.map((t, i) => [t, i]));
  const found: LineMatch[] = lines.map((l, li) => {
    const toks = lineTokens[li];
    if (!toks.length) return null;
    const m = toks.map((t) => {
      const k = match[tokIndex.get(t)!];
      return k >= 0 ? transcript[k] : null;
    });
    return lineMatch(toks, m, (l.to - l.from) * slotSec, lead);
  });

  // anchors: confident sung lines whose starts move forward in time
  type Anchor = { li: number; start: number; conf: number };
  const stack: Anchor[] = [];
  lines.forEach((_, li) => {
    const f = found[li];
    if (!lineTokens[li].length || !f || f.confidence < minConfidence) return;
    const a = { li, start: f.start, conf: f.confidence };
    while (stack.length && a.start <= stack[stack.length - 1].start + 0.3) {
      if (stack[stack.length - 1].conf >= a.conf) return; // keep the earlier, more certain line
      stack.pop();
    }
    stack.push(a);
  });
  const anchorSet = new Set(stack.map((a) => a.li));

  // record tempo from the anchors (record seconds per app second)
  const fit = robustFit(
    stack.map((a) => appStart[a.li]),
    stack.map((a) => a.start),
  );
  const span = stack.length ? appStart[stack[stack.length - 1].li] - appStart[stack[0].li] : 0;
  // Record tempo = the median of neighbouring-line tempos, not one straight line through every start: bars the
  // sheet has and the record doesn't (or the reverse) are structure, not speed, and would skew a single fit.
  const stretches: number[] = [];
  for (let k = 1; k < stack.length; k++) {
    const dApp = appStart[stack[k].li] - appStart[stack[k - 1].li];
    const dRec = stack[k].start - stack[k - 1].start;
    if (dApp > 1 && dRec > 0) stretches.push(dRec / dApp);
  }
  stretches.sort((x, y) => x - y);
  const median = stretches.length ? stretches[Math.floor(stretches.length / 2)] : null;
  const fromLines = median && stretches.length >= 3 && span >= 20 ? songBpm / median : fit && stack.length >= 3 && span >= 20 ? songBpm / fit.b : null;
  // the beat tracker is more precise when it agrees (folded out of double/half time), so prefer it then
  const folded = fromLines ? foldTempo(analysis.tempo, fromLines) : 0;
  const lineTempo = fromLines && folded > 0 && Math.abs(folded - fromLines) / fromLines <= 0.06 ? folded : fromLines;
  const tempo = foldTempo(analysis.tempo, lineTempo ?? songBpm);
  const recordSlotSec = lineTempo ? 60 / lineTempo / 4 : tempo > 0 ? 60 / tempo / 4 : slotSec;

  // chord anchors: start from the word under the first chord when it was heard
  const chordAnchored = new Set<number>();
  for (const a of stack) {
    const pos = chordTok[a.li];
    const t = pos === null ? undefined : found[a.li]?.times.get(pos);
    if (t === undefined) continue;
    const l = lines[a.li];
    // Whisper's word times land a little after a sung word really starts: take the same lead off as for line starts
    a.start = Math.max(0, (pos === 0 || l.chordOffset === 0 ? t : t - l.chordOffset * recordSlotSec) - lead);
    chordAnchored.add(a.li);
  }

  // beat snap
  const snapMs = new Map<number, number>();
  const barSec = 16 * recordSlotSec;
  const beats = snapBeats(analysis.beats, analysis.tempo, lineTempo ?? songBpm, stack.map((a) => a.start));
  let prevSnapped: number | null = null;
  for (const a of stack) {
    const near = beats.filter((b) => Math.abs(b - a.start) <= SNAP_WINDOW);
    if (near.length) {
      const prev = prevSnapped;
      const cost = (b: number) => {
        const barErr = prev !== null && b > prev ? Math.abs((b - prev) / barSec - Math.round((b - prev) / barSec)) : 0;
        return barErr + (0.1 * Math.abs(b - a.start)) / SNAP_WINDOW;
      };
      const best = near.reduce((p, q) => (cost(q) < cost(p) ? q : p));
      snapMs.set(a.li, Math.round((best - a.start) * 1000));
      a.start = best;
    }
    prevSnapped = a.start;
  }
  // refinements can reorder close lines: drop any anchor that no longer moves forward
  for (let k = 1; k < stack.length; k++) {
    if (stack[k].start <= stack[k - 1].start + 0.05) {
      anchorSet.delete(stack[k].li);
      stack.splice(k--, 1);
    }
  }

  // fixed points: anchors, plus an instrumental intro at the very start. Other instrumental lines are
  // placed by the music (interpolated by slot) and never written to sync.json: the guitar keeps playing
  // after the singer stops, so pinning a break to the last word's end would rush the sung line before it.
  const start = new Array<number | null>(lines.length).fill(null);
  for (const a of stack) start[a.li] = a.start;
  const firstAnchor = stack[0];
  const firstBeat = analysis.beats.find((b) => b >= 0) ?? 0;
  lines.forEach((_, li) => {
    if (lineTokens[li].length) return;
    // intro: the very first line starts at the first beat (or 0); the rest are interpolated below
    if (li === 0 && (!firstAnchor || li < firstAnchor.li)) {
      const limit = firstAnchor ? firstAnchor.start - 0.5 : analysis.duration;
      start[li] = firstBeat > 0 && firstBeat < limit && firstBeat < 15 ? round2(firstBeat) : 0;
    }
  });

  // everything else: interpolate between fixed points by slot, extrapolate at the record's tempo
  const fixed = lines.map((_, li) => li).filter((li) => start[li] !== null);
  const filled = lines.map((l, li) => {
    if (start[li] !== null) return start[li]!;
    const before = [...fixed].reverse().find((k) => k < li);
    const after = fixed.find((k) => k > li);
    if (before !== undefined && after !== undefined) {
      const p = lines[before].from;
      const q = lines[after].from;
      return start[before]! + ((l.from - p) / (q - p || 1)) * (start[after]! - start[before]!);
    }
    if (before !== undefined) return start[before]! + (l.from - lines[before].from) * recordSlotSec;
    if (after !== undefined) return Math.max(0, start[after]! - (lines[after].from - l.from) * recordSlotSec);
    return appStart[li];
  });

  // strictly increasing, rounded to 10 ms
  const out: number[] = [];
  filled.forEach((t, li) => {
    let v = Math.max(0, round2(t));
    if (li > 0 && v <= out[li - 1]) v = round2(out[li - 1] + 0.01);
    out.push(v);
  });

  const reportLines: ReportLine[] = lines.map((l, li) => {
    const sung = lineTokens[li].length > 0;
    const f = found[li];
    const confidence = sung ? round2(f?.confidence ?? 0) : 1;
    const status: LineStatus = !sung ? "instrumental" : anchorSet.has(li) ? "matched" : f ? "interpolated" : "missing";
    return {
      section: l.section,
      line: l.line,
      sectionName: l.sectionName,
      lyricPreview: l.lyric.trim().split(/\s+/).filter(Boolean).slice(0, 4).join(" "),
      appStart: round2(appStart[li]),
      recordStart: out[li],
      drift: round2(out[li] - appStart[li]),
      confidence,
      flagged: sung && !anchorSet.has(li),
      status,
      chordAnchored: anchorSet.has(li) && chordAnchored.has(li),
      snapMs: anchorSet.has(li) ? (snapMs.get(li) ?? null) : null,
    };
  });

  // end: only when the song ends on a sung, matched line. Its last heard word plus the rest of the line's
  // bars at the record's tempo, so the last line is never squeezed. Otherwise left out.
  let end: number | undefined;
  const lastLi = lines.length - 1;
  if (lastLi >= 0 && anchorSet.has(lastLi) && found[lastLi]) {
    const l = lines[lastLi];
    const musical = out[lastLi] + (l.to - l.from) * recordSlotSec;
    end = Math.min(analysis.duration, Math.max(found[lastLi]!.end, musical));
    if (!(end > out[lastLi])) end = undefined;
  }
  /** Lines written to sync.json: sung lines, and an instrumental intro that opens the song. */
  const written = (li: number) => lineTokens[li].length > 0 || (li === 0 && start[0] !== null);

  const drifts = reportLines.map((r) => Math.abs(r.drift));
  const sungLines = reportLines.filter((r) => r.status !== "instrumental").length;
  const matchedTokens = match.filter((k) => k >= 0).length;
  const base = {
    avgDrift: round2(drifts.length ? drifts.reduce((a, b) => a + b, 0) / drifts.length : 0),
    maxDrift: round2(drifts.length ? Math.max(...drifts) : 0),
    flagged: reportLines.filter((r) => r.flagged).length,
    sungLines,
    matchedLines: anchorSet.size,
    score: lyricTokens.length ? Math.round((100 * matchedTokens) / lyricTokens.length) : 0,
  };
  const roundedTempo = Math.round(tempo * 10) / 10;

  return {
    sync: {
      version: 1,
      createdAt: opts.createdAt ?? new Date().toISOString(),
      lines: lines.flatMap((l, li) => {
        if (!written(li)) return [];
        const f = found[li];
        // when the singer starts the line (before the bar when there's a pickup); only for heard sung lines
        const sung = f && lineTokens[li].length && f.confidence >= minConfidence ? Math.max(0, Math.min(out[li], +f.start.toFixed(2))) : undefined;
        return [{ section: l.section, line: l.line, start: out[li], ...(sung !== undefined ? { sung } : {}) }];
      }),
      ...(end !== undefined ? { end: round2(end) } : {}),
    },
    report: {
      tempo: roundedTempo,
      lineTempo: lineTempo ? Math.round(lineTempo * 10) / 10 : null,
      songBpm,
      duration: round2(analysis.duration),
      lines: reportLines,
      summary: { ...base, text: summaryText(base, roundedTempo, songBpm) },
    },
  };
}

/** The bpm to suggest when the user wants the record's tempo: the line-based tempo if known, else the beat tracker's. */
export function suggestedBpm(report: DriftReport): number {
  const t = report.lineTempo ?? report.tempo;
  return Math.min(240, Math.max(30, Math.round(t)));
}

// Builds small, ORIGINAL MusicXML scores for the Guitar Pro / MusicXML importer tests. No real songs.

/** Our string index: 0 = high e … 5 = low E. MusicXML string numbers count the same way from 1. */
const OPEN = [64, 59, 55, 50, 45, 40];
const STEPS: [string, number][] = [
  ["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0],
];

/** Divisions per quarter note: 12 lets eighths (6), 16ths (3) and triplet eighths (4) all be whole numbers. */
export const DIVISIONS = 12;

export type XNote = {
  /** 0 = high e … 5 = low E */
  s?: number;
  fret?: number;
  /** Length in divisions (12 = quarter). */
  dur: number;
  type: "whole" | "half" | "quarter" | "eighth" | "16th" | "32nd";
  dot?: boolean;
  triplet?: boolean;
  /** Sounds together with the previous note. */
  chord?: boolean;
  rest?: boolean;
  lyric?: string | { n: number; text: string }[];
  slide?: "start" | "stop";
  /** A bend of `alter` semitones (MusicXML <bend-alter>); `release` adds a second <bend> back down. */
  bend?: { alter: number; release?: boolean };
  /** A chord symbol (MusicXML <harmony>) starting on this note; `frame` = frets high e first, null = not played. */
  harmony?: { root: string; kind: string; text?: string; frame?: (number | null)[] };
};

function harmonyXml(h: NonNullable<XNote["harmony"]>): string {
  const frame = h.frame
    ? `<frame><frame-strings>6</frame-strings><frame-frets>4</frame-frets>${h.frame
        .map((f, i) => (f === null ? "" : `<frame-note><string>${i + 1}</string><fret>${f}</fret></frame-note>`))
        .join("")}</frame>`
    : "";
  return `<harmony${h.frame ? ' print-frame="yes"' : ""}><root><root-step>${h.root}</root-step></root><kind${h.text ? ` text="${h.text}"` : ""}>${h.kind}</kind>${frame}</harmony>`;
}

export type XMeasure = {
  notes: XNote[];
  rehearsal?: string;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  dynamic?: "pp" | "p" | "mp" | "mf" | "f" | "ff";
  time?: [number, number];
};

export type XPart = { name: string; measures: XMeasure[]; capo?: number };

function pitch(s: number, fret: number): string {
  const midi = OPEN[s] + fret;
  const [step, alter] = STEPS[midi % 12];
  return `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${Math.floor(midi / 12) - 1}</octave></pitch>`;
}

function noteXml(n: XNote): string {
  const lyrics = typeof n.lyric === "string" ? [{ n: 1, text: n.lyric }] : (n.lyric ?? []);
  const notations: string[] = [];
  const bend = n.bend
    ? `<bend><bend-alter>${n.bend.alter}</bend-alter></bend>${n.bend.release ? `<bend><bend-alter>${n.bend.alter}</bend-alter><release/></bend>` : ""}`
    : "";
  if (!n.rest) notations.push(`<technical><string>${(n.s ?? 0) + 1}</string><fret>${n.fret ?? 0}</fret>${bend}</technical>`);
  if (n.slide) notations.push(`<slide type="${n.slide}" number="1"/>`);
  return [
    n.harmony ? harmonyXml(n.harmony) : "",
    "<note>",
    n.chord ? "<chord/>" : "",
    n.rest ? "<rest/>" : pitch(n.s ?? 0, n.fret ?? 0),
    `<duration>${n.dur}</duration><voice>1</voice><type>${n.type}</type>`,
    n.dot ? "<dot/>" : "",
    n.triplet ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : "",
    notations.length ? `<notations>${notations.join("")}</notations>` : "",
    ...lyrics.map((l) => `<lyric number="${l.n}"><syllabic>single</syllabic><text>${l.text}</text></lyric>`),
    "</note>",
  ].join("");
}

function attributes(part: XPart, time: [number, number]): string {
  const tuning = [...OPEN]
    .reverse()
    .map((m, i) => {
      const [step, alter] = STEPS[m % 12];
      return `<staff-tuning line="${i + 1}"><tuning-step>${step}</tuning-step>${alter ? `<tuning-alter>${alter}</tuning-alter>` : ""}<tuning-octave>${Math.floor(m / 12) - 1}</tuning-octave></staff-tuning>`;
    })
    .join("");
  return `<attributes><divisions>${DIVISIONS}</divisions><key><fifths>0</fifths><mode>minor</mode></key><time><beats>${time[0]}</beats><beat-type>${time[1]}</beat-type></time><clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-lines>6</staff-lines>${tuning}${part.capo ? `<capo>${part.capo}</capo>` : ""}</staff-details></attributes>`;
}

export function buildMusicXml(opts: { title?: string; artist?: string; tempo?: number; parts: XPart[] }): string {
  const list = opts.parts.map((p, i) => `<score-part id="P${i + 1}"><part-name>${p.name}</part-name></score-part>`).join("");
  const parts = opts.parts
    .map((p, pi) => {
      const measures = p.measures
        .map((m, mi) => {
          const head: string[] = [];
          if (mi === 0) head.push(attributes(p, m.time ?? [4, 4]));
          else if (m.time) head.push(`<attributes><time><beats>${m.time[0]}</beats><beat-type>${m.time[1]}</beat-type></time></attributes>`);
          if (m.repeatStart) head.push(`<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>`);
          const dir: string[] = [];
          if (m.rehearsal) dir.push(`<direction-type><rehearsal>${m.rehearsal}</rehearsal></direction-type>`);
          if (m.dynamic) dir.push(`<direction-type><dynamics><${m.dynamic}/></dynamics></direction-type>`);
          if (mi === 0 && opts.tempo) dir.push(`<sound tempo="${opts.tempo}"/>`);
          if (dir.length) head.push(`<direction placement="above">${dir.join("")}</direction>`);
          const tail = m.repeatEnd ? `<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>` : "";
          return `<measure number="${mi + 1}">${head.join("")}${m.notes.map(noteXml).join("")}${tail}</measure>`;
        })
        .join("\n");
      return `<part id="P${pi + 1}">${measures}</part>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
<work><work-title>${opts.title ?? "Untitled"}</work-title></work>
<identification><creator type="composer">${opts.artist ?? ""}</creator></identification>
<part-list>${list}</part-list>
${parts}
</score-partwise>`;
}

/* ------------------------------------------------------------ the main test tune */

const e8 = (s: number, fret: number, extra: Partial<XNote> = {}): XNote => ({ s, fret, dur: 6, type: "eighth", ...extra });

/** Am: eighth-note arpeggio, "la" on beats 1 and 3 (verse 2: "lo"). */
export const BAR_AM: XMeasure = {
  notes: [
    e8(4, 0, { lyric: [{ n: 1, text: "la" }, { n: 2, text: "lo" }] }),
    e8(3, 2),
    e8(2, 2),
    e8(1, 1),
    e8(0, 0, { lyric: [{ n: 1, text: "la" }, { n: 2, text: "lo" }] }),
    e8(1, 1),
    e8(2, 2),
    e8(3, 2),
  ],
};
/** F: four eighths, then a dotted quarter on fret 13 (two-digit) and an eighth. */
export const BAR_F: XMeasure = {
  notes: [e8(3, 3), e8(2, 2), e8(1, 1), e8(0, 1), { s: 0, fret: 13, dur: 18, type: "quarter", dot: true }, e8(1, 1)],
};
/** G: a slide 3 → 5 on the high e, a triplet, two quarters. */
export const BAR_G: XMeasure = {
  notes: [
    e8(0, 3, { slide: "start" }),
    e8(0, 5, { slide: "stop" }),
    { s: 3, fret: 0, dur: 4, type: "eighth", triplet: true },
    { s: 2, fret: 0, dur: 4, type: "eighth", triplet: true },
    { s: 1, fret: 0, dur: 4, type: "eighth", triplet: true },
    { s: 5, fret: 3, dur: 12, type: "quarter" },
    { s: 2, fret: 0, dur: 12, type: "quarter" },
  ],
};
/** C: eighth-note arpeggio. */
export const BAR_C: XMeasure = {
  notes: [e8(4, 3), e8(3, 2), e8(2, 0), e8(1, 1), e8(0, 0), e8(1, 1), e8(2, 0), e8(3, 2)],
};

/** The tune: 4 bars Am F G C at 80 bpm, capo 1, played twice through a repeat. */
export function testTune(opts: { repeat?: boolean; parts?: XPart[] } = {}): string {
  const repeat = opts.repeat ?? true;
  const measures: XMeasure[] = [
    { ...BAR_AM, rehearsal: "Verse", repeatStart: repeat },
    BAR_F,
    BAR_G,
    { ...BAR_C, repeatEnd: repeat },
  ];
  return buildMusicXml({
    title: "Test Tune",
    artist: "Nobody",
    tempo: 80,
    parts: opts.parts ?? [{ name: "Acoustic Guitar", capo: 1, measures }],
  });
}

export const bytes = (xml: string) => new Uint8Array(Buffer.from(xml));

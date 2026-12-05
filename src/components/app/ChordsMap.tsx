"use client";

import { ChordDiagram } from "@/components/player/ChordDiagram";
import { Badge } from "@/components/ui/badge";
import type { Song } from "@/lib/song/schema";
import { capoLabel, riffName } from "./song-format";

export function ChordsMap({ song }: { song: Song }) {
  const capo = song.meta.capo;
  const chords = Object.entries(song.chords);

  return (
    <div className="grid gap-8">
      <section aria-labelledby="chords-h" className="grid gap-3">
        <div className="flex items-baseline gap-2">
          <h2 id="chords-h" className="font-display text-lg font-bold">
            Chords
          </h2>
          <span className="text-muted-foreground font-mono text-xs">
            {chords.length} shapes · {capoLabel(capo)}
          </span>
        </div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
          {chords.map(([name, shape]) => (
            <li
              key={name}
              className="bg-card border-border grid justify-items-center rounded-(--radius) border p-3"
            >
              <ChordDiagram
                name={name}
                shape={shape}
                capo={capo}
                className="w-full max-w-[140px]"
              />
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
        <section aria-labelledby="map-h" className="grid content-start gap-3">
          <h2 id="map-h" className="font-display text-lg font-bold">
            Song map
          </h2>
          {song.sections.length === 0 ? (
            <p className="text-muted-foreground">This song has no sections.</p>
          ) : (
            <ol className="grid gap-4">
              {song.sections.map((section, si) => (
                <li key={si} className="grid gap-1.5">
                  <h3 className="text-sm font-semibold">{section.name}</h3>
                  <ol className="grid gap-1.5">
                    {section.lines.map((line, li) => {
                      const dyn = song.arrangement[line.pass]?.dynamic;
                      return (
                        <li
                          key={li}
                          className="border-border flex flex-wrap items-center gap-1.5 border-l-2 py-0.5 pl-3"
                        >
                          {line.chords.map((c, ci) => (
                            <Badge
                              key={ci}
                              variant="secondary"
                              className="font-mono"
                            >
                              {c.name}
                            </Badge>
                          ))}
                          {line.lyric && (
                            <span className="text-muted-foreground text-[13px]">
                              {line.lyric}
                            </span>
                          )}
                          <span className="text-muted-foreground ml-auto font-mono text-[11px]">
                            {riffName(song, line.riffId)}
                            {dyn && <i className="ml-1.5 font-serif">{dyn}</i>}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-labelledby="arr-h" className="grid content-start gap-3">
          <h2 id="arr-h" className="font-display text-lg font-bold">
            Arrangement
          </h2>
          <ol className="grid gap-1">
            {song.arrangement.map((a, i) => (
              <li key={i} className="flex items-center gap-2.5 text-sm">
                <span className="text-muted-foreground w-5 text-right font-mono text-xs">
                  {i + 1}
                </span>
                <span className="flex-1">{riffName(song, a.riffId)}</span>
                <i
                  className="text-muted-foreground font-serif"
                  title={`Dynamic: ${a.dynamic}`}
                >
                  {a.dynamic}
                </i>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

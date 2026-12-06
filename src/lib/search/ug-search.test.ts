// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  compareVersions,
  groupResults,
  parseUgSearch,
  ugSearchUrl,
  versionScore,
  versionTier,
  type SearchVersion,
} from "./ug-search";

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "__fixtures__", name), "utf8");

const html = fixture("ug-search-sample.html");

describe("parseUgSearch", () => {
  const res = parseUgSearch(html, "paper lanterns");
  const [band, duo] = res.songs;
  const byId = (id: string) => band.versions.find((v) => v.id === id)!;

  it("reads the meta and groups versions by song in UG's order", () => {
    expect(res.query).toBe("paper lanterns");
    expect(res.total).toBe(14);
    expect(res.pages).toBe(1);
    expect(res.songs.map((s) => [s.title, s.artist, s.slug])).toEqual([
      ["Paper Lanterns", "The Made-Up Band", "paper-lanterns-the-made-up-band"],
      ["Paper Lanterns", "Imaginary Duo", "paper-lanterns-imaginary-duo"],
    ]);
  });

  it("keeps guitar versions only and skips UG's advert rows", () => {
    const ids = band.versions.map((v) => v.id).sort();
    // 106 is bass, 107 ukulele; the advert row has no type.
    expect(ids).toEqual(["101", "102", "103", "104", "105", "108", "109"]);
    expect(byId("101").kind).toBe("chords");
    expect(byId("102").kind).toBe("tab");
    expect(byId("104").kind).toBe("guitar-pro");
    expect(byId("105").kind).toBe("official");
  });

  it("reads rating, votes, version, key, capo, tuning, difficulty and part", () => {
    expect(byId("103")).toEqual({
      id: "103",
      url: "https://tabs.ultimate-guitar.com/tab/the-made-up-band/paper-lanterns-tabs-103",
      kind: "tab",
      version: 2,
      rating: 4.9,
      votes: 1204,
      capo: 2,
      key: "G",
      difficulty: "novice",
      hasLyrics: true,
      paywalled: false,
    });
    expect(byId("102").tuning).toBe("D A D G B E");
    expect(byId("108").part).toBe("solo");
    expect(byId("109")).toMatchObject({ rating: 0, votes: 0 });
  });

  it("knows lyrics for chord sheets and flagged tabs, and leaves other tabs unknown", () => {
    expect(byId("101").hasLyrics).toBe(true);
    expect(byId("103").hasLyrics).toBe(true);
    expect(byId("102").hasLyrics).toBeUndefined();
  });

  it("marks Guitar Pro, Official and non-public versions as paywalled", () => {
    expect(byId("104").paywalled).toBe(true);
    expect(byId("105").paywalled).toBe(true);
    expect(byId("102").paywalled).toBe(false);
    expect(duo.versions.find((v) => v.id === "202")!.paywalled).toBe(true);
  });

  it("ranks versions most practice-friendly first", () => {
    expect(band.versions.map((v) => v.id)).toEqual([
      "103", // tab with lyrics
      "102", // tab, 4.5 from 310 votes
      "108", // tab, 3.2 from 5000 votes
      "101", // chords
      "109", // chords, unrated
      "105", // official
      "104", // guitar pro
    ]);
  });

  it("returns no songs for an empty results page", () => {
    const empty = parseUgSearch(fixture("ug-search-empty.html"), "zzqx");
    expect(empty).toEqual({ query: "zzqx", songs: [], total: 0, pages: 0 });
  });

  it("throws on a page without a js-store", () => {
    expect(() =>
      parseUgSearch("<html><body>Blocked</body></html>", "x"),
    ).toThrow(/js-store/);
  });
});

describe("ranking", () => {
  const v = (o: Partial<SearchVersion>): SearchVersion => ({
    id: "1",
    url: "https://tabs.ultimate-guitar.com/tab/a/b-1",
    kind: "tab",
    version: 1,
    rating: 4,
    votes: 10,
    paywalled: false,
    ...o,
  });

  it("puts tabs with lyrics, then tabs, then chords, then paywalled versions", () => {
    expect(versionTier(v({ hasLyrics: true }))).toBe(0);
    expect(versionTier(v({}))).toBe(1);
    expect(versionTier(v({ kind: "chords", hasLyrics: true }))).toBe(2);
    expect(versionTier(v({ kind: "official", paywalled: true }))).toBe(3);
  });

  it("weights rating by votes without letting votes swamp the rating", () => {
    expect(versionScore(v({ rating: 4.8, votes: 400 }))).toBeGreaterThan(
      versionScore(v({ rating: 4.8, votes: 40 })),
    );
    expect(versionScore(v({ rating: 4.9, votes: 300 }))).toBeGreaterThan(
      versionScore(v({ rating: 3, votes: 3000 })),
    );
    expect(versionScore(v({ rating: 4.8, votes: 400 }))).toBeGreaterThan(
      versionScore(v({ rating: 4.9, votes: 15 })),
    );
    // Unrated versions sit at the 3-star prior.
    expect(versionScore(v({ rating: 0, votes: 0 }))).toBe(3);
  });

  it("breaks ties on votes, then the lower version number", () => {
    const a = v({ id: "a", rating: 4, votes: 9, version: 2 });
    const b = v({ id: "b", rating: 4, votes: 9, version: 1 });
    expect([a, b].sort(compareVersions).map((x) => x.id)).toEqual(["b", "a"]);
  });

  it("drops duplicate links and rows that aren't UG tab pages", () => {
    const row = {
      id: 1,
      type: "Tabs",
      song_name: "S",
      artist_name: "A",
      tab_url: "https://tabs.ultimate-guitar.com/tab/a/s-tabs-1",
    };
    const songs = groupResults([
      row,
      { ...row },
      { ...row, id: 2, tab_url: "https://example.com/tab/2" },
      "not an object",
    ]);
    expect(songs).toHaveLength(1);
    expect(songs[0].versions).toHaveLength(1);
  });
});

describe("ugSearchUrl", () => {
  it("builds the title search URL", () => {
    expect(ugSearchUrl("here & there")).toBe(
      "https://www.ultimate-guitar.com/search.php?search_type=title&value=here+%26+there",
    );
  });
});

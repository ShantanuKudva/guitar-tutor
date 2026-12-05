// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  friendlyYtDlpError,
  isOfficialChannel,
  parseSearchJson,
  parseYouTubeUrl,
  rankResults,
  songQuery,
  YT_BOT_CHECK,
  YT_FAILED,
  YT_NETWORK,
  YT_TOO_LONG,
  YT_UNAVAILABLE,
  type YouTubeResult,
} from "./youtube";

const ID = "dQw4w9WgXcQ";
const clean = `https://www.youtube.com/watch?v=${ID}`;

describe("parseYouTubeUrl", () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&list=PL123&t=42s`,
    `http://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}&feature=share`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `  https://www.youtube.com/live/${ID}  `,
  ])("accepts %s", (url) => {
    expect(parseYouTubeUrl(url)).toEqual({ id: ID, url: clean });
  });

  it.each([
    "",
    "not a link",
    `ftp://youtube.com/watch?v=${ID}`,
    `https://vimeo.com/${ID}`,
    `https://youtube.com.evil.com/watch?v=${ID}`,
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/playlist?list=PL123",
    "https://youtu.be/",
  ])("rejects %j", (url) => {
    expect(parseYouTubeUrl(url)).toBeNull();
  });
});

describe("friendlyYtDlpError", () => {
  it("sorts yt-dlp failures into plain sentences", () => {
    expect(friendlyYtDlpError("ERROR: [youtube] x: Video unavailable").message).toBe(YT_UNAVAILABLE);
    expect(friendlyYtDlpError("ERROR: [youtube] x: Private video. Sign in").message).toBe(YT_UNAVAILABLE);
    expect(friendlyYtDlpError("ERROR: Unable to download webpage: <urlopen error [Errno 8] nodename nor servname provided>").message).toBe(YT_NETWORK);
    expect(friendlyYtDlpError("Sign in to confirm you're not a bot").message).toBe(YT_BOT_CHECK);
    expect(friendlyYtDlpError("[download] x does not pass filter (duration <= 1200), skipping").message).toBe(YT_TOO_LONG);
    expect(friendlyYtDlpError("something odd").message).toBe(YT_FAILED);
    expect(friendlyYtDlpError("Video unavailable").retryable).toBe(false);
  });
});

const r = (id: string, title: string, channel: string, duration: number): YouTubeResult => ({
  id: id.padEnd(11, "x"),
  url: `https://www.youtube.com/watch?v=${id.padEnd(11, "x")}`,
  title,
  channel,
  duration,
});

describe("search ranking", () => {
  it("builds the query", () => {
    expect(songQuery("The Band ", " Some Song")).toBe("The Band Some Song official audio");
  });

  it("knows an official channel", () => {
    expect(isOfficialChannel("thebandVEVO", "Other")).toBe(true);
    expect(isOfficialChannel("The Band - Topic", "Other")).toBe(true);
    expect(isOfficialChannel("thebandofficial", "The Band")).toBe(true);
    expect(isOfficialChannel("Lyrics Hub", "The Band")).toBe(false);
  });

  it("puts official uploads of about the right length first, covers and live takes last", () => {
    const results = [
      r("a", "Some Song (lyrics)", "Lyrics Hub", 240),
      r("b", "Some Song - live in Paris", "The Band", 300),
      r("c", "Some Song cover", "Guitar Guy", 238),
      r("d", "Some Song", "The Band - Topic", 241),
      r("e", "Some Song (Official Video)", "TheBandVEVO", 420),
    ];
    const ranked = rankResults(results, { artist: "The Band", title: "Some Song", expectedSeconds: 240 });
    expect(ranked.map((x) => x.id[0])).toEqual(["d", "e", "b", "a", "c"]);
    expect(ranked[0].official).toBe(true);
    expect(ranked.find((x) => x.id[0] === "a")!.official).toBe(false);
  });

  it("keeps YouTube's order when nothing tells results apart", () => {
    const results = [r("a", "x", "p", 0), r("b", "y", "q", 0)];
    expect(rankResults(results).map((x) => x.id[0])).toEqual(["a", "b"]);
  });

  it("parses yt-dlp's flat search JSON", () => {
    const json = JSON.stringify({
      entries: [
        { id: ID, title: "Song", channel: "Band", duration: 236.4, thumbnails: [{ url: "https://i.ytimg.com/s.jpg", width: 168 }, { url: "https://i.ytimg.com/m.jpg", width: 336 }] },
        { id: "bad", title: "no id" },
        { id: "aaaaaaaaaaa", title: "Other", uploader: "Up", duration: null },
      ],
    });
    expect(parseSearchJson(json)).toEqual([
      { id: ID, url: clean, title: "Song", channel: "Band", duration: 236, thumbnail: "https://i.ytimg.com/m.jpg" },
      { id: "aaaaaaaaaaa", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa", title: "Other", channel: "Up", duration: 0 },
    ]);
    expect(parseSearchJson("nope")).toEqual([]);
  });
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractUltimateGuitar,
  isUltimateGuitarUrl,
  stripUgMarkup,
} from "./ug";

const html = readFileSync(
  path.join(__dirname, "__fixtures__/ug-sample.html"),
  "utf8",
);

describe("extractUltimateGuitar", () => {
  it("reads title, artist, capo, tuning and key from the js-store", () => {
    const tab = extractUltimateGuitar(html);
    expect(tab.title).toBe("Made Up Song");
    expect(tab.artist).toBe("Test Band");
    expect(tab.capo).toBe(2);
    expect(tab.tuning).toBe("E A D G B E");
    expect(tab.key).toBe("Am");
  });

  it("strips [ch] and [tab] markup but keeps section labels and tab lines", () => {
    const { tabText } = extractUltimateGuitar(html);
    expect(tabText).not.toMatch(/\[\/?(ch|tab)\]/);
    expect(tabText).toContain("[Intro]");
    expect(tabText).toContain("[Verse]");
    expect(tabText).toContain("Am              F");
    expect(tabText).toContain("e|-----0-------|-----1-------|");
    expect(tabText).not.toContain("\r");
    expect(tabText).not.toMatch(/\n{3,}/);
  });

  it("handles a single-quoted attribute with raw JSON and > in values", () => {
    const json = JSON.stringify({
      store: {
        page: {
          data: {
            tab: { song_name: "S", artist_name: "A" },
            tab_view: { wiki_tab: { content: "a > b [ch]G[/ch]" }, meta: {} },
          },
        },
      },
    });
    const page = `<div id="x"></div><div\n  class="js-store"\n  data-content='${json}'\n></div>`;
    expect(extractUltimateGuitar(page)).toEqual({
      title: "S",
      artist: "A",
      tabText: "a > b G",
    });
  });

  it("throws a clear error when there is no js-store", () => {
    expect(() =>
      extractUltimateGuitar("<html><body>nope</body></html>"),
    ).toThrow(/js-store/);
  });
});

describe("helpers", () => {
  it("stripUgMarkup", () => {
    expect(stripUgMarkup("[tab][ch]Am[/ch]  [ch]G[/ch]\r\nla la[/tab]")).toBe(
      "Am  G\nla la",
    );
  });
  it("isUltimateGuitarUrl", () => {
    expect(
      isUltimateGuitarUrl("https://tabs.ultimate-guitar.com/tab/x/y-123"),
    ).toBe(true);
    expect(isUltimateGuitarUrl("https://example.com/ultimate-guitar.com")).toBe(
      false,
    );
    expect(isUltimateGuitarUrl("not a url")).toBe(false);
  });
});

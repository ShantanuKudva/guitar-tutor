export interface UltimateGuitarTab {
  title: string;
  artist: string;
  tabText: string;
  capo?: number;
  tuning?: string;
  key?: string;
}

export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function isUltimateGuitarUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "ultimate-guitar.com" || host.endsWith(".ultimate-guitar.com")
    );
  } catch {
    return false;
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  amp: "&",
  lt: "<",
  gt: ">",
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

export function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ent: string) => {
    if (ent[0] === "#") {
      const code =
        ent[1] === "x" || ent[1] === "X"
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? m;
  });
}

/**
 * Strips Ultimate Guitar wiki markup to plain text: [ch]Am[/ch] becomes Am,
 * [tab]/[/tab] wrappers are removed. Section labels like [Intro] are kept.
 */
export function stripUgMarkup(content: string): string {
  return content
    .replace(/\r\n?/g, "\n")
    .replace(/\[ch\]([\s\S]*?)\[\/ch\]/gi, "$1")
    .replace(/\[\/?(tab|ch)\]/gi, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Json = Record<string, unknown>;

function obj(v: unknown): Json | undefined {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Json)
    : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** Finds the js-store div and returns its raw data-content attribute value. */
function findStoreAttr(html: string): string | null {
  const tagRe = /<div\b/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    // Walk attributes by hand so quoted values containing ">" don't end the tag early.
    const attrs: Record<string, string> = {};
    const attrRe =
      /\s+([a-z_:][-a-z0-9_:.]*)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s"'>]+))?|\s*(\/?>)/giy;
    attrRe.lastIndex = m.index + m[0].length;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(html))) {
      if (a[5]) break;
      attrs[a[1].toLowerCase()] = a[3] ?? a[4] ?? a[2] ?? "";
    }
    if (
      attrs.class?.split(/\s+/).includes("js-store") &&
      "data-content" in attrs
    ) {
      return attrs["data-content"];
    }
  }
  return null;
}

/** Decodes the `.js-store` data-content JSON of any Ultimate Guitar page (tab or search). */
export function readStore(html: string): Json {
  const raw = findStoreAttr(html);
  if (raw === null)
    throw new Error(
      "This Ultimate Guitar page has no js-store data. The page layout may have changed.",
    );
  try {
    return JSON.parse(decodeHtmlEntities(raw)) as Json;
  } catch {
    throw new Error(
      "Couldn't read the Ultimate Guitar page data (bad js-store JSON).",
    );
  }
}

/** Pulls the tab text and song meta out of an Ultimate Guitar tab page. */
export function extractUltimateGuitar(html: string): UltimateGuitarTab {
  const store = readStore(html);
  const data = obj(obj(obj(store.store)?.page)?.data);
  const tabView = obj(data?.tab_view);
  const content = str(obj(tabView?.wiki_tab)?.content);
  if (!content) {
    throw new Error(
      "No tab text found on this Ultimate Guitar page. It may be a Pro or official tab.",
    );
  }
  const tab = obj(data?.tab);
  const meta = obj(tabView?.meta);
  const tuning = obj(meta?.tuning);

  const capoRaw = meta?.capo;
  const capo =
    typeof capoRaw === "number"
      ? capoRaw
      : typeof capoRaw === "string"
        ? parseInt(capoRaw, 10)
        : NaN;

  const out: UltimateGuitarTab = {
    title: str(tab?.song_name) ?? "Unknown title",
    artist: str(tab?.artist_name) ?? "Unknown artist",
    tabText: stripUgMarkup(content),
  };
  if (Number.isInteger(capo) && capo > 0) out.capo = capo;
  const tuningStr = str(tuning?.value) ?? str(tuning?.name);
  if (tuningStr) out.tuning = tuningStr;
  const key = str(meta?.tonality) ?? str(tab?.tonality_name);
  if (key) out.key = key;
  return out;
}

/** Fetches an Ultimate Guitar tab page on the server and extracts it. */
export async function fetchUltimateGuitar(
  url: string,
  signal?: AbortSignal,
): Promise<UltimateGuitarTab> {
  if (!isUltimateGuitarUrl(url)) throw new Error("Not an Ultimate Guitar URL.");
  const res = await fetch(url, {
    signal,
    redirect: "follow",
    headers: {
      "User-Agent": BROWSER_USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!res.ok) throw new Error(`Ultimate Guitar returned HTTP ${res.status}.`);
  return extractUltimateGuitar(await res.text());
}

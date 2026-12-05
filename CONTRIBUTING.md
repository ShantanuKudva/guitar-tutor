# Contributing

Guitar Tutor is a personal, local app. Issues and pull requests are welcome if they keep it that way.

## Setup

You need Node 24 or later, npm, and Claude Code signed in with `claude login`. `ANTHROPIC_API_KEY` works as a fallback.

```sh
npm install
npm run dev
```

The app runs at http://localhost:3200. Your songs go in `data/`, which git ignores. To keep a separate set of songs while you develop, point `GT_DATA_DIR` at another folder:

```sh
GT_DATA_DIR=/tmp/gt-data npm run dev
```

Before opening a pull request, run:

```sh
npm test
npm run lint
npm run build
```

Run `npm run format` to apply Prettier, including Tailwind class sorting.

## Tests

Tests use Vitest with jsdom and Testing Library. They sit next to the code they test as `*.test.ts` or `*.test.tsx` under `src/`.

No test calls Claude. Mock the Agent SDK in any test that reaches it:

```ts
const queryMock = vi.fn();
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (...args: unknown[]) => queryMock(...args),
}));
```

Then have `queryMock` return an async generator that yields the SDK messages your test needs. `src/lib/tutor/agent.test.ts` and `src/lib/tutor/guard.test.ts` show the pattern.

Store tests set `GT_DATA_DIR` to a temp folder so they never touch your real `data/`.

## Code layout

- Only route handlers in `src/app/api/`, and server components that read songs, touch `data/` or call Claude. Browser code goes through those routes.
- All file access goes through `src/lib/song/store.ts`. All Claude calls go through `runAgent()` in `src/lib/tutor/agent.ts`.
- Every Agent SDK call sets `settingSources: []`, `permissionMode: "dontAsk"`, an explicit `tools` list and an explicit `allowedTools` list. Never give an agent Bash, Write or Edit.
- Every song read or write is validated with `SongSchema` from `src/lib/song/schema.ts`. Don't store derived values such as note names, chord lengths or tab text in `song.json`. Compute them in `src/lib/music/`.
- Prompts live in `src/lib/tutor/prompts.ts` and `src/lib/tutor/lesson.ts`, so the policy is in one place.
- Build screens against their locked mock in `catalogue/`. See [docs/design-catalogue.md](docs/design-catalogue.md).

## Copyright rule

The repo is public. Never commit tabs, lyrics, chord sheets or saved pages from other sites. That includes test fixtures, mocks, screenshots, seed songs and examples in docs.

- Fixtures must be synthetic. The Ultimate Guitar fixture in `src/lib/tutor/__fixtures__/` has the page structure the extractor reads, filled with made-up content.
- The only bundled song is "Capo Study No. 1", written for this project. New demo songs must be original too.
- `data/` and `catalogue/v0-inherited/` are git-ignored. Keep them that way.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add tap tempo to the transport
fix: keep the lyric line in view after seeking
docs: explain the slot rule
test: cover slides in the tab parser
chore: update dependencies
```

Keep each commit to one change.

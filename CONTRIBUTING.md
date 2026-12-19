# Contributing to slate

Issues and pull requests are welcome. For anything larger than a fix, open an issue first so we can agree on the
shape. [docs/SPEC.md](docs/SPEC.md) is the contract for behaviour; a change to behaviour updates it too.

## Setup

You need Node 22.13 or newer and pnpm 11 (the exact version is pinned in `package.json` as `packageManager`).

```sh
pnpm install
pnpm -r build                          # core, mcp, server, the UI, then the cli bundle
node packages/cli/dist/bin.js start    # UI, REST API and MCP at http://127.0.0.1:4848
```

Set `SLATE_HOME` (for example `SLATE_HOME=/tmp/slate-dev`) to keep development data away from your real board.

## Develop

```sh
pnpm dev          # server from source in watch mode on :4848, plus Vite with HMR on :5173
```

`pnpm dev` runs `slate start` through tsx (restarting on changes to core, mcp, server or cli) and the Vite dev
server, which proxies `/api`, `/events` and `/mcp` to port 4848. Use http://127.0.0.1:5173 while developing; port
4848 serves the last production build of the UI.

To use your build as the global `slate` (for `slate mcp` in Claude Code, or the service):

```sh
pnpm install:local    # builds, packs the cli package and installs the tarball globally
```

`slate mcp` is only a proxy to the running server, so a global install keeps working while the server itself runs
from source under `pnpm dev`. Run it again after changing the cli package. To try the package without touching your
global prefix, from `packages/cli`:

```sh
npm pack && npm i -g --prefix /tmp/slate-try ./slateboard-*.tgz && /tmp/slate-try/bin/slate --version
```

The UI's design tokens are generated from `docs/design/tokens.json` (Slate's names, resolved to Strata roles) into `packages/ui/src/styles/tokens.css` by
`packages/ui/scripts/tokens.mjs`, which runs before every UI dev, build and typecheck.

Strata, the design system, is vendored as a build in `packages/ui/src/vendor/strata`; do not edit it. To update it
from a Strata checkout, run `node packages/ui/scripts/vendor-strata.mjs <path>` and review the diff.

The plugin can be tried from a checkout with `claude --plugin-dir ./plugin`. Check it and the marketplace with
`claude plugin validate ./plugin` and `claude plugin validate .`.

## Tests

```sh
pnpm -r typecheck
pnpm -r test                                       # unit tests in every package (vitest)
pnpm -r build
cd packages/ui && npx playwright install chromium  # once
npx playwright test                                # end-to-end, in packages/ui, against the built cli
```

The end-to-end suite runs `packages/cli/dist` on a throwaway `SLATE_HOME` and a free port, so build first. CI
(`.github/workflows/ci.yml`) runs all four on every pull request.

This repository's own architecture docs live in `docs/architecture`. After changing sources, regenerate and check
them, and commit the result with your change:

```sh
pnpm --filter @slate/arch arch
pnpm --filter @slate/arch arch:check
```

## Style

- TypeScript, ESM, strict. No formatter: match the surrounding code, lines up to about 150 columns.
- Prose in docs and UI copy: plain, short sentences, sentence case, no emoji.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat(ui): …`, `fix(core): …`).

## Layout

```
packages/core     store, services, schemas, events, SQL migrations
packages/mcp      MCP tools, resources and prompts over core
packages/server   Hono app: REST /api, SSE /events, /mcp, static UI
packages/ui       React + Vite board UI, Playwright end-to-end tests
packages/arch     architecture fact extractor and views (bundled as slate arch)
packages/cli      the slate binary and the published package (esbuild bundle of everything above)
plugin/           the Claude Code plugin; .claude-plugin/marketplace.json lists it
```

## Releases

Releases are cut by pushing a `v<version>` tag; see [docs/RELEASE.md](docs/RELEASE.md).

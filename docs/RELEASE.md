# Releasing slate

slate ships as one npm package, `slateboard` (packages/cli), whose `slate` binary bundles the core, server,
MCP server and UI.

## A release

1. Raise `version` in `packages/cli/package.json` (and nothing else: the other packages are private).
2. Commit, merge to main.
3. Tag and push: `git tag v<version> && git push origin v<version>`.

`.github/workflows/release.yml` runs the CI gate, packs the package (prepack builds it and strips the
monorepo-only fields from the packed package.json), publishes it with npm trusted publishing, and makes a
GitHub release with the tarball. A pre-release (`0.2.0-beta.1`) goes under the `next` dist-tag once a stable
version exists. Re-running a release whose version npm already has skips the publish and redoes the GitHub
release.

## Set up once

- **The first version, by hand.** npm offers trusted publishing only for a package that exists, so the very
  first version is published from a logged-in machine: `npm login`, then `pnpm -r build`, and in
  `packages/cli` `npm pack` and `npm publish slateboard-<version>.tgz --access public`. Publish the
  tarball, as release.yml does: `npm publish` run on the directory drops the `slate` bin (npm 11 warns
  "bin[slate] … was invalid and removed") while prepack rewrites package.json. Check `npm view slateboard`.
- **Trusted publisher.** On npmjs.com: package `slateboard` → Settings → Trusted Publisher → GitHub Actions:
  user `amenophis1er`, repository `slate`, workflow filename `release.yml`, environment empty. Allow
  `npm publish`. No npm token is kept in the repository. (While the repository is private, npm makes no
  provenance statement for the package.)
- **Then lock it down.** Settings → Publishing access → "Require two-factor authentication and disallow
  tokens", so only the workflow can publish.

# Releasing slate

slate ships as one npm package, `slateboard` (packages/cli), whose `slate` binary bundles the core, server,
MCP server and UI. Releases are driven by tags and published from GitHub Actions with npm trusted publishing,
so no npm token is kept anywhere.

## A release

1. Raise `version` in `packages/cli/package.json` (and nothing else: the other packages are private). Raise the
   patch number (0.1.0 → 0.1.1) for every release, new features included. Raise the minor number (0.1.x → 0.2.0)
   only for a breaking change: a command, flag, API route or MCP tool removed or changed incompatibly, or data
   that an older version can no longer read.
2. Commit, merge to main.
3. Tag and push: `git tag v<version> && git push origin v<version>`.

`.github/workflows/release.yml` then:

- runs the CI gate (`ci.yml`: typecheck, unit tests, build, Playwright);
- checks that the tag matches the version in `packages/cli/package.json`;
- packs the package (prepack builds it and strips the monorepo-only fields from the packed package.json) and
  checks the packed manifest has no `workspace:` dependencies or devDependencies;
- installs the tarball the way people do, without the lockfile, and has it generate the views of a small project;
- publishes the tarball to npm with trusted publishing (OIDC);
- makes a GitHub release with the tarball attached.

A pre-release (`0.1.2-beta.1`) goes under the `next` dist-tag once a stable version exists. Re-running a
release whose version npm already has skips the publish and redoes the GitHub release.

Always publish the tarball, as the workflow does: `npm publish` run on the directory drops the `slate` bin
(npm 11 warns "bin[slate] … was invalid and removed") because prepack rewrites package.json.

## Set up once

These are done for `slateboard`; they are here for a fork or a new package.

- **First version, by hand.** npm offers trusted publishing only for a package that exists. From a logged-in
  machine: `pnpm -r build`, then in `packages/cli` `npm pack` and `npm publish slateboard-<version>.tgz --access public`.
- **Trusted publisher.** On npmjs.com: the package → Settings → Trusted Publisher → GitHub Actions: the
  repository's owner and name, workflow filename `release.yml`, environment empty.
- **Lock it down.** Settings → Publishing access → "Require two-factor authentication and disallow tokens", so
  only the workflow can publish.

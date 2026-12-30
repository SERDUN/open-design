# Baydyk fork workflow

This runbook lives in a standing draft pull request. Read and update it there.

## Branches and remotes

The fork follows the [PortaOne flutter-webrtc branch layout][example]. `main` follows the upstream
history and `baydyk` is the integration branch for our changes and builds.

| Name | Role |
| --- | --- |
| `origin` | `SERDUN/open-design`, our public GitHub fork |
| `upstream` | `nexu-io/open-design`, the original project |
| `main` | Upstream checkpoint, advanced by fast-forward |
| `baydyk` | Integration branch for fork-specific changes and release tags |
| `docs/baydyk-fork` | Standing draft runbook branch |

For a new checkout:

```bash
git clone --branch baydyk git@github.com:SERDUN/open-design.git
cd open-design
git remote add upstream https://github.com/nexu-io/open-design.git
```

## Upstream updates

When preparing an update, fetch both remotes and review changes since the last fork release. Update
`main` as a fast-forward, then integrate the reviewed upstream release tag into a branch based on
`origin/baydyk`. Open the integration PR against `baydyk` and run the relevant checks before
merging it. Stop if the mirror has diverged and inspect the branch histories before continuing.

```bash
git fetch origin
git fetch upstream --tags
git merge-base --is-ancestor origin/main upstream/main &&
  git push origin upstream/main:refs/heads/main
```

## Fork releases and installation

1. Choose a reviewed commit from `baydyk`. Check the tool versions in that checkout's `package.json`,
   install dependencies with `pnpm install --frozen-lockfile`, and follow the
   [macOS packaging guide](../tools/pack/README.md) to build the portable installer for the target
   architecture. The m5 uses macOS arm64. Use signing and notarization for a distributed Mac installer.
2. Test the installer with a separate profile. Publish the exact tested build on the
   [fork's GitHub Releases page][releases]. Use a fork tag such as `baydyk-v0.27.4-1` and record the
   fork commit, upstream version, architecture and SHA-256 checksum in the release notes.
3. Install from that releases page and verify the checksum before replacement. Back up the current
   app and workspace first using the [daemon data directory contract](../AGENTS.md#daemon-data-directory-contract)
   as the storage reference. After installation, check that the design catalog and projects open
   and that the configured agent works. Keep the known-good installer and backup for rollback.

Until a fork update feed is configured, install fork versions manually from GitHub Releases.
Workspace files, private assets, credentials and backups stay outside the public fork.

[example]: https://github.com/portaone/flutter-webrtc
[releases]: https://github.com/SERDUN/open-design/releases

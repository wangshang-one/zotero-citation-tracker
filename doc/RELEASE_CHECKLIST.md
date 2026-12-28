# Release checklist

Zotero Craft releases are immutable, tag-gated GitHub releases. Pushing a
matching `v*` tag is the publication trigger; ordinary pushes to `main` never
publish an XPI.

The repository and its releases are public, so Zotero's own updater reads the
update manifest and installs a new version on every computer that has the
plugin. A published release therefore reaches users without a further step. No
GitHub token may be embedded in the add-on or update URL.

## Version numbers run without gaps

Versions are three-part and carry no prerelease suffix: a fix increments the
last position, new behaviour increments the middle one and resets the last.
`1.0.0` is reserved for the first release that is no longer a preview; making the
repository public was no step of the version. Every published version is
exactly one step from the one before it. Nothing is skipped and nothing is
reserved.

A deliberate change of scheme is not a gap. `0.17.0-beta.14` to `0.18.0` ends
the beta line rather than skipping numbers, and the change is recorded in
`CHANGELOG.md`. What is forbidden is skipping numbers inside one scheme.

The published history violated this: `0.17.0-beta.6`, then `beta.10`, then
`beta.13`. The cause was not the tagging step. The version in `package.json`
was bumped inside ordinary feature commits, so numbers were spent on builds
that were never published; `beta.12` was written into `package.json` and never
tagged at all. A gap on the releases page is not cosmetic. It reads as a
withdrawn or failed build, and a tester who sees `beta.10` follow `beta.6` has
no way to tell whether three releases were pulled.

- `package.json` and `package-lock.json` change version only in a release
  preparation commit, whose subject is `release: prepare <version>`. A feature
  or fix commit never touches the version.
- Before writing the new number, inspect the repository's published versioned
  GitHub releases and verify the corresponding remote `v<version>` tag. Use the
  highest published version in the active version line as the baseline for the
  increment above. Exclude drafts, unpublished local tags and the moving
  `release` tag that hosts the update manifest. Neither tag creation order nor
  the current package version proves publication. If remote publication state
  cannot be verified, defer the version change rather than guessing. The repository was
  started anew on 2026-12-24: 0.20.1 is the last version published before that, and
  installed copies only take a higher number.
- A prepared, untagged version that fails its gates does not burn its number.
  Fix the problem on the same version and tag it once it passes. Pushing a tag
  starts publication; it does not prove that publication succeeded. Resolve any
  pushed version tag whose release is incomplete before preparing a later
  version; do not skip its number or move/delete its tag to hide the failure.
  Once a release is published, its version and assets must never be reused.
  Record fixes made before tagging in that prepared version's notes and refresh
  its validation, using ordinary fix commits without another version bump. Refresh remote tags
  first (`git fetch origin --tags`); a local `v<version>` tag conservatively closes
  this exception for new work even if it has not been pushed. Historical checks
  ending at or before the tag remain valid. Once tagged, record
  new fixes under `Unreleased`; do not delete or move tags to bypass the check.
- Every published version gets its own dated `CHANGELOG.md` section. This is now
  mechanical: `release.changelog` in `zotero-plugin.config.ts` reads the section
  for the version being released and fails the release when it is missing.

## Prepare the release commit

1. Review the checks applicable to the changed behavior and record actual
   results and untested scope. Use the
   [cross-device checklist](validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md) for optional
   hosted-sync acceptance; its unexecuted checks do not block a release.
2. Update the version in both `package.json` and `package-lock.json`, to the
   next version under the scheme and verified publication baseline above.
   This commit is the only place the version changes.
3. Move completed notes from `Unreleased` to a dated version section in
   `CHANGELOG.md`, including `Validation:` with actual results and untested
   scope. Collect them from the messages of the commits since the last tag
   (`git log <tag>..`), where the counts stand. Follow the [recording workflow](CHANGE_RECORDING_WORKFLOW.md). When
   extensive scope-specific evidence makes the section too long for a GitHub
   Release body, place `<!-- github-release-notes-end -->` after the current
   summary and validation. Older evidence remains below it in the same dated
   section; the public release uses only the preceding text. Check the excerpt
   before tagging rather than relying on silent truncation.
4. Run `npm run lint:check` and `npm run build` locally.
5. Compare the packages in the built scripts (the `// node_modules/` lines) and
   their versions with `addon/THIRD_PARTY_LICENSES.txt`; the build itself refuses a copied sign
   without a line there. Inspect the built XPI manifest and generated update manifest. Both
   reference `update.json`. There is no second feed. Run
   `npm run check:records -- --release`; stage the release records together
   with the version changes and use `release: prepare <version>` as the subject.
6. Commit and push the release preparation to `main`, then wait for the normal
   CI workflow to pass.

## Publish

Create an annotated tag whose value exactly matches the package version, with
a leading `v`, and push only that tag. In the template below, replace `<version>`
with the version from the release preparation commit:

```text
git tag -a v<version> -m "Release v<version>"
git push origin v<version>
```

The release workflow verifies the tag/version match and runs lint. It publishes only a
commit for which the CI workflow has passed on `main`, with the default test suite and the
tests of the tracker store in Zotero; it does not run them a second time. If CI had not
finished yet, run the workflow again afterwards. A production build follows, which fails
when its XPI lacks the store or the setup of the server; then the workflow publishes the
versioned XPI and refreshes the update manifest hosted by the `release` tag.
No additional repository secret is required; it uses GitHub's scoped workflow
token.

Both the workflow and `npm run release` check the dated release record before
publication. These checks require notes and validation, but cannot prove the
validation claims or the continuity of published version numbers.

## Verify the published release

1. Confirm the versioned GitHub release contains `zotero-craft.xpi`.
2. Confirm the `release`-tag asset `update.json` carries the same version,
   immutable XPI URL, hash, add-on ID, and Zotero compatibility range.
3. Download the XPI from GitHub rather than using the local build. Test a clean
   installation, Zotero restart, Citation Status and collection indicators,
   the Citations Center, and the paper/collection context menus.
4. Install the downloaded XPI over the preceding version and confirm existing
   data survives the upgrade. Then let a Zotero that has the preceding version
   find the new one through **Check for Updates**.
5. Append dated acceptance results to this version's changelog section, including
   checks not run and evidence links. Update delivery/next-action facts in the
   handoff and open acceptances in the roadmap. Preserve the original release-time evidence and package version.

## Failure and promotion policy

- Never replace an asset or reuse a version after a GitHub release has been
  published. Fix forward with a new version.
- Cross-device synchronization does not gate a release. It is opt-in and
  unconfigured by default: `supabaseProjectUrl`, `supabasePublishableKey` and
  `supabaseEmail` ship empty, so nothing runs until someone supplies their own
  Supabase project and signs in. An untested optional feature that cannot start
  on its own is something to describe accurately, not something to hold a
  release behind. The macOS rows of its checklist were never runnable here
  anyway: there is no macOS hardware.
- State maturity where it can be precise. Each version's `CHANGELOG.md` section
  carries a Validation record naming which gates passed and which remain
  open. This replaces the `beta` suffix, which could only say that something
  was unproven, never what.
- Keep `.env`, Zotero profiles, Supabase sessions, and local credentials out of
  release assets and commits.

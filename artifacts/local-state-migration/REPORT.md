# Local state migration candidate report

Date: 2026-09-07. Candidate: 0.17.0-beta.5.

## Implemented

- Production startup opens the local state runtime before monitoring and sync
  services. Disable/re-enable uses the owned lifecycle, and Zotero profile
  shutdown waits for accepted local transactions through an IOUtils blocker.
- The seven business-state values are stored as separately hashed files in an
  immutable generation. The pointer is committed last; current and previous
  verified generations are retained and older generations are pruned only
  after a successful pointer commit.
- First startup captures the exact seven legacy preference values, writes and
  verifies an independent raw migration backup, commits and reloads generation
  1, then clears only unchanged legacy user values. Interrupted cleanup is
  resumable and never reimports over an existing valid generation.
- All monitoring, citation, coverage, canonical, document ID, and logical-clock
  reads use the runtime snapshot. Business mutations are serialized before
  reading, and canonical/clock changes are prepared inside the same file
  transaction. Hosted apply plans carry a source-state token and reject stale
  application.
- No-change transactions write nothing. Each candidate is strictly validated
  in a production ChromeWorker, bounded by a 32 MiB allocation safety ceiling,
  and checked against native available disk space with a 64 MiB reserve.
  Migration budgets both the raw backup and first generation. The ceiling is
  not presented as a general performance guarantee.
- The seven preference defaults and the former canonical-to-preference startup
  recovery module are removed. Legacy preference access remains only in the
  one-time importer and the isolated test fallback. Production builds use
  syntax-level dead-code removal and then fail a bundle audit if the old
  preference verification or rollback path remains.
- A damaged or missing current pointer no longer silently restores the previous
  generation. Startup verifies the previous generation, keeps monitoring and
  synchronization stopped, and shows its revision and commit time. Only the
  explicit Restore Previous action permits pointer replacement and startup.

## Automated evidence

- `npm run verify`: passed, including 483 Zotero tests, lint, TypeScript, and
  the final production build.
- `npm run test:local-state-worker -- --exit-on-finish`: 1 passed; the isolated
  large-state real-disk worker run completed in 141.353 seconds with the 32 MiB
  safety ceiling in place.
- `npm run lint:check`: passed.
- `npm run export:local`: production build and TypeScript check passed.

Current local candidate:
`citation-tracker-0.17.0-beta.5-20260907-004141.xpi` (237,168 bytes),
SHA-256 `c798df30b413235a023b40d8dd7ae0c0c5950e473a0ab4a8e2158c4f7afa1bb1`.

Tests cover strict schemas, native IO, atomic pointer ordering, verification
failures, insufficient capacity, no-op writes, serialized concurrent actions,
stale revisions, two-generation pruning, damaged-pointer recovery, migration
source changes, interrupted legacy cleanup, worker protocol, and close waiting.

## Windows real-profile smoke evidence

The user installed beta.5 in the daily Windows 11 / Zotero 10.0.1 profile. The
reported startup, Zotero restart, and add-on disable/re-enable checks completed
without an observed Citation Tracker failure. The supplied post-startup Debug
Output no longer contains the former `_resetColumns / this.tree is undefined`,
generic `uncaught exception: undefined`, or oversized business-preference write
warnings. It still contains known host/deprecation diagnostics that were also
seen independently of this migration and do not show a local-state failure.

This records a user-observed Windows lifecycle smoke pass. A subsequent
read-only inspection of the same profile found revision 1, all seven current
generation components, and the independent migration backup. The current
generation and backup each passed their recorded byte-length and SHA-256
checks, and every current component matched its migration source byte for byte.
All seven legacy business preference user values were absent and the migration
marker was 1. No component contents, credentials, or citation records were
printed during this inspection.

Together these checks provide Windows evidence for startup, restart,
disable/re-enable, exact migration-source preservation, and legacy preference
cleanup. They do not prove macOS behavior or cross-device synchronization.

## External release gates

The Windows restart, disable/re-enable, migrated-file integrity, source-backup
equivalence, and old-preference cleanup checks now pass. The candidate still
requires a copied real beta.4 macOS profile and the documented Supabase
two-device matrix. These require the corresponding profiles, devices, and
account. Hosted synchronization must remain described as a preview until that
matrix passes.

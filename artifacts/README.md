# artifacts

The sections below distinguish test entries, manual benchmarks, design mockups and frozen
evidence. Read this before deleting, renaming or moving anything in them.

## Test entry directories: load-bearing

`zotero-plugin.config.ts` chooses the test entry directory from
`npm_lifecycle_event`, so each of these names is written in two places at once,
the config and the matching script in `package.json`:

| Directory             | Run by                             | Entry file                          |
| --------------------- | ---------------------------------- | ----------------------------------- |
| `local-state-stage-a` | `npm run test:local-state-storage` | `storageProbe.test.ts`              |
| `local-state-worker`  | `npm run test:local-state-worker`  | `workerProbe.test.ts`               |
| `status-centering`    | `npm run test:status-centering`    | `statusCenteringValidation.test.ts` |
| `relationship-native` | `npm run test:relationships`       | `relationships.test.ts`             |

Renaming or moving one of these does not fail. The lifecycle name simply stops
matching, the config falls through to the default `["test"]` entry, and the
suite you meant to run is silently replaced by the main one. The config also names these
scripts as tests that run without the tracker store.
Change the directory, the script name and the config together, or leave
all three alone.

The `status-centering` entry is retained for routing compatibility but explicitly
skipped: its ring-relative measurements are historical after unread text rendering.

These directories also hold evidence from the investigations that created them, so
finding a `REPORT.md` beside the test does not mean the directory is inert.
The [stage A report](local-state-stage-a/REPORT.md) and
[worker report](local-state-worker/REPORT.md) preserve historical measurements;
their opening notices point to current implementation and acceptance owners.
The reports and runnable tests have different lifecycles even in the same folder.
The [relationship window report](relationship-native/REPORT.md) records the native
Reference/Map startup and stale-reveal defects reproduced by its synthetic fixtures.
The [lifecycle and sizing record](relationship-native/ACCEPTANCE_20260922.md)
adds scoped service restart, pending-opening teardown and native SVG measurements;
it distinguishes those checks from full plugin and manual UI acceptance.
The runnable relationship suite also imports the
[actual add-on lifecycle fixture](../test/zzNativeLocalizationLifecycle.test.ts)
last, after private-facade window fixtures. Its test-mode disable/enable checks do
not establish production storage initialization or application cold restart.

`relationship-native/production-lifecycle.mjs` is a separate manual runner, not
part of `test:relationships` or CI. It installs the production XPI in a fresh
isolated profile and checks process restarts and same-version replacement.
The [production record](relationship-native/PRODUCTION_20260922.md) contains its
command, observed bootstrap defects and acceptance boundaries. Its helper
`production-bootstrap.js.txt` is generated into that isolated profile only.
The current runner additionally builds/opens the actual Zotero item popup and
checks the direct paper Map entry for valid and missing DOI. Invoke it as
`node artifacts/relationship-native/production-lifecycle.mjs "<Zotero executable>" [XPI path]`.
The optional path selects the exact local export; omission uses
`.scaffold/build/citation-tracker.xpi` from `npm run build`. Never run a build or
another native suite concurrently with this probe. Its existing frozen record
describes the earlier measured revision; later scoped validation belongs in the
changelog.

## Benchmarks: run by hand

`sync-monitor-performance` and `sync-worker-performance` each contain a
`worker.test.ts`, but no npm script points at either. They are driven
from the source-owned runners `node artifacts/sync-monitor-performance/run.mjs`
and `node artifacts/sync-worker-performance/run.mjs`, from the repository root.
Configure a disposable Zotero profile as in the development guide and run them
sequentially, never alongside a build. These promoted entry points were syntax
checked in the layout migration, not benchmark-executed; historical measurements
are not newly validated. They are not part of `npm test` or CI. The `results-*.json` beside each one records what a
particular run measured on a particular machine.

### Storage growth timing

Run `node artifacts/sync-storage-growth/run.mjs` from the repository root with
an isolated Zotero profile. It records three samples per large fixture with Zotero
version/platform through Zotero.debug; record hardware/load alongside the output.
Default tests retain fixture correctness without 2s/8s hardware-dependent gates.
This manual benchmark is not CI and was not rerun as a performance acceptance.

### Storage redesign, stage 0

`storage-redesign-stage0/run-local.mjs` measures a local SQLite store in an isolated
Zotero profile it creates and removes; `run-server-size.mjs` measures candidate server
tables in a local PostgreSQL cluster it creates and removes. Their [report](storage-redesign-stage0/REPORT.md)
holds the commands, the numbers and their limits. Neither is part of `npm test` or CI.

## Design mockups: review, not runtime evidence

`citation-map/reference-map-details.html` is an interactive fragment with synthetic
papers and simulated operations. It supports the
[Reference Center plan](../doc/plans/REFERENCE_CENTER_PLAN.md) and
[Map UI plan](../doc/plans/CITATION_MAP_UI_PLAN.md); those documents own requirements.
It makes no Zotero or network requests and is not packaged into the plugin.
Browser interaction checks do not establish native integration or performance.

`citation-map/renderer-probe.mjs` runs an explicit loopback-only synthetic probe
using the actual SVG renderer. Its [recorded observations](citation-map/RENDERER_PROBE_20260921.md)
distinguish DOM timings and keyboard checks from unrun native visual/interaction
acceptance. It is not part of the plugin or ordinary test commands.

## Frozen evidence: cited, not executed

The rest record one finished investigation each. They are kept because
the roadmap, earlier handoffs and the design documents cite them as the basis for a
decision, so deleting one removes the evidence under a conclusion that is still
in force. Each begins with a `README.md`, `FINDINGS.md` or `REVIEW.md`; some
keep the probe script that produced the numbers, which nothing runs
automatically.

- `local-state-migration`
- `remaining-issues`
- `startup-columns`, whose `ORIGINAL_OBSERVATION.md` sat loose in this
  directory until 2026-09-18
- `sync-reliability-review`
- `sync-stage01`
- `undefined-startup`

## Not an export directory

Local XPI exports belong in `.scaffold/build/`, as `AGENTS.md` requires, and no
alternate export directory may be created. An empty `artifacts/exports/` had
been left here and was removed on 2026-09-18.

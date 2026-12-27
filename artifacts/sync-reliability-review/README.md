# beta.13 reliability fixes

> Historical record of the snapshot synchronization through 0.21.0. The scripts and samples named here are in Git at e536656.

Automatic and Realtime status notifications isolate each observer, including
logging failures. Automatic start notification is inside the cleanup boundary.
An observer exception cannot leave the scheduler busy or interrupt subsequent
observers, catch-up or reconnect scheduling.

Each automatic run captures its scheduler lifecycle and hosted session guard.
It checks ownership after start notification and before publishing completion
or failure. Stale outcomes cannot write the success timestamp or recovery
state. Cleanup releases the existing running slot without starting overlapping
transactions; the existing handoff preserves a new timer or schedules a new
run if that timer already fired while old work was finishing. Merge, conflict
rules, batching, upload protocol and retry budgets are unchanged.

## Verification

- `node artifacts/sync-reliability-review/scheduler-regression.mjs`: 12 scenarios
  passed. Runs the complete current production scheduler and Realtime modules
  after TypeScript transpilation, with deterministic timer, session, network
  and preference doubles in a Node VM. Covers throwing observers/logging,
  stale success/failure after lifecycle and session changes, timer handoff,
  stop, reentrant restart, Realtime catch-up/reconnect, current failure recovery,
  and local requests during upload. No actual Supabase or user profile access.
- `npm run verify`: 541 isolated native Zotero tests, lint, TypeScript and
  production bundle audit passed on 2026-09-14. The native listener regression
  also injects observer and logger failures. Native suite counts do not include
  the 12 VM scenarios.
- The beta.13 XPI manifest and bundled fixes were inspected. Real-device
  beta.13 testing remains pending; no full cross-platform readiness claim.

The older `scheduler-probe.mjs` documents the beta.12 audit and requires that
version's source; use `scheduler-regression.mjs` for the current implementation.
Uncertain-write, crash/restart and extended dual-device failure matrices remain
separate validation work. These fixes do not claim to eliminate those gaps.

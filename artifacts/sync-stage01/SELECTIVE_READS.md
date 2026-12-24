# Referenced chunk reads (beta.10)

This stage changes only the hosted chunk-read scope and incomplete-read handling.
It preserves snapshot selection, strict chunk validation, local apply, merge
semantics, guarded uploads and confirmation. No database migration is needed.

## Read boundary

The transaction collects the union of chunk references from every validated
snapshot participating in the existing merge. Retained retired-device snapshots
still participate. Conflicting paper/count metadata for one hash is rejected.
The account and document identities are checked against the selected baseline.

The client accepts at most eight unique lowercase SHA-256 hashes per call and
queries the document and those hashes, with an explicit row limit. This uses
PostgREST's existing [filtering](https://docs.postgrest.org/en/stable/references/api/tables_views.html)
and [limit](https://docs.postgrest.org/en/v14/references/api/pagination_count.html)
API. Batches execute sequentially with the hosted cancellation guard around each
call. An empty reference set performs no HTTP chunk request.

Eight is a conservative initial batch size: at the existing 2 MiB chunk limit,
canonical text is at most 16 MiB per valid batch. Payload/text duplication,
response objects and worker copies add memory; this is not a process-memory or
wire-response limit. The existing text-size contract is checked before parsing
the text into another object. This stage adds no cache across attempts or runs
and no new aggregate/persistent capacity limit. Full-merge memory still grows
with the referenced data; large-scale storage remains a separate task.

Expected and returned hash sets must match exactly. Duplicate, unexpected,
wrong-document, wrong-account or wrong paper/count rows are rejected. Both
payload forms, canonical serialization, hash and structure checks remain.
There is no offset pagination that could skip a row while the table changes.

If a response is short, the outer transaction re-reads its entire remote
baseline once: maintenance may have removed an old snapshot and its chunks
between reads. If it remains incomplete, sync fails before local apply. It
never substitutes local chunks for missing remote references or treats a
truncated response as complete. Invalid content is not retried as missing data.

Only fetched, validated chunks count as observed server contents for this
attempt. Any outgoing chunk not observed is uploaded through the existing
idempotent guarded RPC, even if it might already exist as unreferenced history.
Snapshot write preconditions and reference-existence checks remain authoritative.

## Validation and measurement

`test/supabaseChunkReadV2.test.ts` covers full-versus-selective merge equivalence,
union deduplication, request filters, bounded sequential batches, empty reads,
missing/duplicate/unexpected/corrupt/oversized rows, invalid hash queries, and
account/reference metadata checks. Transaction tests cover retained retired
snapshots, cancellation between batches, bounded fresh-baseline recovery and
idempotent upload of chunks not observed in that fresh baseline.

The synthetic comparison contains 198 stored chunks and eight referenced chunks
across two overlapping snapshots. It requests eight rows in one batch and yields
the same complete merge result as the full 198-row input. This is a fixture-based
read-volume result, not a claim that the user's 198 blocks contain 190 obsolete
blocks or that end-to-end delay improved by a corresponding percentage.

The `remote-read` diagnostic now includes `referencedChunkCount` and
`chunkReadBatches`. The existing `chunkCount` is the number returned, and
`payloadCodeUnits` retains its UTF-16 definition. For the next device sample,
compare these counts, data-read/validation duration, worker duration and local
application timing with beta.9. If most blocks are referenced, sequential batches
may add round trips; report that outcome rather than claiming an automatic win.

The pre-change beta.9 package/source baseline is preserved under ignored
`.scaffold/baselines/sync-stage2-20260914-155045/`. Rollback changes code/package,
not user state. The local candidate is beta.10; actual two-device, failure and
macOS/Windows release gates remain open.

Final validation: `npm run verify` exited successfully with lint, 538 isolated
Zotero tests, TypeScript and the production audit. The beta.10 manifest/version,
permanent add-on ID and both worker assets were checked. No real Supabase data
was changed and neither daily profile was used for automated tests.

# Monitor-only merge latency

> Historical record of the snapshot synchronization through 0.21.0. The scripts and samples named here are in Git at e536656.

The user reports slower cross-device monitoring changes on two beta.7 devices.
This isolated benchmark compares the saved beta.7 merge worker with beta.8.
Both configurations retain separate storage and merge workers. Each input adds
one monitored target while keeping the original citation manifests unchanged.
Three samples per size ran in the scaffold Zotero profile on 2026-09-14.

| Relationships | Version | Merge median ms | Preparation median ms | Maximum timer interval median ms |
| ------------- | ------- | --------------- | --------------------- | -------------------------------- |
| 3,000         | beta.7  | 423             | 40                    | 22                               |
| 3,000         | beta.8  | 287             | 41                    | 20                               |
| 10,000        | beta.7  | 1,418           | 109                   | 36                               |
| 10,000        | beta.8  | 956             | 105                   | 23                               |

Merge includes worker startup and messaging. Preparation includes validation,
encoding and hashing but excludes disk commit. Network, automatic citation
checking, end-to-end delivery, retries and peak memory are not measured.
This proves reduced computation for unchanged citations, not the cause or
resolution of the reported two-device regression. Results are not directly
comparable to earlier sessions on a different machine load.

Reproduce with the saved beta.7 XPI's `content/scripts/sync-merge-worker.js`
extracted to `.scaffold/baselines/beta7-merge-worker.js`. Set
`ctx.test.entries = ["artifacts/sync-monitor-performance"]` and
`ctx.test.watch = false` after `Config.loadConfig()`, then run `new Test(ctx)`.
The output is `.scaffold/baselines/monitor-benchmark.json`.

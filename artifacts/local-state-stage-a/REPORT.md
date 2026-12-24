# 本地状态迁移：阶段 A 本机验证

> **历史证据（2026-09-19 补充指引）**：正文记录 2026-09-06 的运行基线、测量与当时的接入条件，不代表当前实现进度或现行发布门槛。
> 当前存储机制见[产品设计](../../doc/design/LOCAL_STATE_DESIGN.md#local-state-storage-runtime)，工程进度见[交接文档](../../CODEX_HANDOFF.md)，待验证场景见[迁移验收矩阵](../../doc/plans/LOCAL_STATE_STORAGE_MIGRATION_PLAN.md#9-验收矩阵)。
> 本报告正文保持不变；同目录测试仍是有效测试入口，使用方式见[证据目录说明](../README.md#test-entry-directories-load-bearing)，不得因报告归档而删除或移动测试。

日期：2026-09-06。运行基线：0.17.0-beta.4。
本轮只增加隔离探针、代码清单和测试入口，未切换业务存储、迁移日常 profile 或连接生产 Supabase。

## 结论与接入条件

文件存储方向可行，但不能直接把现有同步计算包在 async 函数里上线。
真实测试发现原生备份选项的失败行为和全量校验阻塞，两者都需要在接入前处理。
本报告完成阶段 A 的 Windows 本机调查；不是整个迁移完成或跨平台通过的结论。
后续异步 worker、20 次独立进程采样及内存峰值发现见 [worker 报告](../local-state-worker/REPORT.md)。
Zotero 7/其他支持版本、macOS、真正的冷启动和精确内存峰值仍待验证。

## 可复现方法与证据

```powershell
node artifacts/local-state-stage-a/inventory.mjs
npm.cmd run test:local-state-storage -- --exit-on-finish
node artifacts/local-state-stage-a/collect.mjs
npm.cmd run export:local
```

专用命令与默认测试、已暂缓的像素居中审计互相独立。scaffold 每次清空自己的测试 profile；
退出证据须在下次测试前收集。最后恢复生产构建，不能把 test 模式构建当作安装包。
不要并发启动两个使用同一测试 profile 的探针。
探针在写入前验证路径必须是 `.scaffold/test/profile`，只写合成状态和专用人工 preference。

- [inventory.json](inventory.json)：AST 枚举、源码位置和文件 hash；17 个文件中有七项状态名称，177 个语法引用。
  另列 175 个候选调用及 6 个 adapter 属性。这些包括纯类型、无关 preference 和同名业务属性，不能当成 175 个实际写入口。
- [storageProbe.test.ts](storageProbe.test.ts)：可重跑的原生探针。
- [native-evidence.json](native-evidence.json)：逐次原始测量、API 检查、原文件/备份状态、no-op 调用和标记刷盘。
- [summary.json](summary.json)：参考机器、p50/p95 及匹配本次 run ID 的退出文件证据。

环境：Windows 11 26200 x64，Zotero 10.0.1，Gecko 140.14.0，i7-14650HX，约 15.64 GiB RAM。
样本为 6,000 / 30,000 / 146,000 条合成引用，包含七项状态、中文标签和合法 canonical v2 chunk/hash，
不使用无意义的大字符串代替业务数据。运行时调用现有本地引用/监控解析器和 canonical 校验器。
测量容器为七项字符串 payload，尚不包含最终存储 envelope；真正接入必须重新测量完整服务。

每档五次；此处 p95 实际取五个样本的最大值，不能用作稳定的长期分位数估计。
顺序运行没有隔离操作系统缓存、JIT、GC 和其他进程负载，保留原始结果供比较。
`reloadValidateMs` 是文件读取加解析验证，不是真正清空 OS 缓存后的冷启动。
RSS 是 Zotero 进程在阶段边界的采样值，不是插件独占内存或精确分配峰值。

最终一次完整探针的结果如下，单位为毫秒（p95 为本次五次采样最大值）：

| 实际 payload | 同步计算造成的事件循环延迟 p95 | 全周期 p50 / p95 | 文件写入并 flush p95 | 重新读取与验证 p95 |
| ------------ | ------------------------------ | ---------------- | -------------------- | ------------------ |
| 1.06 MiB     | 95                             | 136 / 157        | 4                    | 62                 |
| 5.37 MiB     | 404                            | 646 / 667        | 8                    | 299                |
| 26.45 MiB    | 2,119                          | 3,250 / 3,466    | 46                   | 1,488              |

全周期包含序列化、JS hash、本地/canonical 校验、备份及读回验证，尚未计入生产事务的全部业务处理。
同机前一次探索运行的延迟更高，说明需要更多样本和受控负载；不会选择较快的一次来宣称稳定达标。
最终样本中 26.45 MiB 外层 hash 的 JS 实现 p95 为 594 ms，原生异步 digest 为 40 ms，结果字节一致。
这提供了优化方向，但 canonical 校验本身 p95 仍约 1,459 ms，不能仅替换一个 hash 就完成性能修复。

最终专用探针 2 项通过；`npm run build`（含 TypeScript）及 `npm run lint:check` 通过。
默认产品套件本轮未重跑，生产源码未改；默认测试入口与像素居中审计入口保持各自独立。
测试后已恢复 production 构建，未发布或安装迁移版本。

## 原生保存与退出发现

1. **大于 1 MiB 的真实文件读写成功。** 最大样本约 26.45 MiB，多次写入、flush、读回及 hash 比较成功。
   这解决存储介质上限问题，不证明未来业务提交不会卡顿。
2. **不要把 `backupFile` 当作“保留原主文件”的保证。** 人工让临时路径被目录占用后，
   `writeUTF8` 报 `NotAllowedError`，主文件不存在，备份存在且保留原内容。
   因此先独立提交并验证上一代备份，再只用 `tmpPath` 替换主文件；还需测试后一种路径的全部故障点。
3. **退出 blocker 确实执行了异步写入。** `IOUtils.profileBeforeChange.addBlocker/removeBlocker` 可用，
   移除返回 true；正常测试退出时 callback 写出的文件包含匹配的 run ID。
   这验证了本机退出阶段可执行原生文件操作，不代表生产者停止、事务队列排空及强杀恢复已经实现。
4. **`savePrefFile(null)` 返回不等于已经落盘。** 首次人工 key 实验在调用返回后读取测试 `prefs.js`，
   旧文件尚未包含该 key，推翻了同步刷盘假设。修订探针记录即时结果并有界观察最终保存/清除，
   只写隔离人工 key，不输出整个 preferences 文件。迁移不能依赖此调用建立跨介质提交顺序：
   验证过的主文件和 IOUtils 写入的迁移凭据才是权威，小型 preference 标记只是提示。
   七项业务 preference 清除中断、完整迁移后重启仍属于后续测试。
5. **无变化同步仍有应用开销。** 对七项完全相同的状态调用实际 `applySyncImportPreviewV2`，
   测得 adapter write 调用 7 次、refresh 1 次。未据此推断原生实际写磁盘 7 次。

第一版故障探针曾使用不存在的临时父目录，但原生 IO 自动建目录，未按预期报错；
该次探针失败是测试假设错误。修正为目录占用后才取得上述故障证据，没有修改产品来绕过断言。
标记实验最初的“返回即已保存”断言也失败，已据此修正迁移契约，而不是给运行代码增加固定等待时间。

## 读写入口人工核对

| 入口                                                          | 现有行为                                                                      | 接入要求                                                           |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `citationState.ts` 的 `recordCitationChecks` 和三种 mark-read | 读 preference，计算本地/canonical 后同步提交                                  | 队列内读最新状态；Promise 成功后返回统计和通知                     |
| `citationCoverageState.ts` 的 `writeRecord`                   | 同步提交后发布模块缓存                                                        | 异步提交确认后发布，失败保持旧缓存                                 |
| `monitoringState.ts` 的批量添加/停止/删除                     | 多数外层已 async，内部提交仍同步，缓存先后有明确依赖                          | 不仅加 await；整个读改写、canonical stamp 和缓存发布必须在统一边界 |
| `syncStateTransaction.ts`                                     | `getPref/setPref` adapter，多键写及逆序回滚                                   | 删除运行时 preference adapter，由文件事务服务接管                  |
| `syncApplyV2.ts`                                              | 七项全写，refresh 失败也回滚                                                  | revision 检查、no-op 过滤；落盘后的 UI 失败不能回滚数据            |
| `syncCanonicalStateV2.ts`                                     | 读 canonical 时 observe clock；prepare 时先持久化 next sequence，再全量重分块 | 读取纯化，时钟与业务同一事务；没有修改不得制造新 stamp             |
| `syncLogicalClock.ts`                                         | 初始化可清零损坏时钟；observe/next 独立写 preference                          | 迁移之前禁止修复；正常初始化和分配纳入事务，失败不退回零           |
| `syncExportV2.ts`、`syncImportV2.ts`                          | preview 间接建立 document ID、推进时钟                                        | 区分显式初始化与纯预览；导出不得偷偷改变状态                       |
| `localStateRecoveryV2.ts`                                     | 启动时从 canonical 修复部分 preferences                                       | 删除旧运行恢复路径，采用新服务统一验证/恢复                        |
| `supabaseSyncTransactionV2.ts`、`syncDeveloperImport.ts`      | 网络等待前后用整份字符串 token，随后 apply                                    | 网络外等待；队列内校验 revision；新本地修改不能被过期 plan 覆盖    |
| `doi.ts`                                                      | 覆盖记录与 citation batch 的返回值被同步使用                                  | await 后才记录成功、更新结果与通知                                 |
| `citationCenterView.ts`、`resultsDialog.ts`                   | mark-read callback 不返回 Promise，`markAllSelectedPaper` 推断为 void         | 全链路返回/等待 Promise，按原生 UI 规则显示失败和进行状态          |
| `preferenceSyncPresentation.ts`                               | 直接读取 canonical preference 做指标                                          | 改读缓存；分开本地文件/备份和云端 envelope/chunk 指标              |

`syncApply.ts` 是仍被 v2 使用的纯状态规划，不是应该按文件名删除的 v1 同步 writer。
`collectionTreeCitationIndex.ts` 等命中的 `monitoredPapers` 是计数属性，不能机械替换为存储访问。
菜单和原生列渲染仍必须同步读取内存缓存，不允许为迁移把每个渲染变成异步磁盘读取。

### 新发现：更早版本的迁移入口

`initializeMonitoringState()` 还会调用 `migrateAndClearInvalidSyncedState()`，读取历史 0.11 的
`Zotero.SyncedSettings` 自定义 `citationTrackerMonitoring`，合入 preference 后清除旧记录。
只迁移七个 preferences 然后保留这个调用，会在新存储启用后重新写回旧后端。

处理决定：该历史识别移入一次性 importer 的前置检查；已完成 `monitoringMigrationVersion=1`
的 beta.4 用户无需重做。存在旧记录的用户须将原始记录一起备份，并在新文件验证成功后才使用
现有受支持的 SyncedSettings API 清理；不得直接编辑数据库。
若不能验证历史格式的无损转换，应暂停迁移并保留数据，不能绕过后自动启动空状态。
该入口与 shared-file v1 同步无关，不允许因此恢复旧同步协议。

`cleanupObsoleteRuntimePreferences()` 还含历史设备 ID 轮换：迁移不能让已完成轮换的 beta.4 用户重新轮换，
也不能把未完成旧升级的设备当作已验证身份。必须先读取版本与身份，明确前置升级顺序，再清理旧标记。

## 冻结的接入契约与下一步性能门槛

- 状态服务公开不可变快照；七项内容与逻辑时钟一起提交。纯 mutator 不做网络请求，队列内读取当前 revision。
- checksum 覆盖确定序列化的整个 envelope（包括格式、版本、revision、迁移摘要及 payload，排除 checksum 自身），
  不能只校验 payload 而让用于恢复判断的 revision 不受完整性检查。
- `unopened → opening → ready → closing → closed`；任何无法确认磁盘状态的错误进入 `recovery-required`，
  保留最后已确认的只读快照，拒绝新修改和同步上传；重新恢复由显式流程进入 ready。
- 迁移主文件/凭据/标记/旧值删除不是一个跨介质原子操作，必须通过幂等状态机恢复每个中断点。
  存在可信新主文件时不再次导入旧值；无法确认迁移完整时不清理输入。
  小型 preference 标记允许延迟出现，不作为提交凭据；缺少主文件但存在备份、迁移目录或任一标记时都进入恢复。
- 队列关闭先拒绝新提交，再等已接受提交；退出等待不能依赖会先被关闭的窗口 timer，也不能在关闭时重新发起网络请求。
- 不使用现有 `getPref` 函数藏一个异步文件后端，不保留 dual-write，不在准备 canonical 时提前写时钟。

接入前性能目标（后续至少 20 次有效样本，保存原始数据，不通过就继续优化）：

| 指标                                         | 约 1 MiB | 约 5 MiB   | 约 25 MiB 压力样本 |
| -------------------------------------------- | -------- | ---------- | ------------------ |
| 单次最长主线程连续任务                       | ≤ 100 ms | ≤ 100 ms   | ≤ 100 ms           |
| 单个事务落盘并验证 p95                       | ≤ 500 ms | ≤ 1,500 ms | ≤ 5,000 ms         |
| 初始化读取与验证 p95（不含 Zotero 本身启动） | ≤ 500 ms | ≤ 1,000 ms | ≤ 5,000 ms         |
| 无变化提交的状态文件写入                     | 0        | 0          | 0                  |

当前原型的同步阻塞不合格，因此不能原样进入生产接入阶段。
优先验证原生异步 SHA-256 对外层校验的替代，以及 worker 内完整 canonical 验证/序列化；
如果采用分段工作，必须让出事件循环并保持版本一致性。仅替换外层 hash 不能消除 chunk 校验和 JSON 工作的阻塞。
任何 worker 或增量校验优化都必须与现有 v2 的字节/hash、严格校验和合并输出一致，不能放松验证换速度。
大样本内存需单独隔离进程测量 worker 复制与 GC，当前约 1 GiB 的进程采样不能用作插件内存预算。
本轮确认 26.45 MiB 可写，不因此宣布最终支持上限；本地硬容量和峰值内存预算尚未冻结，属于阶段 A 剩余门槛。
下一步可以在隔离实现中完成这些验证；正式接入之前必须补齐，不能将本报告视为阶段 C 的通过许可。

## 原生参考与验证边界

[Zotero 7 源码](https://github.com/zotero/zotero/blob/7.0/chrome/content/zotero/xpcom/zotero.js)
和 [当前 Zotero 源码](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/zotero.js)
均将 shutdown listener 的返回值收集后等待，但没有配套的公开 remove listener 方法。
因此不能在每次启用时不断添加不可移除闭包；本机可移除的原生 blocker 是后续实现的验证方向。
插件自己的 `bootstrap.js` 在 APP_SHUTDOWN 直接返回，这个边界必须单独覆盖。
在线源码只是参考；本报告运行验证只覆盖上述 Windows Zotero 10.0.1。

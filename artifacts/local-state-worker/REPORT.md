# 本地状态迁移：worker 与内存验证

> **历史证据（2026-09-19 补充指引）**：正文中的“生产存储尚未切换”“阶段 C 未完成”等描述属于 2026-09-06 基线，不是当前待办或发布门槛。
> 当前存储机制见[产品设计](../../doc/design/LOCAL_STATE_DESIGN.md#local-state-storage-runtime)，工程进度见[交接文档](../../CODEX_HANDOFF.md)，待验证场景见[迁移验收矩阵](../../doc/plans/LOCAL_STATE_STORAGE_MIGRATION_PLAN.md#9-验收矩阵)。
> 保留原始测量及正文。同目录的 worker 测试仍在使用，使用方式见[证据目录说明](../README.md#test-entry-directories-load-bearing)；历史报告不意味着测试程序已停用。

日期：2026-09-06。基线：0.17.0-beta.4。生产存储尚未切换。

## 本轮决定

后续独立存储核心采用离开主线程的严格校验/序列化方向，并用原生异步 SHA-256 计算外层完整性校验。
磁盘文件采用独立刷新备份、同目录临时文件替换和读回验证；不恢复旧 preferences 写入。
只有经过验证的已知代才可省略重复的业务解析，重启、外部导入及未知代必须完整验证。
早期结果来自可重跑的隔离原型。此后已将同一边界落实为生产构建中的 worker，并实现严格分代 schema、原生 IO、串行事务 store、no-op 过滤和一次性迁移器；这些模块已有隔离测试，但尚未连接启动及业务调用链，因此还不是可以安装验证真实迁移的版本。

## 当前实现状态

堆分配归因表明，26.45 MiB 压力样本的旧双重编码 envelope 带来约 882 MiB 的瞬时堆增长；直接验证七项原始 payload 的完整路径约增加 122 MiB。证据见 [attribution-summary.json](attribution-summary.json)。这说明异常放大的主要来源是把七项大字符串再次嵌进单个 JSON envelope，而不是严格业务校验本身。

随后采用七个原始组件文件、manifest 和最后提交的 `current.json` 指针。单次探索性分代结果为：1.06 MiB 保存/加载 98/85 ms，5.37 MiB 为 368/293 ms，26.45 MiB 为 2,186/1,921 ms；最大事件循环额外延迟 66 ms，大样本堆增长约 204 MiB、unique resident 增长约 311 MiB。见 [generation-layout-summary.json](generation-layout-summary.json)。这些是每档独立进程的一次探索结果，不是重复 p95，也不代替故障和生命周期验收。

生产 worker 使用严格消息 schema、可转移组件缓冲、SHA-256、跨组件校验以及分阶段加载会话。生产构建会生成 `content/scripts/local-state-worker.js`；测试复制该构建产物到同 chrome principal 的隔离测试资源后，执行真实分代发布、指针读取和 worker 重载。迁移器在发布并精确重载首代后才逐项清理完全匹配的旧 user preference；输入并发变化、损坏的既有指针和清理中断均保持失败关闭或可重试。

仍未完成的是阶段 C：所有业务读写改用进程级 store、逻辑时钟与 canonical 同代提交、启动/退出接线、旧 preference 路径删除，以及完整故障、重复性能、真实 profile 和跨设备矩阵。当前用户数据没有被迁移或清除。

## 验证内容

worker 直接打包项目的 `parseSyncBundleV2`、`serializeSyncBundleV2`、本地引用和监控解析器，
没有另写一个较宽松的 canonical 校验器。外层 SHA-256 换用原生 digest，v2 chunk/hash 算法保持原样。

七组主线程/worker 对照包括：合法 canonical、截断 JSON、未知字段、缺失 chunk、错误 chunk hash、
落后的逻辑时钟和无效 UUID。合法输出逐字节比较序列化结果与 hash；拒绝结果比较错误名称和消息，全部一致。
这七组是代表性对照，不代替已有完整 v2 测试套件。

优化通道现在验证九种拒绝：错误 expected hash、尾部空白、尾部非法字节、截断文件、保留原 checksum 但改变 payload、
被篡改的 revision、自行重算 checksum 的未知代、已经被验证缓存移除的旧代、缓存清空后的旧代。
另外确认完全相同的字节通过验证并返回正确 revision。每次读取仍重新计算完整性 hash，
并匹配已验证来源，不能凭文件自带 checksum 信任内容。
ArrayBuffer 的发送方在传输后 byteLength 为零，确认使用所有权转移。

worker 必须作为 chrome 资源加载。本机直接用 file URL 的探针失败，改为隔离测试插件的 chrome 资源后成功；
没有修改 Zotero 权限、绕过安全检查或安装外部资源。
参考 [Mozilla 前端性能指南](https://firefox-source-docs.mozilla.org/performance/bestpractices.html)
及 [Worker postMessage 的 transfer 说明](https://developer.mozilla.org/en-US/docs/Web/API/Worker/postMessage)。

## 历次方案与原始证据

第一轮将所有读取都做完整校验，保留在
[full-validation-baseline.json](full-validation-baseline.json) 和
[full-validation-summary.json](full-validation-summary.json)。
约 26.45 MiB 样本保存周期 p95 为 12,287 ms，虽然事件循环响应改善，但超过既定 5,000 ms 保存预算。
因此没有把“worker 已经运行”当作性能通过。

第二轮做两项优化：原生异步外层 hash；针对已在当前 worker 中验证的两代状态采用 checksum 读回，
避免同一代重复解析所有业务对象。每次新候选仍完整验证；模拟重启重新读取仍走完整验证。
备份独立写入并 flush、备份读回、主文件写入并 flush、主文件读回均保留。

当前证据：

- [summary.json](summary.json)：三次独立 Zotero 进程的汇总，每档 20 次；
- [native-evidence.json](native-evidence.json)：合并后的原始样本与运行标识；
- `native-evidence-6.json`、`native-evidence-30.json`、`native-evidence-146.json`：各次进程记录；
- [preliminary-146.json](preliminary-146.json)：追加内存阶段测量前的第一次大样本结果，保留以防选择性报告。
- [json-readback-baseline.json](json-readback-baseline.json) 与 [json-readback-summary.json](json-readback-summary.json)：第二轮的原始记录与统计；
- [byte-readback-baseline.json](byte-readback-baseline.json) 与 [byte-readback-summary.json](byte-readback-summary.json)：仅优化字节回读、尚未优化解析器的对照。

同一参考机器：Windows 11 26200 x64、Zotero 10.0.1 / Gecko 140.14.0、i7-14650HX、约 15.64 GiB RAM。
每档重新启动隔离 Zotero 进程，减少上一档对象/JIT/GC 对下一档的污染；仍不能消除系统负载和缓存影响。
最终数值由 collector 从原始样本计算，20 次的 p95 取排序后的第 19 项。

第二轮（JSON 读回）基线：

| payload   | 保存周期 p95 | 重新读取并完整验证 p95 | 最大计时器额外延迟 |
| --------- | ------------ | ---------------------- | ------------------ |
| 1.06 MiB  | 113 ms       | 91 ms                  | 68 ms              |
| 5.37 MiB  | 606 ms       | 495 ms                 | 49 ms              |
| 26.45 MiB | 3,434 ms     | 2,361 ms               | 62 ms              |

这些计时指标达到阶段 A 的相应目标，但不构成整个存储迁移的通过结论。
大样本第一次优化采样进程 RSS 峰值约 1,939 MiB；追加阶段采样的另一个独立进程为约 1,646 MiB。
后者 fixture 构造峰值约 1,089 MiB、初始文件约 1,188 MiB、保存约 1,646 MiB、重新加载约 1,634 MiB。
所以内存峰值不能全部归因于 fixture 构造。进程起始约 465 MiB，这次最高增加约 1,181 MiB。
这只是 RSS 观测，不能据此判定内存泄漏；也不能据较低的周期结束采样忽略瞬时峰值。
采样器对总峰值和阶段峰值分别读取 resident，因此可能存在很小的读数差异。

**接入仍未放行：内存预算尚未冻结。** 后续需继续测量 worker 中整份 JSON 解析、规范化对象和中间缓冲的重复分配，
以及让 worker 持有已解析状态、仅更新受影响的块的方案；未知输入依然完整验证。
不强制 GC 来制造漂亮的性能结果，不降低严格验证要求，也不据 26.45 MiB 可写就确定最终容量上限。

## 本轮追加：字节回读与解析对象所有权

先单独替换已知代的读回通道：对完整验证后生成的文件字节计算原生 SHA-256，
读回时直接核对同一份字节的摘要，无需再次解码、解析七项字符串和序列化外层 envelope。
当前文件、独立备份、新文件三次读回检查均保留，未知文件的完整验证也保留。
仅此改动后的大样本保存 p95 为 2,720 ms，进程峰值 1,495 MiB；原始对照见 byte-readback 文件。

随后调整 `syncBundleV2.ts`：只有 `JSON.parse` 内部新建的私有 chunk 表可以逐块被验证后的对象替换。
循环只保留 key 数组，避免 `Object.entries` 数组继续引用全部旧 chunk。
公开的 `validateSyncBundleV2(object)` 仍返回独立规范化对象，不修改调用方状态；
哈希、字段、引用、谱系、计数、重复 work 和时钟检查均保留。
新增默认测试覆盖深冻结输入、失败中途不修改原状态，以及规范化后的输出一致。
worker 的七组对照使用原来的非消费解析路径作为参照，比较成功输出及失败结果。

当前三个独立进程的结果（每档 20 次，保留异常，不用复测覆盖）：

| payload   | 保存 p95 | 完整加载 p95 | 最大计时器额外延迟 | 进程 RSS 峰值 |
| --------- | -------- | ------------ | ------------------ | ------------- |
| 1.06 MiB  | 138 ms   | 114 ms       | **572 ms**         | 660 MiB       |
| 5.37 MiB  | 515 ms   | 457 ms       | 64 ms              | 785 MiB       |
| 26.45 MiB | 2,810 ms | 2,495 ms     | 40 ms              | 1,601 MiB     |

大样本初始约 470 MiB，最高增加约 1,132 MiB；保存阶段峰值 1,439 MiB，完整加载阶段 1,601 MiB。
这一轮**没有证明解析对象所有权调整能降低进程 RSS 峰值**。该调整缩短原始 chunk 的强引用存活时间，
但 GC 时机、运行负载和分配器保留内存仍影响 RSS，不能把源码层面的生命周期改善当作内存验收通过。

小样本的独立复测见 [owned-parser-repeat-6.json](owned-parser-repeat-6.json)：
保存 p95 81 ms、完整加载 p95 90 ms、最大计时器额外延迟 21 ms、进程峰值 676 MiB。
首轮记录另存 [owned-parser-first-6.json](owned-parser-first-6.json)，也仍包含在 summary 中。
复测未重现 572 ms 异常，但没有取得足够证据归因于系统负载、GC 或插件，不能据此删除异常或宣称严格响应门槛通过。
collector 明确记录超限样本和未完成的内存/主线程验证；Mocha 探针通过表示断言通过，不表示整个性能门槛通过。

后续的堆归因已经完成并记录在本报告开头；它支持取消双重编码 envelope、改用原始组件分代的决定。最终预算仍需对生产分代布局做重复采样，并完成异常、启动/退出和真实 profile 验证后才能冻结。

## 测量范围与限制

每个周期：worker 完整验证候选并序列化 → 检查上一代 → 写入和检查备份 → 写主文件并读回检查。
额外记录重新读取后的完整解析时间。循环通过递增人工 revision 强制写入，是保存成本探针；
生产环境相同业务状态应走 no-op，本轮没有假装已经实现该过滤。

计时器每 10 ms 采样，记录额外调度延迟，是事件循环响应指标，不是浏览器精确的长任务分析。
RSS 同时采样整个 Zotero 进程；它包括测试页面、Zotero、worker、JIT 和 GC，不能称为插件独占内存。
阶段峰值用于区分 fixture 构造、初始文件、提交和重新加载，仍可能错过短于采样周期的峰值。
样本为七项字符串 payload 加简化 envelope，不包含最终 schema 全部元数据和验证。

原型在 worker 内持有合成 payload，尚未包括：

- 真实条目到 portable target 的解析，以及完整业务修改/重新分块；
- 给主线程 UI 索引和同步调用者提供快照时的传输、解析和内存；
- 严格本地 envelope schema、覆盖状态/时钟的全面交叉验证及迁移输入冲突处理；
- 并发事务队列、取消/关闭、worker 崩溃后的拒绝与恢复、原生退出等待；
- no-op、迁移断点、磁盘满、真正清空 OS 缓存后的启动和 macOS / Zotero 7 实机。

因此即使本轮计时达到阶段 A 目标，也不能替代生产接入验收或冻结最终容量上限。
不得把 25 MiB 取作本地硬上限；它是本次压力样本档位，与云端限制用途不同。

## 接入独立存储核心时的约束

1. 一个进程级串行服务拥有 worker 和文件 IO；Zotero/UI 操作留在主线程，只发送经过约束的数据消息。
   不在主线程重新构造整份 canonical 再交给 worker，否则会重新引入阻塞。
2. Promise 失败、worker 错误和终止必须拒绝全部对应请求；不得留下等待中的保存，也不得在磁盘确认前报告成功。
3. 完整 schema 和业务验证先于代缓存登记。已提交代和待提交代分别管理；
   不能直接照搬探针“最近两次 prepare”的窗口，让失败候选挤掉当前已提交代。
4. 校验加速只接受可信已验证 hash；缓存丢失后重新完整验证，不从 preferences 回退。
   当前原型为每个已验证候选记录原始文件字节的 SHA-256；读回直接比对该摘要，避免整文件重复解码和 JSON 解析。
   摘要只保存在进程内，不改变 envelope 的 checksum 格式或 canonical v2 字节格式。
5. 迁移原始备份、上一代备份和当前状态分别保存。未知格式、损坏文件、来源冲突继续阻止写入及上传。
6. 完整服务需重新测量主线程索引/传输、内存峰值、无变化写入和容量预算；探针通过不能跳过这些要求。

## 重跑方法

一次进程运行全部三档：

```powershell
npm.cmd run test:local-state-worker -- --exit-on-finish
node artifacts/local-state-worker/collect.mjs
npm.cmd run build
```

独立进程采样使用 `CITATION_TRACKER_WORKER_PAPERS`，仅接受 6、30、146。
每次运行后，在下一次 scaffold 清理测试 profile 前复制证据：

```powershell
try {
  foreach ($probePapers in @(6, 30, 146)) {
    $env:CITATION_TRACKER_WORKER_PAPERS = [string]$probePapers
    npm.cmd run test:local-state-worker -- --exit-on-finish
    if ($LASTEXITCODE -ne 0) { throw "Worker probe failed" }
    Copy-Item -LiteralPath '.scaffold/local-state-worker-evidence.json' -Destination "artifacts/local-state-worker/native-evidence-$probePapers.json"
  }
} finally {
  Remove-Item Env:CITATION_TRACKER_WORKER_PAPERS -ErrorAction SilentlyContinue
}
node artifacts/local-state-worker/collect.mjs --isolated
npm.cmd run build
```

设置 `CITATION_TRACKER_WORKER_BASELINE=1` 可重跑全量读回校验与同步外层 hash 对照，运行后清除该环境变量。
设置 `CITATION_TRACKER_WORKER_READBACK=json` 可重跑第二轮 JSON 读回方式；结束后同样清除该环境变量。
以上对照使用当前解析器；优化前解析器的历史结果保存在 baseline 文件中。
当前独立进程 collector 还检查 worker 源码 hash、Zotero/Gecko 版本和解析方式一致，拒绝混合实验结果。
早期 probe worker 仅构建到 `.scaffold`；当前严格生产 worker 另由正式构建生成到 XPI 的 `content/scripts/local-state-worker.js`。默认产品测试和已暂缓的像素居中审计入口保持独立。

早期完整对照一轮通过；第二轮的三个独立进程及大样本追加分阶段内存采样通过。
本轮仅字节回读和进一步优化解析器后，各运行三个独立进程。
每轮一个 Mocha 探针，内部包含 20 次/档测量；不能把采样次数当作新增产品单元测试数量。
生产 build、lint 和探针专用 TypeScript 检查通过；已恢复 production 构建。
本轮默认产品套件已重跑，469 项通过。新增的规范化对照测试最初误用了 schema 不接受的 URL 形式 OpenAlex ID，
改为合法的带空白小写短 ID 后重跑通过，没有放宽生产校验器。
生产源码还包含尚未启用的分代存储、worker client/worker、事务 store 和迁移器；存储读写后端尚未切换，没有安装迁移版本或发布 GitHub 资产。

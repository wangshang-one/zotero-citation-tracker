# beta.4 后续必要问题审查（2026-09-06）

范围：剩余启动日志、本地状态持久化、同步应用与容量提示、Realtime 连接状态处理。没有修改产品代码、用户配置或文献数据；未重新审查已暂缓的数字居中问题。不是整个仓库的无缺陷认证。

## 1. 优先修复：单个 preference 存储整份状态会触及硬上限

`src/utils/prefs.ts` 的写入直接调用 `Zotero.Prefs.set`。`src/modules/syncCanonicalStateV2.ts:40` 在变更时读取完整 canonical bundle、物化引用、重新分块并序列化；`src/modules/syncStateTransaction.ts:59` 将它作为单个 `syncCanonicalState` preference 提交。

[Mozilla Preferences.cpp](https://searchfox.org/firefox-main/source/modules/libpref/Preferences.cpp) 定义 4 KiB 建议大小及 1 MiB 最大长度，超出最大长度返回错误。本轮另在本机 Zotero 10.0.1 隔离配置中通过同一个 `Zotero.Prefs.set` API 写入人工字符串，验证实际边界，未只依赖网上最新版源码：

| 字符串字节数（ASCII） | 写入结果             |
| --------------------- | -------------------- |
| 4,096                 | 成功                 |
| 4,097                 | 成功（超过建议大小） |
| 1,048,576             | 成功                 |
| 1,048,577             | 拒绝，原值保留       |

随后调用产品 `commitSyncStatePreferences`，先更新人工本地状态，再写入超限 canonical 字符串：事务报告失败，两个旧值均恢复，没有发出成功通知。现有回滚保护有效；这不意味着超限之后仍能继续保存。

用户此前提供的日志：`syncCanonicalState` 为 710,766 字节，约占硬上限 67.8%；`citationState` 为 63,727 字节，`citationCoverageState` 为 8,832 字节。这是该次日志的值，不是本轮实时读取日常配置的结果。没有证据显示用户数据已损坏。风险是数据继续增长时，新引用记录、已读状态或同步应用可能无法完成。

建议：将大状态迁到插件专属本地持久化存储，设计完整迁移、原子提交、回滚、重启恢复及损坏保护；preferences 只存小配置。保持 canonical v2 和现有认证 Supabase 事务，不引入共享文件同步、不裁剪引用历史、不修改 Zotero 元数据或 zotero.sqlite。

## 2. 同步修复：容量提示没有覆盖本地瓶颈

`src/modules/syncMetricsV2.ts:68` 的设置概览测量设备快照 envelope；`src/modules/syncPrimitives.ts:1` 使用 25 MiB 同步文档阈值。`src/modules/preferenceSyncPresentation.ts:136` 虽从 canonical preference 取数据，但随后显示的是该同步快照概览，没有以 1 MiB 检查完整本地 canonical preference。

因此云端快照容量显示正常，不能说明本地状态可以继续保存。`test/syncStorageGrowth.test.ts` 的 active 场景允许约 5.99 MB 引用块集合为 normal；该测试验证分块容量，并未实际将完整 bundle 写入原生 preference。不能用它证明大规模本地持久化已通过。

建议：明确区分本地状态大小与云端快照大小；在提交前检查真正的存储边界，并给出可理解的失败原因。最终阈值随本地存储迁移设计调整，不能仅把提示阈值调大。

## 3. 次优先修复：无变化同步仍调用完整本地应用

`src/modules/supabaseSyncTransactionV2.ts:405` 在 `if (!written)` 分支（425 行）之前执行 `workflow.apply(plan)`；`src/modules/syncApplyV2.ts:196` 无差异过滤地对七个 preference 调用写入，再刷新监控状态。

这证实“无云端写入”不等于“无本地写入调用/刷新”。原生 preference 可能对相同值去重，不能据此声称每次都实际写磁盘七次；但调用、校验和状态刷新确实仍发生。全量 canonical 重建也增加单条状态更新的计算量，实际卡顿程度尚未计时证明。

建议：过滤相同值，按实际变化刷新；本地持久化迁移时一并减少全量重算，保留事务回滚和状态通知语义。增加真实存储容量及无变化应用的针对性验证。

## 4. 需要验证，暂不据此修改产品

- Linux CI 的同名 `uncaught exception: undefined` 尚无分配栈和 DOM 缺项证据。Windows 修复不能证明 Linux 问题已解决；继续按同一方法独立定位，不能用清空日志或扩大异常忽略范围解决。
- Cookie 域警告中的 `__cf_bm` 是 [Cloudflare Bot Management Cookie](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/)。插件 Realtime 在 `src/modules/syncRealtime.ts` 通过 JWT `setAuth` 和 accessToken 回调授权，符合 [Supabase setAuth 文档](https://supabase.com/docs/reference/javascript/setauth)。仅凭 Cookie 警告无法判断 WebSocket 订阅及数据同步成败。应验证 SUBSCRIBED、另一设备变化到达、断网重连及 token 更新；不应为消除警告而放宽 Cookie 检查。
- 两设备冲突、离线恢复、账号/RLS/服务失败及 macOS/Windows 验收仍是已有验证缺口，本轮未连接生产 Supabase 做故障注入。

## 5. 当前没有插件侧修复依据的提示

- `getTabForBrowser`：用户先前全部禁用插件的对照中也出现。暂不认定为插件缺陷，不包装或修改 Zotero 的 gBrowser。
- `defaultIn/disableIn`：再次核对插件列定义使用 `enabledTreeIDs`；本机 Zotero `app/omni.ja` 内 `xpcom/pluginAPI/itemTreeManager.js` 的旧字段 checkHook 会输出弃用提示。不是插件遗留旧字段需要替换，不建议屏蔽原生日志。

## 证据和执行状态

原生边界及回滚测量：[storage-evidence.json](storage-evidence.json)。诊断只写 `.scaffold/test/profile` 中专用人工键，finally 清除；代码保留在本地 `.scaffold/remaining-audit/storage.test.ts`，默认测试不包含此诊断。一次诊断输出使用混合路径失败，修正诊断路径为 PathUtils.join 后成功输出；没有改变产品实现。

本轮默认套件仍为 430 项通过。独立边界诊断一项通过。后续已恢复生产模式本地导出。建议下一轮先整体设计“本地状态存储迁移 + 容量检查 + 无变化写入过滤”，其余警告分别处理，不以控制台完全无提示作为验收目标。

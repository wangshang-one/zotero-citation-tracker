# 正式修复验证（2026-09-06）

已将经过诊断验证的顺序等待落实到 `src/modules/mainWindowUi.ts`：

1. 等待 `collectionsView.waitForLoad()`，让初始集合选择完成。
2. 再等待 `itemsView.waitForLoad()`，覆盖真实条目表格的加载。
3. 确认任务未取消、窗口未关闭、窗格和两棵视图对象仍为原对象后注册状态列。

视图被替换时返回明确失败，沿用现有窗口挂接回滚及显式重试路径；不会把旧视图的完成误认为新视图已就绪。没有用固定延时、轮询或私有 tree 属性作为产品条件，没有改动当前集合选择和列的显示语义。

## 验证结果

Windows / Zotero 10.0.1，`.scaffold/test/profile`，无启动诊断探针。

| 验证                                     | 第一次冷启动     | 第二次冷启动     |
| ---------------------------------------- | ---------------- | ---------------- |
| 测试执行前没有目标启动错误               | 通过             | 通过             |
| 完成加载后控制台无目标错误               | 通过             | 通过             |
| 状态列真实存在且只有一个                 | 通过             | 通过             |
| 真实第二主窗口打开、重复窗口钩子、关闭   | 通过             | 通过             |
| 原生列三轮注册、刷新、注销无新增目标错误 | 通过             | 通过             |
| 9 项顺序等待/取消/关闭/对象替换/失败测试 | 通过             | 通过             |
| 全套结果                                 | 420 通过、1 失败 | 420 通过、1 失败 |

唯一失败仍为先前用户决定暂不修复的数字居中审查。未修改其标准、断言或跳过状态，完整测试命令仍返回 1。构建、TypeScript 和 lint 通过。

测试文件：`test/mainWindowTreeReadiness.test.ts`、`test/startupColumnsValidation.test.ts`。关键输出见 [两次回归日志摘录](fixed-validation.txt)；本地完整日志为 `.scaffold/startup-columns-fixed.log` 和 `.scaffold/startup-columns-fixed-repeat.log`。

第二主窗口测试真实运行 Zotero 主窗口，窗口等待期间的关闭/取消/替换使用可控 Promise 模型验证。没有把模型结果称为真实“加载中关闭”的操作测试。原生 `_resetColumns` 在人为缺失 tree 时仍会拒绝；该原生方法未被修改。

后续用户提供了日常配置启用插件后的新 Debug Output.htm。只读核对实际安装脚本与修复后的正式构建完全一致，且包含顺序等待逻辑；新日志中 `_resetColumns` 和 `this.tree is undefined` 均为 0 次。这补充了一次真实用户配置的修复后验证。

日志仍有 `uncaught exception: undefined`、原生列字段弃用提示、Cookie 域警告、过大 preference 写入警告及无插件时也存在的 `getTabForBrowser` 错误。它们不代表目标错误再次出现，也不能据此宣称启动日志已经完全无误。尤其 undefined 异常尚未定位，应独立追踪。真实插件禁用/启用、Zotero 7/其他版本和 macOS 尚未执行，不能宣称解决所有窗口、所有版本的同名错误。

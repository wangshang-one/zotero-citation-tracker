# 启动列错误：因果追踪结果

2026-09-06，Windows / Zotero 10.0.1。本报告保留诊断阶段的因果证据。后续已落实顺序等待修复并完成两次隔离冷启动回归，见 [正式修复验证](FIX_VALIDATION.md)。以下“尚未修改”及实验结果描述诊断当时状态。

## 安装包一致性

只读检查当前默认配置的扩展登记，Citation Tracker 0.17.0-beta.3 为 active。已安装 XPI 内 `citationtracker.js` 与诊断开始前工作区正式构建脚本完全相同，SHA-256 均为：

```text
2927cb242518722f33f9fe4e777072497de1a87cfc09943036636a0dbcfb42c8
```

两者均使用 `enabledTreeIDs`，没有 `defaultIn` 或 `disableIn`。因此不是旧安装包或旧字段遗留。

本机 Zotero 的 `pluginAPIBase.mjs:246–247` 对未提供的可选字段仍调用 `checkHook(val)`；`itemTreeManager.js:75–85` 的两个检查回调无条件记录弃用警告。这解释了未传入旧字段仍出现警告，不应为了消除此警告改回旧接口。

## 因果链

原始观察中，同一个主窗口条目树实例（instance 1）经历：

| 相对探针安装时间 | 事件                         | 状态                                                           |
| ---------------- | ---------------------------- | -------------------------------------------------------------- |
| 0 ms             | 找到条目视图实例             | initialized=true，加载 Promise 已完成，但 id=null，tree 不存在 |
| 31 ms            | 插件等待 waitForLoad 返回    | tree 仍不存在                                                  |
| 31 ms            | 注册 citation-status-v2      | 调用栈来自 waitForNativeItemTree → registerTrackingColumn      |
| 40 ms            | 收到 itemtree refresh        | 同一实例进入 _resetColumns，tree 不存在                        |
| 42 ms            | forceUpdate 回调执行         | tree 仍不存在，触发目标 TypeError                              |
| 68 ms            | 初始集合选择后的原生重置回调 | id=item-tree-main-default，tree 已存在                         |

源码解释：`CollectionViewItemTree.render()`（本机 `collectionViewItemTree.js:1166–1183`）在尚无集合选择时只渲染占位 div；父类 `componentDidMount()` 已经完成加载 Promise。因此 **waitForLoad 返回不代表真实 VirtualizedTable 已创建**。这是本次复现中之前遗漏的启动阶段，不是本次观测中的窗口销毁或其他实例。

随后首次插件列注册触发全局 itemtree refresh；原生 `_resetColumns` 的异步回调无条件读取 `this.tree._resetColumns()`，在占位阶段报错。

## 单点实验

全部使用 `.scaffold/test/profile` 隔离进程，探针从插件 bootstrap 加载正式脚本之前安装。未改日常配置、安装包或文献数据。

| 实验     | 首次插件列注册                                                         | 测试用例执行前目标错误 | 套件结果         |
| -------- | ---------------------------------------------------------------------- | ---------------------- | ---------------- |
| 原始观察 | 正常执行                                                               | 有                     | 409 通过、2 失败 |
| 单点屏蔽 | 只跳过 Citation Tracker 的 registerColumn 原生调用                     | 无                     | 410 通过、1 失败 |
| 恢复调用 | 正常执行                                                               | 再次出现               | 409 通过、2 失败 |
| 候选时序 | 先等 collectionsView.waitForLoad，再等 itemsView.waitForLoad，真实注册 | 无                     | 410 通过、1 失败 |

两项可能失败分别为启动审查和已决定暂不修复的居中审查。屏蔽注册只是因果实验，不能作为修复。候选时序通过一次隔离冷启动验证，尚不代表完成跨版本、多窗口或启停回归。

## 推荐正式修改

在 `src/modules/mainWindowUi.ts` 的列注册就绪路径中，先等待收藏夹树完成初次加载，再等待条目视图当前加载。收藏夹树源码在恢复初次集合选择及其回调完成之后才发布 load（`collectionTree.js:131–139`）。两项等待应顺序执行，不能仍然并行后仅让 itemsView 分支提前注册。

每次等待后保留取消检查；检查窗口关闭及视图对象是否已更换，避免旧任务继续注册。保持列全局只注册一次、不改变选中集合、不读取私有 tree 作产品条件、不加固定延时。正式改动后需要单独验证冷启动、多窗口、窗口加载期间关闭及插件启停。

## 原始证据与探针边界

- [原始观察](column-trace-observe.json)
- [屏蔽首次注册](column-trace-suppressed.json)
- [恢复首次注册](column-trace-restored.json)
- [候选顺序等待](column-trace-sequential.json)
- [诊断探针源码](diagnostic-probe.js.txt)

JSON 中 trace.rows 的 `ms` 是时间戳；早期 itemtree trigger 记录的 event 被 action 值覆盖，显示为 `refresh`，由 type=itemtree 和其调用栈识别。读取私有实例状态、包装 forceUpdate 等操作仅用于本次隔离诊断，不能作为生产实现。探针会影响时序，因此同时保留之前无探针的复现记录和用户启用/禁用插件的对照。此处只保存相关事件、参数名称和调用栈，未复制用户完整调试日志或资料库内容。

临时 bootstrap 注入和测试导出钩子已撤回；正式构建不含探针。测试配置内的临时脚本只在显式注入时才会加载。

# 启动列错误复核（2026-09-06）

后续已通过启动探针和屏蔽/恢复首次注册的对照定位触发链：条目视图的占位阶段已经完成初次 waitForLoad，但真实表格尚未创建。详见 [因果追踪结果](FINDINGS.md)。以下保留最初复核记录；文末“尚未确定”描述的是追踪前状态。

结论：`_resetColumns / this.tree is undefined` 仍可在隔离 Zotero 10.0.1 启动中观察到，不能视为已解决。本轮只增加验证，没有修改产品逻辑。

## 实测证据

第一次运行从控制台历史记录捕获相同错误。第二次重新启动隔离进程，将采集提前到测试模块加载时、任何 Mocha 测试用例执行之前，仍捕获：

```text
TypeError: can't access property "_resetColumns", this.tree is undefined
chrome://zotero/content/itemTree.js:2941
```

测试配置为项目 `.scaffold/test/profile`，未操作日常 Zotero 配置和文献数据。第二次日志为 `.scaffold/startup-columns-audit-repeat.log`。回归代码为 `test/startupColumnsValidation.test.ts`。

| 验证项                                                     | 结果                                 |
| ---------------------------------------------------------- | ------------------------------------ |
| 测试开始前的启动错误记录                                   | 失败：存在目标错误                   |
| 就绪后连续三轮原生列注册、刷新、注销                       | 通过：未新增目标错误                 |
| 在隔离接收对象上执行本机原生方法，模拟异步回调前 tree 消失 | 通过：能够捕获拒绝；恢复 tree 后完成 |

第三项是受控错误路径验证，不是删除真实条目树，也不证明真实启动一定经历了“树消失”的过程；真实故障也可能是树尚未创建。

完整套件结果为 409 项通过、2 项失败：本次启动审查和此前决定暂不修复的数字居中审查。测试退出码为 1。

## 源码核对

当前插件 `src/modules/mainWindowUi.ts` 确实先等待 `itemsView.waitForLoad()` 再注册 Citation Status 列。该等待仍不足以证明全局列通知涉及的所有实例在异步回调执行时都有可用的内部 tree。

本机安装包 `app/omni.ja` 中的 `chrome/content/zotero/itemTree.js`：

- 1324–1326 行：收到 itemtree refresh 通知后执行 `_resetColumns()`。
- 1198–1199 行：`waitForLoad()` 返回加载 deferred。
- 2938–2943 行：`forceUpdate` 异步回调直接调用 `this.tree._resetColumns()`，没有判空；内层异步回调失败也没有显式 reject 外层 Promise。

因此，注册函数同步返回成功、插件 initialized 为 true、常规测试通过，都不能单独证明没有这个异步错误。

## 尚未确定

未记录本次错误对应的完整通知发起栈及条目树实例身份，未做无插件对照启动，因此尚不能断言唯一根因是 Citation Tracker 的首次注册。后续应先追踪注册、刷新、注销通知与实例生命周期，再决定修复位置；不应直接修改 Zotero 私有 tree 或用固定延时掩盖问题。

本轮未覆盖真实用户配置、多个主窗口同时打开或关闭、其他插件组合、其他 Zotero 版本及其他操作系统。

# undefined 启动异常：隔离诊断结果

2026-09-06，Windows / Zotero 10.0.1。没有修改正式产品逻辑。

**后续更新：已进一步定位到主窗口四个原生窗口按钮的翻译资源缺失。** 仅在隔离窗口补入 browser/browser.ftl 即恢复解析并消除异常，撤回后重现。见 [窗口翻译缺项的因果验证](DOM_ROOT_CAUSE.md)。下文保留最初的入口追踪记录；“内部原因未知”是后续 DOM 审查之前的结论。

## 结论

本次复现的 `uncaught exception: undefined` 是一个拒绝值为 undefined 的未处理 Promise 拒绝。Gecko Debugger 读取到其创建栈位于 Zotero 自动注册插件 Fluent 语言源的原生路径；去除所有 Citation Tracker 业务启动、换成一条最小有效语言文本后仍然复现。不提供 FTL 文件则消失，恢复文件后重新出现。

这定位了**触发入口和必要条件**：本次异常由插件语言源注册触发，不需要插件引用检查、同步、菜单或状态列代码，也不依赖原语言文件的具体文本。尚未定位 `registerSources` 内部究竟是哪一个浏览器原生异步操作拒绝、为何拒绝；不能把创建栈当成完整拒绝栈。

## 原生 Promise 证据

```text
reasonType: undefined
state: rejected
resolution: null
allocation:
rebuildUnifiedPluginSource@chrome://zotero/content/xpcom/plugins.js:540:16
registerLocales@chrome://zotero/content/xpcom/plugins.js:507:31
Zotero.Plugins</this.init@chrome://zotero/content/xpcom/plugins.js:82:13
```

本机安装包 `app/omni.ja` 的 `plugins.js` 第 82 行先等待 registerLocales，第 83 行才调用插件 startup。第 529–540 行创建 L10nFileSource 并执行 `registry.registerSources([source])`。这个调用的声明返回 void；捕获到的 Promise 由其内部过程创建，不能建议在插件中简单给这个调用补 `.catch()`。

控制台 ScriptError 只有空 source、line=0、空 stack；普通 window unhandledrejection 确认 reason 为 undefined，无法提供错误对象栈。最终通过独立系统权限 compartment 中的 Gecko Debugger 读取 promiseAllocationSite，得到上面的创建位置。promiseResolutionSite 为 null，未获得拒绝位置。

## 实验矩阵

所有实验只使用 `.scaffold/test/profile`，不复制用户凭据或资料库。启动前控制台快照在测试用例执行之前取得。

| 实验                    | 业务启动 | Fluent 文件                                      | 目标异常 |
| ----------------------- | -------- | ------------------------------------------------ | -------- |
| 正常插件 + Promise 追踪 | 完整     | 原文件                                           | 1 次     |
| 只保留最小 bootstrap    | 无       | 原文件                                           | 1 次     |
| 最小文本对照            | 无       | 每个文件只有 `audit-message = Diagnostic locale` | 1 次     |
| 负对照                  | 无       | 暂不提供 .ftl                                    | 0 次     |
| 恢复对照                | 无       | 恢复最小文本                                     | 1 次     |

后四次只运行一项诊断测试：期望不存在目标错误。分别为 0 通过/1 失败、0 通过/1 失败、1 通过/0 失败、0 通过/1 失败。这些结果是因果实验记录，不是产品完整回归套件结果。

“最小 bootstrap”只把 initialized 设为 true 让隔离测试工具运行，不加载插件业务脚本。Zotero 自动注册语言文件的行为仍然保留。未通过吞掉异常、preventDefault 或清空控制台让实验通过。

## 证据文件

- [正常插件及创建栈](undefined-with-stack.json)
- [无业务启动](undefined-no-runtime.json)
- [最小语言文件](undefined-minimal-locale.json)
- [无 FTL 对照](undefined-no-locale.json)
- [恢复 FTL](undefined-restored-locale.json)
- [诊断探针](diagnostic-probe.js.txt)、[最小 bootstrap](minimal-bootstrap.js.txt)、[诊断测试](diagnostic-test.ts.txt)

JSON 只保存测试执行前的相关诊断，网络 URL 已替换，不包含用户完整调试日志。两个初期调试器上下文尝试未成功（一次阻断隔离启动，一次记录 Illegal value）；它们未被计作矩阵中的对照结果。改用独立系统权限 Sandbox 后成功获取创建栈。

## 处理建议及限制

### 官方开发者文档核对

2026-09-06 查阅 [Zotero 7 开发者文档的 Localization 章节](https://www.zotero.org/support/dev/zotero_7_for_developers#localization) 和 [Zotero 10 开发者文档的 Localization 章节](https://www.zotero.org/support/dev/zotero_10_for_developers#localization)。

- 官方要求 FTL 放在插件根目录的 locale/语言目录，由 Zotero 自动注册，无需手动注册 Fluent 的 chrome locale 路径。实际 XPI 构建符合此结构。
- 文件名和共享文档中的消息标识需要避免全局命名冲突。实际构建的文件名均以 citationtracker- 开头；两种语言各有 197 个 addon 标识和 147 个 preferences 标识，均有该前缀。
- Zotero 10 文档明确说明插件语言资源统一合并到单一语言源并负责缺失语言回退。这解释了本机调用栈中的 rebuildUnifiedPluginSource，不说明插件应该自行替代它，也不能证明拒绝的内部原因。
- 官方允许单独创建 Localization 实例，但不推荐传 true 后使用同步接口，因为会有同步 I/O。当前 src/utils/locale.ts 使用同步模式，是独立改善项；无业务启动时仍可复现本异常，所以不能将其认定为本次拒绝的原因。

上述文档没有给出这个 undefined 拒绝的具体解释或插件侧修复步骤。文档核对支持继续追踪 Zotero/Gecko 内部语言源变更过程，不能替代已有的因果实验，也不能把“统一注册在 Zotero 10 有改动”直接等同于“该错误一定首次出现于 Zotero 10”。本轮未修改本地化代码。

建议保留正常语言资源注册和插件功能，将上述最小复现作为 Zotero 原生语言注册问题的报告依据。不要为了消除日志删除语言文件、延时插件业务 startup、改写原生语言注册函数或全局吞掉 Promise 拒绝；业务 startup 晚于触发调用，延时它不能解决已发生的注册问题。

本轮没有证明这个拒绝影响了哪些可见功能，也没有证明它完全无害。需要 Zotero/Gecko 层继续追踪 registerSources 内部的拒绝和 UI 重翻译过程。本结果限于本机 Zotero 10.0.1，不代表其他版本表现相同。

所有临时 bootstrap、hooks 阶段标记、测试入口配置、语言内容及生成类型均已恢复；临时诊断测试从正常套件撤除。诊断探针保留为文本证据，不在正式构建中加载。此前 `_resetColumns` 的顺序等待修复完整保留。

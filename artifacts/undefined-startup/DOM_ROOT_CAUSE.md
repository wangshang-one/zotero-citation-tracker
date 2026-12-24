# undefined 异常：窗口翻译资源缺失的因果验证

后续状态：已加入插件侧有条件的兼容处理，见 [修复验证](FIX_VALIDATION.md)。下文保留诊断阶段的实验及当时结论。

2026-09-06，Windows / Zotero 10.0.1。后续查询和隔离实验进一步定位了此前只追踪到 registerSources 的异常。

## 具体原因

主窗口 `chrome://zotero/content/zoteroPane.xhtml` 包含四个原生 toolbarbutton，使用以下 data-l10n-id：

- browser-window-minimize-button
- browser-window-maximize-button
- browser-window-restore-down-button
- browser-window-close-button

拒绝事件发生时，对该文档 388 个带 data-l10n-id 的元素调用 document.l10n.formatMessages，只有上述四个返回 null。

本机安装包包含 `localization/en-US/browser/browser.ftl`，其中定义了四个标识的 tooltiptext；但是该窗口的 localization link 列表只有 browser/menubar.ftl、browser/browserSets.ftl、zotero.ftl、reader.ftl、branding/brand.ftl、toolkit/global/textActions.ftl、toolkit/global/arrowscrollbox.ftl，缺少 browser/browser.ftl。

结合源码与实验，本次异常链是：插件 FTL 自动注册触发语言源变更 → 主窗口重新翻译 → 四个原生窗口按钮的翻译无法解析 → 原生 DOM 本地化 Promise 以 undefined 拒绝 → 控制台显示 uncaught exception: undefined。registerSources 是触发入口，不足以说明插件语言源自身注册失败。

## 官方线索

[Mozilla Bug 1739143](https://bugzilla.mozilla.org/show_bug.cgi?id=1739143) 记录了不存在的 data-l10n-id 产生同名 undefined 错误的情形。其讨论解释了本地化 Promise 合并及拒绝的诊断问题。这是机制线索，不是宣称 Zotero 当前问题已被官方确认或已修复。

[Mozilla DOMLocalization 源码](https://searchfox.org/mozilla-central/source/dom/l10n/DOMLocalization.cpp) 在 ApplyTranslations 未全部成功等路径中调用 MaybeRejectWithUndefined。此网页不是本机 ESR140 二进制的逐字匹配版本；实际运行证据来自下面的本机隔离实验。

[Mozilla browser.ftl](https://searchfox.org/firefox-main/source/browser/locales/en-US/browser/browser.ftl) 定义这些窗口按钮标识。本机安装包也独立核对到相同定义，不仅依赖网上最新版文件。

## 单点对照

保留 Zotero 自动注册插件语言源，使用无业务代码的最小插件；仅在隔离配置中改变主窗口加载的原生语言资源。

| 实验                       | 四个标识        | 启动 undefined 异常 |
| -------------------------- | --------------- | ------------------- |
| 原样主窗口                 | 4 个均无法解析  | 1 次                |
| 只添加 browser/browser.ftl | 4 个全部可解析  | 0 次                |
| 新进程撤回上述补充         | 再次缺少这 4 个 | 1 次                |

补充使用 document.l10n.addResourceIds，发生在诊断 bootstrap 顶层、Zotero 注册插件语言文件之前。没有删除按钮、改动 data-l10n-id、吞掉拒绝或清空日志。三个实验各运行一项“启动前无目标异常”诊断，结果分别为失败、通过、失败。

原始证据：[缺失资源](dom-missing.json)、[补充资源](dom-resource-added.json)、[撤回补充](dom-resource-withdrawn.json)。[探针源码](dom-diagnostic-probe.js.txt) 保留原始检测模式；补充实验在现有窗口上增加 addResourceIds(["browser/browser.ftl"])，再核对四个键的 formatMessages 返回结果。

## 建议及边界

最直接的原生修复是在 Zotero 主窗口文档的本地化资源声明中正确提供这四个按钮需要的资源（如加载已打包的 browser/browser.ftl），或者改用主窗口已加载资源中的适当标识。应在 Zotero 层验证其他平台和语言，不能直接改用户安装目录中的 omni.ja。

本次没有将这个实验变成 Citation Tracker 的正式兼容补丁。若以后考虑插件侧规避，需先评估加载时机、资源所有权、多个插件和窗口间的影响；业务 startup 晚于首次语言源注册，不能假定在 startup 中补资源就能消除已经发生的拒绝。

已证明本机窗口的这四个翻译缺项与本次拒绝有因果关系；未证明所有同名 undefined 错误都源于此，也未全面评估对 UI 的实际影响。其键主要用于窗口按钮提示文字，不应由此推断同步失败或文献数据损坏。

临时 bootstrap 和测试入口配置已按字节恢复，正式代码及语言文件未修改。此前状态列等待顺序修复保留。

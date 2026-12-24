# 原生窗口翻译缺失：兼容修复验证

日期：2026-09-06。环境：Windows，Zotero 10.0.1，隔离测试配置。

## 修复

此前的单变量对照已确认，主窗口缺少 `browser/browser.ftl`，导致四个原生窗口按钮翻译不可解析；插件语言源变更触发重新翻译，出现 `uncaught exception: undefined`。详见 [根因及原始证据](DOM_ROOT_CAUSE.md)。

`addon/bootstrap.js` 在作用域加载时及 `onMainWindowLoad` 中使用原生 `MozXULElement.insertFTLIfNeeded` 补入该资源链接。首次调用必须在 bootstrap 顶层：Zotero 会先加载插件作用域，再注册插件语言资源，最后调用业务 `startup()`。

处理限于 Windows、Zotero 10、主窗口文档、存在受影响的原生按钮且尚未加载该资源的情况。重复加载不增加链接；已有资源的窗口直接跳过。没有修改 Zotero 安装文件、按钮、翻译内容或插件语言注册流程，也没有屏蔽错误。

这是主窗口自身需要的原生资源，保留至文档关闭。禁用插件时不移除，否则原生语言源注销引起的重新翻译会再次缺少按钮文案。新增链接不指向插件，不持有插件回调或窗口引用。

## 验证结果

- 实际冷启动：启动前期控制台没有目标 undefined 异常，四个按钮翻译均可解析，资源链接恰好一个。
- 实际第二个主窗口：四个按钮翻译可解析；打开、重复窗口钩子、关闭后没有目标 undefined 或 `_resetColumns` 错误。
- 实际 AddonManager 禁用、启用及重复启用：资源链接保持一个，翻译可解析，没有新增目标异常，插件恢复初始化。
- 对实际构建的 bootstrap 加载测试：验证重复调用、已有资源、关闭窗口、其他文档、无目标按钮、其他主版本及其他平台的适用范围。
- 三轮完整隔离测试均为 **430 项通过、1 项失败**。唯一失败为此前用户明确暂缓修复的数字居中审计，13/448 个测量样本超出既定阈值。本次没有更改该测试或相应显示代码。
- `npm run build`（含 TypeScript 检查）、`npm run lint:check`、`git diff --check` 通过。测试结束后已重新生成生产模式安装包 `.scaffold/build/citation-tracker.xpi`。

测试源码：`test/nativeWindowLocalization.test.ts`、`test/zzNativeLocalizationLifecycle.test.ts`、`test/startupColumnsValidation.test.ts`。

本地完整日志：`.scaffold/native-localization-test.log`、`.scaffold/native-localization-test-repeat.log`、`.scaffold/native-localization-test-final.log`。

## 边界和复核

上述自动化结果来自隔离的真实 Zotero 进程。

2026-09-06 日常配置复核：用户提供的新启动报告截图中，`uncaught exception: undefined` 与 `_resetColumns / this.tree is undefined` 均未出现。只读核对已安装 XPI 与 `citation-tracker-0.17.0-beta.3-20260906-125432.xpi` 的 SHA-256 完全一致：`2589B88E655EC086FDD6E2B00BB1874998871F35E561B74ED868B94B382FDF82`。由此确认本次观察使用了最新补丁。该结果限于这次启动和截图展示的日志；截图不验证 Citation Status 列的实际显示，也不代表所有剩余警告已解决。

未声称解决所有同名 undefined 异常。旧版 Zotero、其他主版本、其他系统和界面语言未做实际运行验证。`defaultIn/disableIn` 警告、大体积首选项警告及禁用插件时也出现的 `getTabForBrowser` 错误不属于本次修复。

beta.4 发布前 Linux CI（Zotero 10.0.2-beta.7+a5b4b4d20）在测试开始前记录了同名 undefined 异常；尚无分配栈或 DOM 审计，不能认定与 Windows 同因。已将该异常的回归断言限定到补丁适用的 Windows Zotero 10，所有平台仍检查 `_resetColumns / this.tree is undefined`。没有屏蔽运行时错误或扩大产品修复范围。首次 CI 记录：https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/34010392833 。

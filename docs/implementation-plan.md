# 下一句建议 Implementation Plan

> **For agentic workers:** Use executing-plans inline with read-only helpers and one fresh final reviewer. Steps use checkbox syntax.

**Goal:** 交付可安装、默认不发请求的静态 DSH 下一句建议插件。

**Architecture:** Rust/WASM 承担纯策略，Host 通过自有 Typert namespace 提供受限生成，Client 用标准 Session slot 与公开输入动作显示和采纳。

**Tech Stack:** Rust stable / wasm32-unknown-unknown, ES modules, React from Host, DSH 0.4.0-rc.1, Node test runner。

**Spec:** design.md；旧批准设计作为数字和 UX 基线，最新全权授权允许推进隔离实现与验证。

## Global Constraints

- Tab 仅填草稿，绝不发送；不注册 window/document 按键。
- 默认关闭，不使用真实会话、模型或凭证测试，不改 DSH 核心。
- 本轮片段 240/320 标量；输入 4096 字节；输出 256 token、0–3 条、每条 80 标量。
- 一回合一次，一次并发，无排队无重试；启动许可 1 秒、超时 5 秒、显示 30 秒、日上限 20。
- 静态插件不用动态 host.call；兼容性仅声明已验证版本。

## Review Focus

- 多窗口同 session 冲突、A→B→A、断连与卸载必须拒绝旧结果。
- 空白、引用、附件、IME、无高亮菜单、真实 Lexical 空 DOM 必须安全让行。
- 持久预留失败与重启不能增加预算；取消不能退回次数。
- 非 owner 不能绕过 session 访问控制，Client 自报不能当认证。
- 模型输出越界、工具帧、敏感片段、不完整流不显示；零内容统计不当零费用。

## Task 1: 双端可加载骨架与纯策略

Files: package.json, cordis.patch.yml, core/src/lib.rs, src/wasm.js, src/transport.js, tests/core.test.js, scripts/build.mjs。

Interfaces: `loadCore(bytes?) -> { eligible(flags,age,count,limit), contextSafe(text), candidateSafe(text) }`；`createContribution()` 提供固定 namespace。

- [ ] 写 Rust 和 Node 的缺失行为失败测试，执行确认 RED。
- [ ] 实现最小 Rust/WASM 策略与无依赖构建；原生与 WASM 同样例。
- [ ] 以实际安装版 Registry/Gateway 验证 namespace 注册与撤回。
- [ ] 全测试通过后提交。

## Task 2: 受限 Host 生成

Files: src/engine.js, src/budget.js, src/host.js, tests/engine.test.js, tests/budget.test.js。

Interfaces: `SuggestionEngine({core,store,generate,now})` 管理实时 `observe`、连接 `attach`、`start`、`invalidate`、`dispose`；存储只含 UTC 日桶与数值。

- [ ] 先测重复/过期许可、非空、错误回合、多视图、持久失败、并发与取消零派发。
- [ ] 实现一次性 lease、串行持久预留、独立 LLM 流与严格输出检查。
- [ ] 合成流验证超时、工具帧、越界输出、空数组、late result、重启配额。
- [ ] 整套测试通过后提交。

## Task 3: Client 交互

Files: src/client.js, src/composer.js, tests/composer.test.js, tests/browser.test.py, locale/*。

Interfaces: `installComposer({anchor,getState,inputActions,onInvalidate,...})` 仅当前 card 事件；React slot 通过自有 Remote lease 协调。

- [ ] 写空白/菜单/IME/焦点/过期/插入失败/无发送的失败测试。
- [ ] 实现 slot、局部按键、可见候选与公共 insertion CAS；不复制示例插件代码。
- [ ] 真实浏览器事件夹具与目标 Host 元数据校验，分别标记证据。
- [ ] 整套测试通过后提交。

## Task 4: 交付

Files: README.md, docs/DETAIL.md, icon.svg, scripts/runtime-test.cjs, artifacts/*。

- [ ] 校验安装包清单、所有运行资源、版本范围与卸载。
- [ ] 用安装版 runtime 做静态双端验证，获取独立最终代码审阅。
- [ ] 修复重要问题，以新增 RED→GREEN 回归验证。
- [ ] 打包最终成品，报告简短结果与未验证边界，不宣称真实付费预测已测试。

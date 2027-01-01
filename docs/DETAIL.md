# 下一句建议

下一句建议是一个小型、可撤回的输入辅助，不是自动回复器。它只在主会话中当前 composer 可见、编辑器为空、没有附件/引用/排队草稿，并且上一轮被确认正常结束时工作。

## 用户流程

1. Host 从实时事件中只保留当前回合所需的短片段，并检查同一 provider/model、敏感片段和完成状态。
2. Client 为当前 composer 建立一次性 lease。多窗口、session 变更、组件卸载、断连、草稿 revision 变化都会使 lease 失效。
3. 生成结果必须是完整 stop 流、纯文本、至多三条候选；工具帧、reasoning 帧、不完整流、越界文本和敏感内容全部丢弃。
4. 建议显示在输入区附近。Tab 只调用公开的 insertion action 写入草稿，随后清除建议；任何插入失败都放行原生 Tab。Esc 只隐藏当前建议，宿主菜单和输入法事件不会被抢走。

## 隔离与费用控制

- 启用插件即启用符合上述安全门控的建议请求；在 DSH 插件管理器停用或卸载插件即可停止。额外请求可能产生 provider 费用；保留 UTC 每日调用上限 20。
- 升级时忽略旧 profile 中历史遗留的 `enabled:true/false`，不迁移、不自动改写 profile；仅保留有效的 `dailyLimit` 配置。
- 严格继承刚完成 assistant 回合的 provider/model；不使用单独的模型覆盖，也不回退到别的 route。缺少路由或模型能力时 fail closed。
- `prepareCall` 通过模型 capability callback 选择 `reasoningEffort: off`，并再次断言解析后的 route/model/off/256；不传工具、不读取主会话历史、不使用 Agent retry executor。
- 每个 UTC 日仅保存最多 30 天的数值聚合；预留串行化，持久化失败 fail closed，取消不退回已预留次数。
- Host 只接受 owner Peer 的调用，并将 session、composer、nonce、结束序号和 draft revision 绑定在 lease 中。

## 兼容性与未实现项

`0.1.6` 修复了 Client 侧 Cordis 服务依赖，并继续以 `@amer994/dsh-next-prompt` 的 npm 安装身份对接 DSH 的原生版本检查。当前 bundle 以 DSH `^0.4.1-alpha.1` 的公开 Host/Client/Typert/Session/输入契约为准。它不承诺其它版本、嵌入式/hero composer 或隐藏输入区的行为；在结构、可见性或权限无法确认时静默让行。

本交付没有真实模型调用、真实会话读取、API key smoke test 或计费核对。Chromium 测试使用合成 DOM 和事件夹具；runtime-test 在隔离 Electron 中验证入口、Config、Typert 注册/撤回、真实 DSH JSON 存储领域的打开/写入/重开、用当前 DSH Cordis 加载真实 Client factory 并验证 runtime `remote` 服务、composer overlay 注册以及没有重复 settings slot。

## 已验证证据

- Rust 原生测试与 wasm32 构建。
- Node 确定性测试：WASM、engine/budget、Host route guard、Typert descriptors、事件 normalizer、Client bundle 静态约束与输入区 overlay lifecycle。
- Chromium 合成测试：Tab 不发送、Esc、菜单优先、IME、空白/引用/附件、插入失败、重复编辑器、过期建议和 A→B→A。
- 安装版 Electron Node：兼容范围、`en` / `zh` / `zh-CN` 标题解析、仅含每日上限的 Host Config、Host contribution 的实际注册/撤回、Client bundle 的 module-loader 解析、remote service 注入和 composer overlay 激活。

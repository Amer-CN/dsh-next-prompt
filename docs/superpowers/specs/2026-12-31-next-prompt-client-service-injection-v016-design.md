# 下一句建议 0.1.6 客户端激活修复设计

## 意图

`0.1.5` 的 Desktop Host 包已加载并提供 Client bundle，但构建出的客户端 Loader 运行时声明需要 `@deepseek-ai/dsh-api-gateway` 作为 Cordis 服务。该服务的包标识只属于静态模块图；正在运行的 DSH Client 上提供的服务键实际是 `remote`。因此 0.1.5 Client fiber 等不到依赖，既不注册 `plugins.row.config` 设置页，也不注册 `conversation.input.overlay` 建议控件；用户按 Tab 没有候选可填。0.1.6 只修正这条 Host 服务边界，并以 DSH Cordis 的真实加载器测试保护该行为。

## 目标与非目标

- 让已安装 Client factory 满足 DSH 真实运行时依赖，进入 active 并注册独立设置槽和 composer overlay。
- 保持 npm package ID、Host 服务和静态 `dsh.client.inject` 模块依赖不变；发布单独的 `0.1.6` 补丁，不重写 `0.1.5`。
- `enabled` 继续默认为 `false`。严格继承刚完成回合的精确 provider/model，不提供覆盖或回退；没有 `reasoningEffort: off` 能力就 fail closed。
- 不改 DSH 核心，不修改已发布 0.1.5 归档或它的已安装 bytes，不发真实模型或聊天，不调整 Web profile。
- 界面启用与保存只有在安装 0.1.6 且其正式设置页显示以后才能验收；先验证默认未勾选，再仅为 Desktop 显式启用并重开回读。

## 方案

1. **推荐：修插件 runtime service injection。** 静态包依赖仍用 `@deepseek-ai/dsh-api-gateway`，因为它为 Client module graph 提供模块；Cordis `ctx.plugin` 的 `inject` 改成服务键 `remote`。通过真实 Host Electron/Client factory 与真实 DSH Cordis 测试证明 Client fiber 激活，且两处 slot registration 出现。最小、能直接修复阻塞边界。
2. **在 DSH 核心中加包名别名。** 这是跨宿主兼容性更改，与第三方插件错误混淆服务名不相称，并扩大影响面，因此不采用。
3. **放松/移除 injection。** 这隐藏真实依赖合同，可能在 `remote` 未提供时启动并失败，不采用。

## 关键接口

- `package.json`：版本为 `0.1.6`；`dsh.client.inject` 继续包含 `@deepseek-ai/dsh-api-gateway` 和现有静态模块依赖。
- `scripts/build.mjs`：生成的 Client runtime `inject` 为 `['slots', 'locale', 'remote']`。
- `scripts/runtime-test.cjs`：用安装版 `@deepseek-ai/cordis` 的真实 `Context.plugin` 装载已构建 factory。仅以惰性 slots、locale、remote fixtures 满足非模型服务；断言 Client active、remote contribution mounted、两个已命名 slot registered。不得调用真实浏览器、会话或模型。

## 验收

先运行真实 Cordis runtime RED，确认旧 bundle 因缺失服务而未 active/未注册 slot。只把 runtime service 依赖改为 `remote` 后重跑 GREEN。之后重新 build；Node、Rust、Electron runtime 全套通过；npm 0.1.6 包从实际 tarball 解包后复跑检查；npm 发布字节与本地产物 hash/SRI 相符，GitHub Release 绑定已验收提交，Discover 官方 parser 验证并回读 raw main/branch。Desktop 安装 0.1.6 后确认新的配置页和 overlay、默认关闭、用户获准后 Desktop-only 保存并重开回读；不运行模型请求。

# DSH 下一句建议

![Conversation Fold 图标](./icon.svg)

一个 DSH 插件：启用后，在助手完成一轮实时对话时，为当前空输入框提供最多三条可编辑的后续消息。**Tab 只填入草稿，绝不发送；Esc 隐藏建议；用户输入、宿主菜单和输入法优先。**

## 安全边界

- 启用插件即启用符合安全门控的建议请求；在 DSH 插件管理器停用插件即可停止。每个合格回合都可能产生额外模型请求和费用。
- 只观察当前已连接的实时 session 事件，不读取历史文件、主会话全文或其它窗口的草稿。
- 建议请求严格继承刚完成助手回合的 provider/model，不提供单独模型覆盖；只有 DSH 能解析该精确路由且模型支持 `reasoningEffort: off` 时才请求，否则跳过，不回退其他模型。请求上限为 `maxTokens: 256`，不带工具，不走 Agent retry executor。
- 每个符合条件的回合最多请求一次，单实例一次并发；启动许可 1 秒、生成超时 5 秒、建议 30 秒失效。**没有每日请求额度**；实际模型请求可能产生费用。
- 最近 30 个 UTC 日的本地诊断只记录聚合计数和固定跳过原因，不保存建议正文、对话文本、会话标识、模型名称或原始错误。
- 不注册 `window`/`document` 全局键盘监听，不调用 `submit()`，不替换原生 composer。

## 安装

从 `0.1.5` 起使用 scoped npm 包 `@amer994/dsh-next-prompt`，兼容 DSH `^0.4.1-alpha.1`。`0.1.6` 修复 Client 运行时服务依赖；`0.1.7` 移除重复的建议开关配置页；`0.1.8` 移除每日额度并新增只读诊断。版本发布后，在 DSH 的 **插件 → 安装插件** 输入 `@amer994/dsh-next-prompt@0.1.8`。同名 npm 安装使用 DSH 原生的版本检查；旧 Git 版（如 [`v0.1.4`](https://github.com/Amer-CN/dsh-next-prompt/releases/tag/v0.1.4)）及其历史仍保留。如需迁移，先确认 npm 版可用，再通过插件管理器切换，避免同时启用两个版本。

在 [Amer-CN 的 DSH 插件集合](https://github.com/Amer-CN/dsh-plugins) 收录 npm 版后，也可在 DSH 的 **插件 → 发现 → 添加索引源** 使用下列地址，然后搜索 `@amer994/dsh-next-prompt` 或「下一句建议」：

```text
https://raw.githubusercontent.com/Amer-CN/dsh-plugins/main/plugin-market.json
```

启用“下一句建议”插件后，符合条件的完成回合可能把少量当前回合文本传给该回合的相同 provider/model 发起额外请求并产生费用；停用或卸载插件即可停止。每回合至多一次，但不保证请求一定产生非空建议。升级时旧版 profile 里若留有 `enabled` 或 `dailyLimit` 值，插件会忽略它们且不会自动改写 profile。无需手动修改 profile 文件，也不要把真实 API key 写入仓库。

## 只读诊断

- 插件管理器行内状态显示近 30 天的模型请求尝试数与建议展示数；详情页还显示接受、关闭、过期和六种固定跳过原因计数。
- `dispatched` 表示精确 provider/model 与 reasoning-off 预检通过、即将开始读取模型 stream 的一次请求尝试，不代表供应商接受或账单用量。
- 统计仅在本地尽力保存；存储不可用时会提示，**不会阻挡符合条件的建议请求**。诊断页没有设置开关，也不显示正文或模型名称。

建议使用刚完成对话回合的模型和 provider。模型能力不满足安全调用要求时会静默跳过；若启用建议，额外请求费用由该回合所用服务计费。

## 验证

纯本地回归不调用真实模型。重新构建需要 Node.js 24+、Rust 和 `wasm32-unknown-unknown` 目标；发布包已包含生成的 Client 和 WASM：

```powershell
node scripts/build.mjs
npm test
cargo test --manifest-path core/Cargo.toml
```

安装版隔离检查使用 DSH 提供的 Electron Node，不安装到 web/desktop profile：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& $env:DSH_NODE_EXECUTABLE scripts/runtime-test.cjs
```

Chromium 合成测试需要 Python Playwright 和显式指定的 Chromium 可执行文件路径：

```powershell
$env:NEXT_PROMPT_CHROMIUM = '<Chromium 可执行文件路径>'
python tests/browser.test.py
```

没有真实模型 smoke test、真实计费验证或 profile 安装验证；这些边界不会被本插件的确定性测试替代。

## 文件

- `index.js`：Host 入口与静态 Typert 服务。
- `client.js`：由 `scripts/build.mjs` 生成的浏览器 bundle。
- `core/`：无依赖 Rust/WASM 资格与文本策略。
- `src/engine.js`、`src/budget.js`：实时 lease、并发、取消、诊断计数与旧结果失效。
- `src/composer.js`：当前 composer card 的局部 Tab/Esc 与输入状态 CAS。
- `docs/DETAIL.md`：产品行为、限制和验证证据。
- [Conversation Fold 图标规范](docs/icon-guidelines.md)：彩色与单色版本、尺寸和留白。

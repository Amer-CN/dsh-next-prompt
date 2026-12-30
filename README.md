# DSH 下一句建议

![Conversation Fold 图标](./icon.svg)

一个默认关闭的 DSH 插件：在助手完成一轮实时对话后，为当前空输入框提供最多三条可编辑的后续消息。**Tab 只填入草稿，绝不发送；Esc 隐藏建议；用户输入、宿主菜单和输入法优先。**

## 安全边界

- 安装后 `enabled` 默认是 `false`，不会自动产生模型请求。
- 只观察当前已连接的实时 session 事件，不读取历史文件、主会话全文或其它窗口的草稿。
- 只允许 `deepseek-official`，模型为 `deepseek-flash` 或 `deepseek-v4-pro`；建议模型必须与刚完成回合的 provider/model 一致。请求固定 `reasoningEffort: off`、`maxTokens: 256`，不带工具，不走 Agent retry executor。
- 一次正常完成回合最多派发一次，单实例一次并发；启动许可 1 秒、生成超时 5 秒、建议 30 秒失效，每个 UTC 日最多 20 次。
- 预算持久化只包含 UTC 日桶和数值统计，不保存建议正文、会话标识或用户凭证。
- 不注册 `window`/`document` 全局键盘监听，不调用 `submit()`，不替换原生 composer。

## 安装

从 `0.1.5` 起使用 scoped npm 包 `@amer994/dsh-next-prompt`，兼容 DSH `^0.4.1-alpha.1`。版本发布后，在 DSH 的 **插件 → 安装插件** 输入 `@amer994/dsh-next-prompt@0.1.5`。同名 npm 安装使用 DSH 原生的版本检查；旧 Git 版（如 [`v0.1.4`](https://github.com/Amer-CN/dsh-next-prompt/releases/tag/v0.1.4)）及其历史仍保留。如需迁移，先确认 npm 版可用，再通过插件管理器切换，避免同时启用两个版本。

在 [Amer-CN 的 DSH 插件集合](https://github.com/Amer-CN/dsh-plugins) 收录 npm 版后，也可在 DSH 的 **插件 → 发现 → 添加索引源** 使用下列地址，然后搜索 `@amer994/dsh-next-prompt` 或「下一句建议」：

```text
https://raw.githubusercontent.com/Amer-CN/dsh-plugins/main/plugin-market.json
```

安装后建议功能默认关闭。要开启它，请在 DSH 插件管理器打开“下一句建议”行的配置页，勾选「开启下一句建议」。设置由 DSH 保存到该行的配置；插件处于运行状态并不代表建议已开启。开启后，插件可能把符合条件的本轮消息短片段传给已配置的模型，费用按相应服务计费。不需要手动修改 profile 文件，也不要把真实 API key 写入仓库。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | 是否允许额外的下一句请求 |
| `provider` | `deepseek-official` | 首版固定官方 API-key 路由 |
| `model` | `deepseek-flash` | 可选 `deepseek-flash` / `deepseek-v4-pro` |
| `dailyLimit` | `20` | UTC 日额外调用上限，范围 1–20 |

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
- `src/engine.js`、`src/budget.js`：实时 lease、并发、取消、预算与旧结果失效。
- `src/composer.js`：当前 composer card 的局部 Tab/Esc 与输入状态 CAS。
- `docs/DETAIL.md`：产品行为、限制和验证证据。
- [Conversation Fold 图标规范](docs/icon-guidelines.md)：彩色与单色版本、尺寸和留白。

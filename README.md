# DSH 下一句建议

一个默认关闭的 DSH 插件：在助手完成一轮实时对话后，为当前空输入框提供最多三条可编辑的后续消息。**Tab 只填入草稿，绝不发送；Esc 隐藏建议；用户输入、宿主菜单和输入法优先。**

## 安全边界

- 安装后 `enabled` 默认是 `false`，不会自动产生模型请求。
- 只观察当前已连接的实时 session 事件，不读取历史文件、主会话全文或其它窗口的草稿。
- 只允许 `deepseek-official`，模型为 `deepseek-flash` 或 `deepseek-v4-pro`；建议模型必须与刚完成回合的 provider/model 一致。请求固定 `reasoningEffort: off`、`maxTokens: 256`，不带工具，不走 Agent retry executor。
- 一次正常完成回合最多派发一次，单实例一次并发；启动许可 1 秒、生成超时 5 秒、建议 30 秒失效，每个 UTC 日最多 20 次。
- 预算持久化只包含 UTC 日桶和数值统计，不保存建议正文、会话标识或用户凭证。
- 不注册 `window`/`document` 全局键盘监听，不调用 `submit()`，不替换原生 composer。

## 安装

请使用 DSH 的正规插件管理/安装流程安装此 bundle，并确认目标版本为 `0.4.0-rc.1`。本仓库的 `cordis.patch.yml` 只声明插件入口；默认配置仍保持关闭。不要把本目录直接复制进 profile，也不要把真实 API key 写入仓库。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | 是否允许额外的下一句请求 |
| `provider` | `deepseek-official` | 首版固定官方 API-key 路由 |
| `model` | `deepseek-flash` | 可选 `deepseek-flash` / `deepseek-v4-pro` |
| `dailyLimit` | `20` | UTC 日额外调用上限，范围 1–20 |

## 验证

纯本地回归不调用真实模型：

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

Chromium 合成测试需要显式指定本机浏览器路径：

```powershell
$env:NEXT_PROMPT_CHROMIUM = 'E:\ms-playwright\chromium-1228\chrome-win64\chrome.exe'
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

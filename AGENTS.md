# 下一句建议开发规则

- 本目录是独立插件仓库；不在容器根提交。
- 插件 active 后才按原有资格门控尝试建议；没有每日请求额度，诊断存储是否可用不控制请求许可。精确路由、reasoning-off、内容、权限、composer 和 lease 安全门控仍 fail closed。测试不使用真实模型、真实会话或用户凭证。
- 不自动发送、不调用输入动作 submit、不注册全局按键、不替换 composer。
- 所有 DSH 接口以当前安装版公开协议和测试为准，静态包不用动态 runner 的 host.call。
- 运行 `node --test`、`cargo test --manifest-path core/Cargo.toml` 和 `node scripts/build.mjs`；目标宿主验证另用 `scripts/runtime-test.cjs`。
- 产品代码和发布产物留本目录，过程证据保留，不自动清理。

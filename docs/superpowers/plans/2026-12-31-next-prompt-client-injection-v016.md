# 下一句建议客户端服务注入修复 0.1.6 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement task-by-task. Each behavior change follows TDD.

**Goal:** 将 Desktop 安装的 `@amer994/dsh-next-prompt` 升级至 0.1.6，使真实 DSH Client 解析运行时 `remote` 依赖、注册设置页和 Tab overlay。

**Architecture:** 在插件生成脚本中保留静态 module graph 的网关包 ID，仅将 Cordis runtime `inject` 从包名改为 Host 实际提供的 `remote` 服务。用安装版 DSH Cordis 和实际构建出的 Client factory 做隔离运行时 RED/GREEN 回归；不修改 DSH 核心或旧版包。

**Tech Stack:** Node.js 24、项目生成式 ESM Client、DSH 0.4.1-alpha.1 Cordis/Loader、Electron run-as-Node、Rust/WASM。

**Spec:** `docs/superpowers/specs/2026-12-31-next-prompt-client-service-injection-v016-design.md`

## Global Constraints

- 0.1.6 的 `enabled` 仍默认为 `false`；真实模型测试、会话数据、用户凭证和计费测试为禁止项。
- 静态 `dsh.client.inject` 中保留 `@deepseek-ai/dsh-api-gateway`；runtime `inject` 使用服务键 `remote`。
- provider/model 只继承刚完成回合的精确路由；不提供覆盖或回退；显式 reasoning-off capability 缺失时 fail closed；不自动发送。
- 不修改 DSH 核心、旧 npm 0.1.5 bytes、Web profile、未知用户变更或旧 Git tag。
- 只有 npm whoami 确认登录时才能 publish；不得索取 token、OTP 或凭据。公开 registry readback hash/SRI 必须匹配验收归档。
- Discover 原有 Git 0.1.4/0.1.3/0.1.2 与 npm 0.1.5 历史须保留；新条目锁定精确 npm 0.1.6。

## Review Focus

- 包 ID 是静态模块依赖而不是 runtime service——真实 Cordis 纤程 active/未满足依赖测试拥有此失败模式。
- 仅 Client runtime injection 修复，静态 module dependency 删除——runtime-test 同时断言 `remote` 和静态网关依赖。
- 设置 form 注册与会话 overlay 注册不能彼此缺失——同一个 integration regression 分别断言两个 slot key。
- Host/config 默认值和精确 route 安全门控被无关更改——现有默认关闭、模型路由、Rust/Host suites 为全量 gate。
- 安装版仍可能有旧 Client bytes 或 profile 意外变更——逐文件归档 hash 与迁移前 Desktop/Web fingerprint audit 覆盖。

---

### Task 1: 用真实 Cordis 加入 Client 运行时激活回归

**Files:**
- Modify: `scripts/runtime-test.cjs`
- Read only: `package.json`, `client.js`

**Interfaces:**
- Consumes: installed DSH `Context`, generated Client factory, static manifest.
- Produces: one bounded, non-rendering Cordis integration assertion reporting actual missing injection, fibre state, remote mount count and registered slot names.

- [ ] **Step 1: Write the failing runtime regression before touching production source**

  Extend `scripts/runtime-test.cjs` to load `client.js`, create a real installed DSH `Context`, provide only `slots`, `locale`, and `remote` inert non-model services, mount the actual factory through `Context.plugin`, then assert fiber state `2`, one remote mount, `plugins.row.config` key `@amer994/dsh-next-prompt#next-prompt` and `conversation.input.overlay` id `next-prompt`.
- [ ] **Step 2: Run the isolated target runtime and verify expected RED**

  Run with the environment already declared in the root `.work` instructions: `$env:ELECTRON_RUN_AS_NODE='1'; & $env:DSH_NODE_EXECUTABLE scripts/runtime-test.cjs`. Expected: fail specifically because `@deepseek-ai/dsh-api-gateway` is missing from runtime providers and the fibre never becomes active; no timeout, no network/model/session access.
- [ ] **Step 3: Commit the failing test evidence**

  Keep the failure output in the private release work ledger; do not change production source before seeing this RED.

### Task 2: Fix the runtime service and bump package metadata to 0.1.6

**Files:**
- Modify: `scripts/build.mjs`
- Modify: `package.json`
- Modify: `scripts/runtime-test.cjs`
- Modify: `README.md`
- Modify: `docs/DETAIL.md`

**Interfaces:**
- Consumes: Task 1 real Cordis regression.
- Produces: built runtime inject `['slots', 'locale', 'remote']`; exact package version `0.1.6`; static `dsh.client.inject` still includes the gateway package.

- [ ] **Step 1: Set only the runtime dependency to `remote`**

  In `scripts/build.mjs`, change the generated factory runtime `inject` from `@deepseek-ai/dsh-api-gateway` to `remote`. Do not alter `package.json` `dsh.client.inject`.
- [ ] **Step 2: Bump exact package version and runtime test expectation**

  Set root package version to `0.1.6`. Update the isolated runtime assertion to require `remote` and continue asserting `package.json` `dsh.client.inject` includes `@deepseek-ai/dsh-api-gateway`.
- [ ] **Step 3: Build and watch GREEN**

  Run `node scripts/build.mjs`, then run the DSH Electron `scripts/runtime-test.cjs` command. Expected: actual Cordis fibre active, remote contribution mounted once, both client slots registered.
- [ ] **Step 4: Update user-facing installation lines**

  README install spec must be `@amer994/dsh-next-prompt@0.1.6`; describe 0.1.6 as repairing Client initialization/config activation while preserving prior model/privacy boundaries. DETAILS compatibility and verification paragraph identifies 0.1.6 as the corrected release.
- [ ] **Step 5: Run focused Node regression**

  Run `node --test tests/client.test.js tests/host.test.js`. Expected: pass with no real model requests and default-off assertions unchanged.

### Task 3: Full validation and build the single 0.1.6 release archive

**Files:** all tracked product/test files in this worktree; release artifact in its isolated output directory.

**Interfaces:** Task 2 package manifest and generated bundle.

- [ ] **Step 1: Run Node suite**

  Run `node --test`. Expected: zero failures.
- [ ] **Step 2: Run Rust and WASM build**

  Run `cargo test --manifest-path core/Cargo.toml --offline`, then `node scripts/build.mjs`. Expected: all Rust tests pass and WASM is produced with the original fixed policy.
- [ ] **Step 3: Run installed Electron runtime suite**

  Run with `ELECTRON_RUN_AS_NODE=1` and the exact `DSH_NODE_EXECUTABLE`, `DSH_INSTALL_DIR` runtime environment. Expected: compatibility, default-off Config, exact Cordis client activation and both slots pass.
- [ ] **Step 4: Create and validate npm tarball**

  Use `npm pack --ignore-scripts` in the isolated worktree into a new release artifact directory. Inspect packed manifest, list of files, package version, `client.js` runtime inject and 0.1.5 not modified. Extract to a fresh owned temp directory and rerun Node/Electron runtime tests against the extracted package when DSH runtime resolution supports it.

### Task 4: Publish npm/GitHub, Discover and Desktop 0.1.6

**Files:** separate temporary release archive, isolated Discover checkout; Desktop profile only after public artifact verifies.

- [ ] **Step 1: Verify current npm identity**

  Run `npm whoami --registry=https://registry.npmjs.org`. Expected: success. Otherwise stop without asking for token/OTP.
- [ ] **Step 2: Publish exact verified tarball**

  Publish the single verified 0.1.6 archive. Immediately read npm metadata and raw tarball; require exact name/version, SRI and SHA-256 equality before continuing.
- [ ] **Step 3: Create GitHub v0.1.6 release from the tested source**

  Create annotated tag and release notes, include the exact verified archive. Download GitHub attachment and compare SHA-256. Never move or recreate previous tags.
- [ ] **Step 4: Add Discover npm 0.1.6**

  Branch from latest collection main, keep npm 0.1.5 and all old Git rows, add npm 0.1.6 and fixed v0.1.6 icon commit, use `parseMarketIndex`/`marketInstallTarget` and compatibility check, open PR with auto-merge false, reread original raw main and branch.
- [ ] **Step 5: Install on Desktop and verify the only intended profile**

  With the native manager, update only Desktop to registry 0.1.6. Confirm old Git absent, scoped bundle active, config slot and composer overlay loaded. Confirm suggestion preference starts false, then persist true only in Desktop and reopen to read it. Do not send a prompt or invoke a model.
- [ ] **Step 6: Compare profile and publish result ledger**

  Compare Desktop dependencies/lock/workspace against the saved baseline: only exact package/source replacement and minimal pnpm release-age metadata change. Confirm Web/shared files unchanged. Record test counts and artifact hashes.

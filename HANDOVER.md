# Yard / 路由台 开发交接

面向接手 Yard（Orca fork）与智能体路由台开发的新会话。细节以 `FORK.md`、`YARD-TEMPLATES.md`、`README.md` 与路由台仓 `README.md`/`docs/design.md`/`REPORT.md` 为准，本文只做导航。

## 1. 项目定位

Yard 是 [stablyai/orca](https://github.com/stablyai/orca) 的 fork（品牌 Yard，appId `com.lyhack.yard`，见 `config/yard-builder-overrides.cjs`）。两层架构：

- **编排节点**（本机 Yard 应用）：bot、chat、工作区、编排引擎；
- **执行环境**（execution host，三种，见 `src/shared/execution-host/execution-host.ts`）：`local`（本机）、`ssh:<target>`（SSH 目标机）、`runtime:<environmentId>`（配对的 Orca server）。**远程执行 = paired environment，不只是 SSH**。

## 2. 仓库、分支与构建

- 仓：`E:\works\orca-modify`；origin `ly1989abc/orca-modify`，upstream `stablyai/orca`。
- 分支：`main`（上游镜像，只 fast-forward）、`fork/stable`（上游 main + 我们的补丁，发版只从这里出）、`feat/bot-workspace`（当前功能分支，领先 `fork/stable` 约 22 个提交，待并入）。
- 构建（Windows）：`E:\works\build-yard2.bat` —— 调 `vcvars64`（VS 2022 C++ 工作负载）、`~/.cargo/bin` 入 PATH（Rust/MSVC），设 npmmirror 镜像，`pnpm run build:win`。依赖 Node 24 + pnpm 12 + Python 3（`docs/development.md`）。
- 安装/升级：**覆盖安装**，先退出 Yard 再 `yard-windows-setup.exe /S`；不要卸载重装（丢快捷方式与关联）。
- 更新通道：自有 fork 仓库（`config/yard-builder-overrides.cjs` 的 `publishTarget`，经 `config/electron-builder.config.cjs` 接入，与 `src/shared/updater/release-channel.ts` 的 `MAIN_RELEASE_REPO` 都指向 `ly1989abc/orca-modify`）。`--publish always` 出的是 **draft release，要手动点 Publish** 才对存量安装可见。

## 3. 已实现功能与代码落点（补丁清单见 FORK.md，此处列入口）

| 功能                                               | 落点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bot workspace                                      | `bot-record-schemas.ts` 字段 `workspace?: string`；生效在 `structured-session-create-support.ts`（`hostLaunchDirectory` 优先取 workspace，非法回退 bot home）                                                                                                                                                                                                                                                                                                                                             |
| 共享记忆三层                                       | 项目记忆 `~/.yard/memory/<memoryKey>/`（索引仅 lead/root 写，事实文件各自建）；CC 自动记忆 `~/.claude/projects/…`（机器本地）；bot 自身 MEMORY.md（仅 root）。见 YARD-TEMPLATES.md 角色速查表                                                                                                                                                                                                                                                                                                             |
| 角色 root/lead/worker                              | `memoryRole` + `hostProjects`；单 lead：提 lead 时该项目从其他 lead 摘除；会话注入 `YARD_BOT_ROLE`（`bot-session-env-wiring.ts`）。SOUL 模板在 `YARD-TEMPLATES.md`                                                                                                                                                                                                                                                                                                                                        |
| memoryHost 主副本                                  | 全局设置 `memoryHost` 命名一台已保存 server，会话先 RPC 读它的索引，失败回退本机缓存并告警                                                                                                                                                                                                                                                                                                                                                                                                                |
| yardMemory RPC + CLI                               | `src/main/runtime/rpc/methods/yard-memory.ts`（read/writeFact/writeIndex）；CLI `orca yard-memory add                                                                                                                                                                                                                                                                                                                                                                                                     | index`（`--environment <server>` 写编排层主副本） |
| routerGatewayUrl 探活注入                          | `src/main/router-gateway/router-health.ts` + `router-gateway-wiring.ts`：在线时会话注入 `ANTHROPIC_BASE_URL=<gateway>`（默认 127.0.0.1:19974），离线回退 `~/.claude/settings.json` 的直连地址，未配置不注入；首次探测未返回时按在线算                                                                                                                                                                                                                                                                     |
| ~/.yard 数据根                                     | Yard 档的 `profileStateRoot` 映射 `~/.yard`（bots+memory，不与 Orca 共享）；store 启动时把旧 `%APPDATA%/yard/bots/*` 一次性迁入（幂等）。Electron userData 仍在 `%APPDATA%\yard`                                                                                                                                                                                                                                                                                                                          |
| TL 直接新建 bot（--direct）                        | `src/main/runtime/rpc/methods/bots-create-by-tl.ts`（token 鉴权、开关/角色/配额、createdBy 审计）、`src/main/bots/bot-tl-create-ledger.ts`（24h 持久账本）、Settings → Bots `BotTlCreateSettings.tsx`、`bots.update` bot token 防提权、来源徽标/非阻塞事件；口径见 `YARD-TEMPLATES.md` 与 FORK.md 补丁明细（默认关；配额 100/20/300；owner 终端也需开关且仅建 worker）                                                                                                                                    |
| TL 直接新建 bot（--direct）的 owner 终端与残留边界 | owner 终端 `orca bot create --direct` 也要求 Settings → Bots 开关开启；仅允许建 worker（不能建 lead/root、不接受 `--host-project`），不占 per-TL 配额但受全局总 bot 上限与临时放行约束，`createdBy` 记为 `{kind:'owner',at}`；owner 建 lead 用 New bot UI 或 root/lead bot 的 token 路径。残留风险：同时清空 `ORCA_BOT_TOOLS_TOKEN` 与 `ORCA_AGENT_SESSION_ID` 会按 owner 终端处理（既有「本机 CLI 即 owner」信任边界，仅去掉 token 不绕过；彻底封堵需 transport 级 bot 会话身份）。详见 FORK.md 补丁明细 |
| 品牌化                                             | `brand/` 目录（图标/文案，勿动）+ appId `com.lyhack.yard`                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| fork 项目身份                                      | `git-remote-identity.ts` origin 优先（upstream 其次）；`project-host-setup-projection.ts` gitRemoteIdentity 优先、upstream 仅兜底；启动迁移 `runtime-fork-origin-project-identity-migration.ts`（`forkOriginProjectIdentityMigrated` 标记，窗口 attach 后后台跑，probe 失败不写标记下轮重试）；旧记忆目录随 `migrateYardMemoryKey` / `yardMemory.migrateKey` 迁到新 key（manual key 不迁）                                                                                                                |

记忆键 `<memoryKey>`：git remote 归一成 `git:<host>/<path>`（https/ssh、`.git` 尾、host 大小写归一）；手工键 `manual:<value>`；无 remote `local:<projectId>`。落盘时键整体编码成**单个目录名**（`[`A-Za-z0-9._-`]` 之外全部 %XX，`:`→`%3A`、`/`→`%2F`），见 `src/shared/yard-memory/memory-fs.ts`。

## 4. digital-employees 的 bot 阵容与分工

| bot          | 角色                                     | 职责                                                                                                                                                                                                                                                    |
| ------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 总管家       | root（全局 TL，全机唯一）                | 唯一跨项目协调者：接用户任务→派给对应项目 TL / 专业 bot（`orca orchestration send --to bot:<名> --chat new --subject … --type handoff`）→收摘要汇总；独写自身 MEMORY.md（只放跨项目方法论，禁项目事实）；不动项目记忆索引（项目 TL 维护，无 TL 时代管） |
| 项目TL       | lead（hostProjects=[digital-employees]） | 收口共享记忆索引（YARD-TEMPLATES.md lead 模板）、派活/汇总、回执                                                                                                                                                                                        |
| MR评审专家   | worker                                   | GitLab MR 独立评审（分级发现 + 评分），SOUL 强调「只派发与汇总，评审本体交子代理」                                                                                                                                                                      |
| 开发工程师   | worker                                   | 功能开发与缺陷修复，含自测验证                                                                                                                                                                                                                          |
| 环境部署专家 | worker                                   | 内外网测试环境与部署的搭建、更新、值守（217 部署值守是其子聊天）                                                                                                                                                                                        |
| 发版工程师   | worker                                   | 终端与平台打包、发版流程、发布后核验                                                                                                                                                                                                                    |

用法口径：**短评审用子代理；多轮/大 MR 与 217 值守用子聊天**。模型路由：子代理经路由台 `router:<名>` 候选链；主会话/子聊天走完整 `ccs-claude` 模型名 + 额度回退。

## 5. 记忆参数卡

- bot 侧项目参数卡：`~/.yard/bots/<bot>/memory/projects/<key 分层>.md`，key 里 `:` 编码 `%3A`、`/` 保留为目录层（如 `git%3A2.26.200.173/aidig_team/digital-employees.md`）。
- 共享记忆索引：`~/.yard/memory/git%3A<host>%2F<path>/MEMORY.md`（整体编码，区别于参数卡的分层）。
- 参数卡放的是项目事实与工作口径，**不是凭证存放处**（token 一律走本地文件 + 环境变量指路）。

## 6. 路由台开发专章（重点）

- 仓：`C:\Users\liyong\.claude-tools\subagent-router`（GitHub AgentRouter，main 分支）。形态：Bun 后端（`backend/`，TypeScript）+ 原生前端（`backend/public/`）+ Go 托盘（`desktop/`）+ Inno 安装（`installer/`）。
- 安装位置 `C:\Software\SubagentRouter`；端口：**19973 面板 / 19974 代理**（`ROUTER_PORT`/`ROUTER_PROXY_PORT` 可覆盖）。
- 配置（`data/config.json`，键见 `backend/router.ts` `RouterConfig`）：`agents`（每子代理一份有序候选链，可混排多家）、`quotaFallback`（`enabled`/`preflight`/`maxSwitches`/`mainChain`——主会话候选链）、`cooldowns`（额度冷却，按「供应商::模型」）、`modelStatus`（可用性探测结论）、`health`（窗口/最少请求数/错误率阈值）、`concurrency`（`slowTokensPerSecond` + `capacityOverrides`）、`sleep`（空闲休眠）。
- 代理行为（`backend/proxy.ts`）：请求体 model 为 `router:<子代理名>` 时改写成路由台当前为该子代理选出的完整模型名；额度类 429（`使用上限`/`quota`/`usage limit` 正则，**不匹配普通每分钟限流**）触发回退——换候选链下一个可用模型重发并记冷却；`preflight` 在发出前发现冷却中直接换；上游地址读 `~/.claude/settings.json` 的 `ANTHROPIC_BASE_URL`（只读、缓存 5 秒；上游指向代理自己时回落 `127.0.0.1:15721`）。
- 测试：`cd backend && bun test`（367 条）；构建：`bash scripts/build.sh`（产物 `dist/`：后端 exe + Go 托盘 + 安装包）。
- 已知坑与修复（近期 git log / REPORT.md）：cc-switch 改名后旧模型残留主链 → 额度回退主链标出已不在目录的模型并提供一键替换；代理模式下账本里 requestedModel 是 `router:` 占位 → 按实际模型名反查唯一供应商；额度类 429 正则收窄（不再误伤 tx 每分钟限流）；tx TPM 限流不触发回退。
- 待做：主会话 profile 候选链（`router:dev` 之类写法）；write 角色硬鉴权；路由台设置/用量对接 Yard UI。

## 7. 待办与已知限制

- RPC 写索引的**角色鉴权 TODO**（当前靠 SOUL 约定，PreToolUse 钩子按 YARD-TEMPLATES.md 第 4 节「出现误写再上」）。
- 参数卡 `%3A` 与 memory 目录编码已统一为 %XX（分层 vs 整体两种形态，见 §5）。
- 项目 skill `mr-review`（digital-employees 仓 `.claude/skills/`）待 Yard bot 稳定后退役。
- wiring 层（`router-gateway-wiring.ts` 等）无直接单测（`router-gateway-wiring.test.ts` 存在但覆盖有限）。
- WebView2 轻壳：等本机切到 Yard 后再说。
- agent-hooks：Yard 与 Orca 各起一份实例（端口/token 各自独立，机制相同），非同一服务。
- FORK.md 已知限制：工作区模式下孤儿会话清扫的 `isLocalBotHomeDirectory` 判断失效，删 bot 后旧 chat 可能不被回收（只泄漏记录，不误删）。
- fork project identity：fork 仓库（同时有 origin/upstream）的 project id 取 origin 自身（如本仓 `github:ly1989abc/orca-modify`），不再归父仓 project；`repo.upstream` 仍用于 fork sync/头像/上游 issue 偏好。旧数据在窗口连接后一次性自动迁移（`repos/projects/projectHostSetups/bots/bot.json/共享记忆目录`）；候选同时扫描 upstream 元数据、旧 project 行/setup/持久引用与旧本地记忆目录（enrichment 已把 repo identity 刷成 origin 也可继续迁移）；probe 不可用/无 origin 不迁移不写 `forkOriginProjectIdentityMigrated` 标记，下次启动重试；候选旧 id 只按该 repo 自身 setup/旧行归属判定，真实 upstream 检出、非迁移兄弟仓（含无 identity/folder）或 pending fork 的旧 project 行/记忆/未定引用保持原 id（非 origin 探测也按保留旧 id 结算），fork 拆分只复制设置并改有上下文引用；同一旧 project 派生多 fork 时设置复制给各 fork、引用按 repo/setup/workspace 归属，共享旧记忆只迁给首个目标并记录 warning；异步记忆迁移期间会重算 plan，草稿 bot 不写镜像；bot.json 镜像失败保留 `forkOriginProjectIdentityBotMirrorSyncPending` 下轮只重试镜像。旧分层记忆目录（`<root>/git/<host>/...`）随迁移并入编码目录。

## 8. 上游同步步骤

```bash
git fetch upstream --tags
git checkout fork/stable
git merge upstream/main        # 冲突时：我们的补丁优先保留，再回头核对上游语义（按 FORK.md 补丁清单判断）
pnpm install                   # lockfile 变更时
pnpm run typecheck && pnpm test
```

合并后锚点 grep（`workspace`、`memoryRole`、`yardMemory`、`routerGatewayUrl`、`~/.yard` 等关键词）确认补丁未被上游改动冲掉，再覆盖安装新构建。

### v1.4.326 同步后的新机制（PR #34）

- `OrcaRuntimeService` 已拆为 `runtime.parts.*`（`bots`/`host`/`mail`/`orchestration`/`recovery`/`chats`/`chatHost`/`workers` 等）；fork 代码与测试 stub 统一按 parts 访问。
- RPC 方法在源码 `defineMethod` 内声明 `callers: { phone, teammate }`；`teammate-method-classes.json` 已删除，`declared-rpc-callers.generated.ts` 由 `pnpm generate:rpc-params-catalog` 生成（禁止手改）。fork 独有方法的声明见 FORK.md。
- 新增 `check-ipc-rpc-twin-ratchet.mjs`：PR base 无 `declared-rpc-callers.generated.ts` 时回退读取 base 的 `rpc-params-catalog.generated.ts` 方法名，避免旧 base 误报。
- Windows Bun AOT 采用上游 #86615 安全口径：只运行安装包内签名的 bundled runtime，不识别/不运行 userData 未签名下载副本；macOS/Linux 保留 Yard 无资产 `unavailable` 回退与显式重试。
- 已知残差：`bun-aot-runtime-lifecycle.test.ts` 2 条上游 Windows-only 测试本机失败（Linux CI 通过）；`teammate-connectors.test.ts` Windows `afterAll` 临时目录 `EBUSY`。

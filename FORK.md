# Orca Fork 维护说明

本仓库是 [stablyai/orca](https://github.com/stablyai/orca) 的 fork（origin = `ly1989abc/orca-modify`）。
我们在上游基础上长期维护两类改动：**bot 工作区（workspace）** 与 **智能体路由台（router）集成**。

## 分支模型

| 分支          | 用途           | 规则                                                 |
| ------------- | -------------- | ---------------------------------------------------- |
| `main`        | 上游镜像       | 只允许 fast-forward 跟随 `upstream/main`，不直接提交 |
| `fork/stable` | 我们的长期分支 | = 上游 main + 我们的补丁；打包发版只从这里出         |
| `feat/*`      | 功能分支       | 从 `fork/stable` 切，跑完测试合回 `fork/stable`      |

## 同步上游（每轮）

```bash
git fetch upstream --tags
git checkout fork/stable
git merge upstream/main          # 冲突时：我们的补丁优先保留，再回头核对上游语义
pnpm install                     # lockfile 变更时
pnpm run typecheck && pnpm test  # 门禁
```

## 补丁保留原则

1. 我们的改动尽量集中、可枚举；**必须动上游核心文件时，在 `FORK.md 的「补丁清单」` 记「文件 → 改了什么 → 为什么」**，合并冲突时按这张表判断。
2. 不修改上游的许可证、遥测声明与更新器配置以外的安全相关文件。
3. 发版前必须删掉安装目录里的 `resources/app-update.yml`（或打包时排除），防止被上游官方版覆盖——2026-12-14 已被覆盖过一次（1.4.214 → 1.4.309）。

## 构建（Windows）

依赖：Node 24、pnpm 12、Python 3、**VS 2022 Build Tools（C++ 工作负载）**、**Rust（MSVC 工具链）**。

```bash
pnpm -C mobile install --frozen-lockfile     # build:mobile-web 需要
pnpm run build:win                            # typecheck + 打包 + electron-builder
```

> electron-builder 的 `beforePack` 会用 C++ 编 `journal-file-lock`/`orca-sidecar`、用 cargo 编 `native/orca-terminal-host`，
> 所以必须在 `vcvars64` 环境里、且 `~/.cargo/bin` 在 PATH 上运行。

## 我们维护的功能（长期保留）

- **bot 工作区**：bot 可配置 `workspace`，会话 cwd 指向项目目录 → Claude Code 自动记忆、项目 AGENTS.md、skills、MCP 全部原生生效。
- **路由台集成**：本地代理（默认 127.0.0.1:19974）接管模型选择与额度回退；Orca 会话通过 `ANTHROPIC_BASE_URL` 指向它。

## 补丁清单

| 功能         | 主要文件                                                                                                                                                                                              | 说明                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| bot 工作区   | `src/shared/bots/bot-record-schemas.ts`、`src/shared/rpc-contract/bots-lifecycle-params.ts`、`src/shared/rpc-contract/bots-params.ts`、`src/main/bots/bot-new-record.ts`、`src/main/bots/bot-home.ts` | 记录字段 `workspace?: string`（绝对路径），`null` 清除                            |
| 工作区生效   | `src/main/runtime/session-tabs/chat/structured-session-create-support.ts`                                                                                                                             | 新 chat 的 `hostLaunchDirectory` 优先取 bot.workspace；非法/不存在时回退 bot home |
| 人格文件位置 | `src/main/bots/bot-preamble.ts`、`bot-session-instructions.ts`、`bot-structured-session-wiring.ts`                                                                                                    | SOUL/MEMORY 始终从 bot home 读，不随 cwd 漂移                                     |
| bot 自有工具 | `src/main/mcp-servers/session-mcp-launch.ts`、`bot-structured-session-wiring.ts`                                                                                                                      | `.orca/bot-tools.json` 从 bot home 读，`keepFor.cwd` 仍用会话 cwd                 |
| 自动化       | `src/main/automations/bot-run-target.ts`                                                                                                                                                              | 自动化 precheck 的 `cwd` 跟随 workspace                                           |

**已知限制**：孤儿会话清扫（`bot-finished-chat-eligibility.ts`）用 `isLocalBotHomeDirectory(record.launchDirectory)` 判断「属于 bot 的聊天」，工作区模式下该判断会失效，删除 bot 后其旧 chat 可能不被回收（只泄漏记录，不误删）。

## 共享记忆（多 bot 同一 workspace）

同一个 workspace（项目目录）下可以有多个 bot，它们共用 Claude Code 的项目记忆
（`~/.claude/projects/<cwd 编码>/memory/`）。写权限按角色拆开：

| 角色                                      | 允许写                                                                       | 禁止                  |
| ----------------------------------------- | ---------------------------------------------------------------------------- | --------------------- |
| **TL（主持人，每个 workspace 最多一个）** | `MEMORY.md` 索引；可整理、去重、合并各 bot 的事实文件                        | —                     |
| **Worker（其余 bot）**                    | 只写**自己的**事实文件 `memory/<bot名>-<topic>.md`，且只新建、不改别人的文件 | 不改 `MEMORY.md` 索引 |

### 为什么这样拆

- 索引是唯一被多方并发写的东西，收成单写者就没有覆盖问题；
- 事实文件按 `<bot名>-<topic>.md` 命名，天然不撞名；
- TL 定期扫描 `memory/*.md`，把新条目并进 `MEMORY.md`（去重、排序、必要时合并成规范 topic 文件）。

### worker 的流程

1. 干活过程中判断「这条值得长期记」→ 新建 `memory/<bot名>-<topic>.md`（一条事实一个文件，带日期）；
2. 结束前给 TL 发回执（`worker_done` 的 body 或 `orca orchestration send --to bot:<TL> --type handoff`），列出新增文件名；

### TL 的流程

1. 收到回执 → 读对应事实文件 → 去重（`MEMORY.md` 已有同义条目不重复）→ 写进索引；
2. 回执给 worker：「已收录 / 已存在 / 拒收（理由）」；
3. 索引保持一行一条 + 钩子，内容仍留在事实文件里。

### 硬约束（可选，后续实现）

PreToolUse 钩子：worker 会话（Orca 注入 `YARD_BOT_ROLE=worker`）对 `MEMORY.md` 的 Write/Edit 直接拒绝；
TL 不设该变量或设 `lead`。当前先用 SOUL 约定，出现误写再上钩子。

## 安装与升级（覆盖更新，不卸载）

- **升级一律覆盖安装**：先退出运行中的 Yard（`Stop-Process Yard`），再静默运行新安装包（`yard-windows-setup.exe /S`）；**不要走「卸载再装」**，卸载会清掉快捷方式与文件关联。
- 安装包在 `afterPack` 阶段**主动删除 `resources/app-update.yml`**：electron-updater 没有配置文件就不会去拉 `stablyai/orca` 的官方版本。官方 Orca（`Programs\orca`）那边的同一文件也已手动删除并保持删除。
- 因此升级节奏完全由我们自己控制：拉上游 → 合入 `fork/stable` → 重新打包 → 覆盖安装。

### 将来（自有更新服务端）

现在安装包不带 `app-update.yml`，等于**关闭更新**。等我们有自建更新服务端后，再按下面恢复：

1. 在 `config/electron-builder.config.cjs` 配 `publish` 指向我们的服务端（generic 提供方，`url` 用我们自己的域名）；
2. 去掉 `afterPack` 里删除 `app-update.yml` 的那一行——安装包会带上一份指向**我们服务端**的配置；
3. 服务端按 electron-updater 约定发布 `latest.yml` + 安装包；签名为自有（或暂不签，但必须锁死源，不能回落到 stablyai/orca）。
4. 升级前仍按「退出进程 → 覆盖安装」执行，不卸载。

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

| 功能                   | 主要文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 说明                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bot 工作区             | `src/shared/bots/bot-record-schemas.ts`、`src/shared/rpc-contract/bots-lifecycle-params.ts`、`src/shared/rpc-contract/bots-params.ts`、`src/main/bots/bot-new-record.ts`、`src/main/bots/bot-home.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 记录字段 `workspace?: string`（绝对路径），`null` 清除                                                                                                                                                                                                                                                               |
| 工作区生效             | `src/main/runtime/session-tabs/chat/structured-session-create-support.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 新 chat 的 `hostLaunchDirectory` 优先取 bot.workspace；非法/不存在时回退 bot home                                                                                                                                                                                                                                    |
| 人格文件位置           | `src/main/bots/bot-preamble.ts`、`bot-session-instructions.ts`、`bot-structured-session-wiring.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | SOUL/MEMORY 始终从 bot home 读，不随 cwd 漂移                                                                                                                                                                                                                                                                        |
| bot 自有工具           | `src/main/mcp-servers/session-mcp-launch.ts`、`bot-structured-session-wiring.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `.orca/bot-tools.json` 从 bot home 读，`keepFor.cwd` 仍用会话 cwd                                                                                                                                                                                                                                                    |
| 自动化                 | `src/main/automations/bot-run-target.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 自动化 precheck 的 `cwd` 跟随 workspace                                                                                                                                                                                                                                                                              |
| 共享记忆三级角色       | `bot-record-schemas.ts`、`bots-lifecycle-params.ts`、`bots-params.ts`、`bot-new-record.ts`、`bot-home.ts`（降级 + bot.json 镜像）、`bot-project-runtime-env.ts`（YARD_BOT_ROLE）、`bot-workspace-directory.ts`（projectOfLaunchDirectory）、`bot-project-memory.ts`（yard-memory 注入）、`rpc/methods/bots-update.ts`、`cli/bots/bot-set.ts`、`cli/specs/bot.ts`、`BotProjectBindingGroup.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `memoryRole` root/lead/worker + `hostProjects`；角色按 hostProjects×会话目录判定；项目记忆 `~/.yard/memory/<memoryKey>` 注入 preamble（memoryKey=git remote 身份归一，见「记忆三层」）                                                                                                                               |
| bot home 挪到 ~/.yard  | `src/main/bots/profile-state-root.ts`、`src/main/persistence/loading-store/store.ts`（启动迁移）、`yard-bots-root-migration.ts`（新增）、`bot-presentation.ts`、`cli/specs/bot.ts`、`bot-record-schemas.ts`、`bot-group-record-schema.ts`、`connector-host-install.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Yard 标准档（appData/yard）的 `profileStateRoot` 映射到 `~/.yard`（不进 `~/.orca`，不与 Orca 共享 bots）；store 加载时一次性把旧 `%APPDATA%/yard/bots/*` 移进 `~/.yard/bots/` 并改写隐藏 Bots 组 `parentPath` 与 folder workspace `folderPath`（幂等、目标已存在不覆盖）；连带改 UI/CLI/注释里的 `~/.orca/bots` 字样 |
| fork 项目身份取 origin | `src/shared/git/remotes/git-remote-identity.ts`、`src/shared/project/host-setup/project-host-setup-projection.ts`、`src/shared/project/host-setup/imported-folder-project-identity.ts`、`src/main/persistence/loading-store/profile-loading/fork-origin-project-identity-migration.ts`（新增，拆 plan/apply 支撑文件）、`src/main/persistence/loading-store/project-catalog/fork-origin-project-identity-migration-operations.ts`（新增）、`src/main/persistence/loading-store/store-domain-composition.ts`、`src/main/runtime/repositories/runtime-fork-origin-project-identity-migration.ts`（新增）、`src/main/runtime/construction/runtime-store-contract.ts`、`src/main/runtime/construction/lazy-runtime-host-controllers.ts`、`src/main/runtime/client/events/runtime-notifier-binding.ts`、`src/shared/settings/yard-memory-settings.ts`、`src/shared/settings/default-global-settings.ts`、`src/shared/yard-memory/memory-key-migration.ts`（新增）、`src/shared/rpc-contract/yard-memory-params.ts`、`src/main/runtime/rpc/methods/yard-memory.ts`、`src/main/bots/bot-project-memory-io.ts`、`src/main/bots/bot-project-memory-remote.ts`、`src/main/runtime/rpc/callers/teammate-method-classes.json` | fork 仓库 project id 取 origin（fork 自身），upstream 仅作 fork 元数据；启动后一次性探测+迁移 repo/project/setup/bot/记忆目录/bot.json，新增 `yardMemory.migrateKey` 远程记忆迁移 RPC（详见下方专门说明）                                                                                                            |

### fork 项目身份取 origin（上游核心文件改了什么 / 为什么）

| 文件                                                                                                                                                                                                                                                                    | 改了什么                                                                                                                                                                               | 为什么                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `src/shared/git/remotes/git-remote-identity.ts`                                                                                                                                                                                                                         | `primaryRemoteSortKey` 改 `origin → 0`、`upstream → 1`、其他 → 2                                                                                                                       | fork 的 origin 才是自身仓库；upstream 只是 fork 元数据，不能决定 project identity                                                    |
| `src/shared/project/host-setup/project-host-setup-projection.ts`                                                                                                                                                                                                        | `getProjectProviderIdentity` 改为 `gitRemoteIdentity` 优先，无则回退 `repo.upstream`、`repoIcon`                                                                                       | 只在远程身份缺失时才用 upstream 兜底；非 fork 仓库结果不变                                                                           |
| `src/shared/project/host-setup/imported-folder-project-identity.ts`                                                                                                                                                                                                     | 改写不匹配错误文案：明确 fork 归属自身 project，删除「add as upstream」误导提示                                                                                                        | fork 文件夹只能匹配自己的 project；选父仓 project 时明确拒绝                                                                         |
| `src/main/persistence/loading-store/profile-loading/fork-origin-project-identity-migration.ts`（新增，含 plan/apply 支撑文件）                                                                                                                                          | 纯状态规划/应用：repo identity、projects 合并/改名、防御性 projectId 重映射、记忆 key 迁移计划                                                                                         | 幂等、可单测的持久化迁移核心                                                                                                         |
| `src/main/persistence/loading-store/project-catalog/fork-origin-project-identity-migration-operations.ts`（新增）、`store-domain-composition.ts`                                                                                                                        | 新增 store 方法 `applyForkOriginProjectIdentityMigration`，走 `scheduleFullProfileSave`                                                                                                | 迁移写状态走既有 queue/persist 机制，避免并发写坏；不挤占上游 project-collection 文件                                                |
| `src/main/runtime/repositories/runtime-fork-origin-project-identity-migration.ts`（新增）                                                                                                                                                                               | 启动异步任务：探测 origin、迁移本地/远端记忆、更新 bot.json、写 marker、失败重试                                                                                                       | 探测是异步 git 读取，不能阻塞加载；失败不落 marker 下次重试                                                                          |
| `src/main/runtime/construction/runtime-store-contract.ts`、`lazy-runtime-host-controllers.ts`、`src/main/runtime/client/events/runtime-notifier-binding.ts`                                                                                                             | 在 `setNotifier` 时启动一次性迁移任务并挂 runtime 通知/缓存失效                                                                                                                        | 窗口连接后后台执行，成功通知前端刷新 repos/projects/bots                                                                             |
| `src/shared/settings/yard-memory-settings.ts`、`default-global-settings.ts`                                                                                                                                                                                             | 新增 `forkOriginProjectIdentityMigrated` 一次性标记，默认 `false`                                                                                                                      | 保证只探测/迁移一次；旧 profile 自动补默认值                                                                                         |
| `src/shared/yard-memory/memory-key-migration.ts`（新增）、`yard-memory-params.ts`、`src/main/runtime/rpc/methods/yard-memory.ts`、`src/main/bots/bot-project-memory-io.ts`、`bot-project-memory-remote.ts`、`src/main/runtime/rpc/callers/teammate-method-classes.json` | 新增 `migrateYardMemoryKey`（移动/合并/冲突保留/MEMORY.md 头替换）与 `yardMemory.migrateKey` RPC 及远程调用助手；把 `yardMemory.*` 与 `routerGateway.status` 登记为 teammate `refused` | memoryHost 启用时在主副本侧迁移记忆 key；本机 `memoryHost=null` 时本地执行同一逻辑；新 RPC 必须进 teammate 方法分类表（census 测试） |

**已知限制**：孤儿会话清扫（`bot-finished-chat-eligibility.ts`）用 `isLocalBotHomeDirectory(record.launchDirectory)` 判断「属于 bot 的聊天」，工作区模式下该判断会失效，删除 bot 后其旧 chat 可能不被回收（只泄漏记录，不误删）。

## 共享记忆（三级角色 + 三层记忆）

### 记忆三层

| 层                                  | 位置                                                                             | 谁写                                         |
| ----------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------- |
| **项目记忆**（跨 bot、跨机器共享）  | `~/.yard/memory/<memoryKey>/MEMORY.md`（索引）+ `<bot名>-<topic>.md`（事实文件） | 索引仅该项目 TL（或 root）；事实文件各自新建 |
| **CC 自动记忆**（Claude Code 原生） | `~/.claude/projects/<cwd 编码>/memory/`                                          | 机器本地草稿，谁都能写，不作共享事实源       |
| **bot 记忆**（bot 自身 MEMORY.md）  | bot home（`~/.yard/bots/<folder>/MEMORY.md`）                                    | 仅 root；lead/worker 不碰                    |

项目记忆不放 git，不在任何仓库里；写入有两条通道：agent 自己的文件工具按注入路径操作，
或执行环境用 `orca yard-memory add|index`（不带 `--environment` 写本机记忆根，带
`--environment <server>` 写编排层主副本）。会话 preamble 会注入「Project memory」一节，
含绝对路径与写入规则。

`<memoryKey>` 是项目身份的归一键（`src/shared/project/project-memory-key.ts`）：
项目 git remote 归一成 `git:<host>/<path>`（https/ssh、`.git` 尾、host 大小写都归一）；
`config.memoryKey` 手工键归一成 `manual:<value>`（仅 `[A-Za-z0-9._-]`）；无 remote 是
`local:<projectId>`。`:` 在 Windows 目录名里非法，落盘时前缀变目录层
（`local:p1` → `~/.yard/memory/local/p1`）；读取兼容旧 `<projectId>` 目录，不强行移动。

两层主副本：编排层 runtime 暴露 `yardMemory.read/writeFact/writeIndex` RPC
（`src/main/runtime/rpc/methods/yard-memory.ts`），全局设置 `memoryHost`（默认空=本机即
主副本）命名一台已保存 server 时，会话注入先向它调 `yardMemory.read`，失败回退本机缓存
目录并告警——同一 repo 在多台机上共享一份记忆。

### 角色三级（`memoryRole`）

- **root**（全局 TL，全机唯一）：维护所有项目的记忆索引 + 自己的 MEMORY.md；
  把某 bot 提为 root 时，其他 root 自动降为 lead（保留其 hostProjects）。
- **lead**（项目 TL，单项目唯一）：维护 `hostProjects` 列出的项目索引；
  把 bot 提为 lead 时，其认领的项目会从其他 lead 的 hostProjects 摘除（其余项目保留，
  失去全部项目的降为 worker）。root 隐含所有项目的 lead 权限，不必列 hostProjects。
- **worker**（缺省）：索引只读，只新建自己的事实文件并回执 TL。

会话角色注入 `YARD_BOT_ROLE`：root 恒为 `root`；否则 chat 目录落在 bot `hostProjects`
某项目的仓库路径下为 `lead`，其余为 `worker`。CLI 配置：

```bash
orca bot set --bot <名> --memory-role root|lead|worker|-   # - 清除（读作 worker）
orca bot set --bot <名> --host-project <projectId>         # 追加，可重复
orca bot set --bot <名> --host-project-clear              # 清空（可与追加同用，先清后加）
```

### worker 的流程

1. 干活过程中判断「这条值得长期记」→ 在项目记忆目录新建 `<bot名>-<topic>.md`（一条事实一个文件，带日期）；
2. 结束前给 TL 发回执（`worker_done` 的 body 或 `orca orchestration send --to bot:<TL> --type handoff`），列出新增文件名。

### TL 的流程

1. 收到回执 → 读对应事实文件 → 去重（索引已有同义条目不重复）→ 写进该项目索引（一行一条 + 钩子词）；
2. 回执给 worker：「已收录 / 已存在 / 拒收（理由）」。

SOUL 模板（root/lead/worker 三个片段 + hooks 兜底约定）见仓库根 `YARD-TEMPLATES.md`。

### 硬约束（可选，后续实现）

PreToolUse 钩子：按 `YARD_BOT_ROLE` 拦 worker 写各项目 MEMORY.md（见 `YARD-TEMPLATES.md` 第 4 节）。
当前先用 SOUL 约定，出现误写再上钩子。

## 安装与升级（覆盖更新，不卸载）

- **升级一律覆盖安装**：先退出运行中的 Yard（`Stop-Process Yard`），再静默运行新安装包（`yard-windows-setup.exe /S`）；**不要走「卸载再装」**，卸载会清掉快捷方式与文件关联。
- **更新通道 = 自有 fork 仓库**（`ly1989abc/orca-modify` 的 GitHub Releases）：`config/electron-builder.config.cjs` 的 `publish` 与 `src/shared/updater/release-channel.ts` 的 `MAIN_RELEASE_REPO` 都指向它，安装包携带的 `app-update.yml` 与运行时代码里的 feed（`updater-setup.ts` 等）同源；官方 `stablyai/orca` 通道不再生效。
- 发版：`--publish always` 打出的 release 为 **draft**；GitHub 的 `releases/latest` 只认已发布的 release，**要点「Publish」发布后才对存量安装可见**。
- 升级节奏：拉上游 → 合入 `fork/stable` → 重新打包发 release → 发布（publish）→ 客户端检查更新走覆盖安装。
- 本机旧 stablyai 通道的更新缓存（`%LOCALAPPDATA%\orca-updater`、`%LOCALAPPDATA%\yard-updater`）已删除；若旧版 Yard 再弹「可用更新 Orca v1.4.312」，直接忽略，装上新构建即消失。
- 官方 Orca（`Programs\orca`）侧的 `app-update.yml` 仍保持删除，避免它自我更新。

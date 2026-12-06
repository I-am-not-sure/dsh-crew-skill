# DSH Crew 改版 · 实时读取与运行中纠偏

[English](README.en.md)

在 Windows 上从 Codex 委派任务给本机 DeepSeek Harness（DSH）。长任务可以先拿到 Job ID，再查看进度、补充指令、续聊或取消。当前 Codex 会话没有直接挂载 Crew MCP 时，技能自带的 Node.js 脚本可以调用同一个本地 Hub。

本仓库包含完整的 DSH Crew 插件及配套的 Codex 技能。克隆本仓库即可在本地打包并安装改版。安装仍需要 DeepSeek Harness 和标准运行时依赖。感谢 [ZSeven-W](https://github.com/ZSeven-W) 创建和维护 [ZSeven-W/dsh-crew](https://github.com/ZSeven-W/dsh-crew)。改版基于上游 `0.1.0-rc.15`，提交 [`b00cc6d`](https://github.com/ZSeven-W/dsh-crew/commit/b00cc6d039cdecf8563b8863aa4b5404285f6e83)。

## 改版功能

- **实时读取**。按需查看已提交的消息、终端命令及工具状态，并在 Hub 提供时读取正在生成的文字。
- **运行中纠偏**。沿用原 Job ID，将补充指令交给运行中的 DSH 会话。正在执行的工具可以先完成，模型在下一步收到指令。回执提供消息 ID，可以追踪从待处理到进入会话的状态。
- **同一会话续聊**。保留 Job ID 和 Session ID，任务结束后仍可在原会话继续。`ds-flash` 和 `ds-pro` 角色会报告这两个 ID。
- **模型兼容**。派工时使用 `effort: "auto"` 让模型使用自身默认推理设置。百炼 Qwen4 Max 已用此方式实测。

## 环境要求

- Windows、Codex、运行中的 DeepSeek Harness Desktop。
- 本地打包需要 Node.js 24 所附带的 npm。仓库已包含 Web 客户端和 MCP 构建产物。
- 使用 CLI 回退时，安装 Node.js 24，并确保 `node` 在 `PATH` 中。脚本使用 DSH Desktop profile 内的 Crew MCP shim，默认路径为 `~/.dsh/profiles/desktop/node_modules/@zseven-w/dsh-crew/src/server.mjs`。
- 可选安装 [Zstandard CLI](https://github.com/facebook/zstd/releases)，使 `zstd` 出现在 `PATH` 中。若 Hub 返回 Session ID 但缺少实时 `activity`，CLI 可尝试从同一会话的本地日志读取已保存的活动。

## 克隆并安装改版插件

先启动一次 DSH Desktop 来初始化 `desktop` profile，再完全退出应用。在 PowerShell 中执行下列命令。`dsh` 使用 DSH Desktop 提供的 CLI。若它不在 `PATH` 中，通过桌面应用的 CLI 安装入口启用，或使用安装目录内 `resources\runtime\cli\bin\dsh.cmd` 的完整路径。

```powershell
git clone https://github.com/I-am-not-sure/dsh-crew-skill.git
Set-Location dsh-crew-skill
$archive = (npm pack --ignore-scripts --json | ConvertFrom-Json)[0].filename
if ($LASTEXITCODE -ne 0 -or !$archive) { throw '插件打包失败' }
dsh plugin --profile desktop add (Resolve-Path -LiteralPath $archive).Path --ignore-scripts
```

改版沿用 `@zseven-w/dsh-crew` 的内部包名，以便 DSH 扩展清单和宿主集成识别。向同一个 profile 安装会替换该 profile 当前的 Crew 版本。安装后重启 DSH Desktop，在插件列表中确认版本 `0.1.0-rc.15.iamnotsure.1`，并在 DSH 内配置可用模型。

如果只使用 DSH Web，可以将安装命令里的 `desktop` 换成 `web`，然后运行 `dsh web`。下方 Codex 技能的 CLI 自动发现针对 Windows Desktop profile。

## 安装 Codex 技能

在 PowerShell 中执行。若目标目录已有自定义版本，先备份该目录，再更新文件。

```powershell
$skillDir = Join-Path $env:USERPROFILE '.agents\skills\dsh-crew'
New-Item -ItemType Directory -Force -Path (Join-Path $skillDir 'scripts') | Out-Null
Copy-Item -LiteralPath 'skills/dsh-crew/SKILL.md' -Destination $skillDir
Copy-Item -LiteralPath 'skills/dsh-crew/scripts/crew.mjs','skills/dsh-crew/scripts/session-journal.mjs' -Destination (Join-Path $skillDir 'scripts')
```

打开新的 Codex 会话，使用 `$dsh-crew`。示例请求为“`$dsh-crew` 用 Flash 计算这些示例数据的平均值并返回结果”，或者“`$dsh-crew` 查看 `hub-…` 的当前进度”。

## CLI 快速开始

保持 DSH Desktop 运行。每次调用通过标准输入传入一个 UTF-8 JSON 对象。

```powershell
$crew = Join-Path $env:USERPROFILE '.agents\skills\dsh-crew\scripts\crew.mjs'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

@{ action = 'status' } | ConvertTo-Json -Compress | node $crew

$job = @{ action = 'spawn'; task = '只回复 CREW_OK。'; tier = 'flash' } |
    ConvertTo-Json -Compress | node $crew | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw ($job | ConvertTo-Json -Compress) }

@{ action = 'result'; job_id = $job.id; wait_seconds = 10 } |
    ConvertTo-Json -Compress | node $crew
```

| 操作 | 用途 | 常用参数 |
| --- | --- | --- |
| `status` | 检查 Hub 连接、发现方式和 MCP 工具列表 | 无 |
| `jobs` | 列出 MCP shim 可见的任务 | 无 |
| `spawn` | 后台派工，返回 Job ID 和 Session ID | `task`、`tier`、`cwd` |
| `run` | 派工并等待一段时间，仍在运行时返回任务状态 | `task`、`tier`、`cwd`、`wait_seconds` |
| `result` | 查看快照或等待结果 | `job_id`、`wait_seconds`，传 `0` 立即查看 |
| `followup` | 给原任务补充指令，或在完成后续聊 | `job_id`、`task`、`wait_seconds` |
| `cancel` | 取消指定的 Hub 任务 | `job_id` |

`run` 和 `spawn` 默认使用 Flash 档和当前工作目录。可以显式指定 `tier: "pro"`，或同时提供 DSH 已配置的 `provider`、`model` 覆盖当前请求的模型。`effort` 支持的值取决于所用 Crew MCP 和 Hub 版本。

## 兼容性与错误处理

- `status` 成功表示 CLI 找到了本机 Hub 并取得了 MCP 工具列表。真正的派工还依赖 DSH 已配置的模型。`hub_source` 显示使用了保存的地址还是通过 DSH Desktop 进程发现 Hub。
- 运行中追问、消息回执、`assistant_stream` 及 `effort: "auto"` 需要同时加载本仓库的 Hub 和 MCP。Qwen4 Max 的实测组合为 `provider: "bailian-tpp"`、`model: "qwen4-max"`、`effort: "auto"`。
- CLI 错误在标准输出返回 JSON，常见字段有 `error`、`stage` 和 `tool`。`read_hub_config` 阶段的 `EPERM` 表示当前进程无法读取本机 Crew 配置。若受 Codex 沙箱限制，通过当前会话的权限审批处理。
- 等待超时后，先用原 Job ID 查询。若还没拿到 ID，先用 `jobs` 按工作目录和任务内容找回。Hub 重启后，旧 Job ID 可能无法查询，即使 DSH 界面仍保留会话。
- `cancel` 退出码为 `0` 时，返回状态为 `cancelled`。之后用 `result` 查询该任务仍会得到 `cancelled`，同时以 `1` 退出。自动化应结合 JSON 状态和退出码判断结果。

## 验证与反馈

在仓库根目录运行语法检查，再按快速开始验证连接、派工和结果查询。

```powershell
node --check skills/dsh-crew/scripts/crew.mjs
node --check skills/dsh-crew/scripts/session-journal.mjs
```

报告改版问题时，请附上 Windows、Node.js、DSH、Crew 版本和脱敏后的 CLI 错误。原版文档可在上游仓库查看。 [上游 README](https://github.com/ZSeven-W/dsh-crew/blob/b00cc6d039cdecf8563b8863aa4b5404285f6e83/README.md)

## 许可证与致谢

本仓库采用 [MIT License](LICENSE)，并保留上游的原始版权声明。DSH Crew 原插件由 [ZSeven-W](https://github.com/ZSeven-W) 开发和维护。运行中纠偏、实时活动和 Codex 集成改动由 [I-am-not-sure](https://github.com/I-am-not-sure) 设计与测试，AI 协助实现。 [上游仓库](https://github.com/ZSeven-W/dsh-crew)

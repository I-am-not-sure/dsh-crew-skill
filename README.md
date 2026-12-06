# DSH Crew Skill for Codex

在 Windows 上从 Codex 委派任务给本机 DeepSeek Harness（DSH）。长任务可以先拿到 Job ID，再查看进度、补充指令、续聊或取消。当前 Codex 会话没有直接挂载 Crew MCP 时，技能自带的 Node.js 脚本可以调用同一个本地 Hub。

本仓库发布 Codex 技能和 CLI 包装脚本。任务执行、模型配置、工作会话和权限由上游 **DSH Crew 插件**提供。感谢 [ZSeven-W](https://github.com/ZSeven-W) 创建和维护 [ZSeven-W/dsh-crew](https://github.com/ZSeven-W/dsh-crew)，npm 包为 `@zseven-w/dsh-crew`。

## 环境要求

- Windows、Codex、运行中的 DeepSeek Harness Desktop。
- 在 DSH Desktop 的插件页面安装 `@zseven-w/dsh-crew`，并按[上游安装说明](https://github.com/ZSeven-W/dsh-crew/blob/HEAD/README.zh.md#安装)配置 Hub 和模型。若 Codex 已直接提供 Crew MCP 工具，技能会优先使用这些工具。
- 使用 CLI 回退时，安装 Node.js 24，并确保 `node` 在 `PATH` 中。脚本使用 DSH Desktop profile 内的 Crew MCP shim，默认路径为 `~/.dsh/profiles/desktop/node_modules/@zseven-w/dsh-crew/src/server.mjs`。
- 可选安装 [Zstandard CLI](https://github.com/facebook/zstd/releases)，使 `zstd` 出现在 `PATH` 中。若 Hub 返回 Session ID 但缺少实时 `activity`，CLI 可尝试从同一会话的本地日志读取已保存的活动。

## 安装技能

在 PowerShell 中执行。若目标目录已有自定义版本，先备份该目录，再更新文件。

```powershell
git clone https://github.com/I-am-not-sure/dsh-crew-skill.git
Set-Location dsh-crew-skill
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
- 运行中追问、消息排队回执、`assistant_stream` 以及 `effort: "auto"` 依赖 Hub 和 shim 的功能。完整端到端测试在 Windows、Node.js 24 和带本地增强的 Crew `0.1.0-rc.15` 上完成。上游版本是否支持某项能力，请以实际工具列表和响应为准。使用带兼容增强的版本时，Qwen4 Max 的实测组合为 `provider: "bailian-tpp"`、`model: "qwen4-max"`、`effort: "auto"`。
- CLI 错误在标准输出返回 JSON，常见字段有 `error`、`stage` 和 `tool`。`read_hub_config` 阶段的 `EPERM` 表示当前进程无法读取本机 Crew 配置。若受 Codex 沙箱限制，通过当前会话的权限审批处理。
- 等待超时后，先用原 Job ID 查询。若还没拿到 ID，先用 `jobs` 按工作目录和任务内容找回。Hub 重启后，旧 Job ID 可能无法查询，即使 DSH 界面仍保留会话。
- `cancel` 退出码为 `0` 时，返回状态为 `cancelled`。之后用 `result` 查询该任务仍会得到 `cancelled`，同时以 `1` 退出。自动化应结合 JSON 状态和退出码判断结果。

## 验证与反馈

在仓库根目录运行语法检查，再按快速开始验证连接、派工和结果查询。

```powershell
node --check skills/dsh-crew/scripts/crew.mjs
node --check skills/dsh-crew/scripts/session-journal.mjs
```

提交技能问题时，请附上 Windows、Node.js、Crew 版本和脱敏后的 CLI 错误。Hub、模型路由或插件安装的问题可以到[上游 Issues](https://github.com/ZSeven-W/dsh-crew/issues)反馈。

## 许可证与致谢

本仓库采用 [MIT License](LICENSE)，并保留上游的原始版权声明。DSH Crew 原插件由 [ZSeven-W](https://github.com/ZSeven-W) 开发和维护。上游代码、安装说明及版本历史见 [ZSeven-W/dsh-crew](https://github.com/ZSeven-W/dsh-crew)。

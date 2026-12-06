# DSH Crew with Live Activity and In-Turn Steering

[简体中文](README.md)

Delegate tasks from Codex on Windows to a local DeepSeek Harness (DSH) worker. Start a long task, capture its Job ID, then inspect progress, steer it while it runs, continue the same conversation, or cancel it. When Crew MCP tools are unavailable in the current Codex session, the included Node.js CLI connects to the same local Hub.

This repository includes the complete modified DSH Crew plugin and its companion Codex skill. Clone this repository to package and install the plugin locally. DeepSeek Harness and the plugin’s standard runtime dependencies are required.

## What this edition adds

- **Live activity.** Inspect committed messages, terminal commands, tool events, and partial assistant text when the Hub has it available.
- **In-turn steering.** Send an instruction to the running DSH session using its Job ID. The active tool can finish, and the model receives the message on its next step. The receipt includes a message ID that can be tracked from pending delivery to the conversation history.
- **Same-session follow-up.** Continue a completed task using its original Job ID and Session ID. The `ds-flash` and `ds-pro` roles report both IDs.
- **Model compatibility.** Pass `effort: "auto"` to use the selected model’s default reasoning setting. This was tested with Qwen4 Max through Alibaba Cloud Model Studio.

## Requirements

- Windows and DeepSeek Harness Desktop for the Codex workflow. Node.js 24 provides npm for packaging and `node` for the optional CLI fallback. The repository includes the built web client and MCP server.
- The fallback CLI uses the Crew MCP shim in the DSH Desktop profile at `~/.dsh/profiles/desktop/node_modules/@zseven-w/dsh-crew/src/server.mjs` by default.
- Optionally install [Zstandard CLI](https://github.com/facebook/zstd/releases) and add `zstd` to `PATH`. If the Hub returns a Session ID without an `activity` array, the CLI can try to read committed events from the local journal for that session.

## Clone and install the plugin

Open DSH Desktop once to initialize its `desktop` profile, then quit the app. Run the following in PowerShell. If `dsh` is unavailable in `PATH`, enable the CLI in DSH Desktop or use `resources\runtime\cli\bin\dsh.cmd` from the DSH installation directory.

```powershell
git clone https://github.com/I-am-not-sure/dsh-crew-skill.git
Set-Location dsh-crew-skill
$archive = (npm pack --ignore-scripts --json | ConvertFrom-Json)[0].filename
if ($LASTEXITCODE -ne 0 -or !$archive) { throw 'Plugin packaging failed' }
dsh plugin --profile desktop add (Resolve-Path -LiteralPath $archive).Path --ignore-scripts
```

The build uses the internal package name `@zseven-w/dsh-crew` so the DSH manifest and host integration can find it. Installing into the same profile replaces that profile’s existing Crew version. Restart DSH Desktop, confirm version `0.1.0-rc.15.iamnotsure.1` in the plugin list, and configure a model in DSH.

For a DSH Web installation, use `web` instead of `desktop`, then run `dsh web`. The Codex skill’s CLI auto-discovery targets the Windows Desktop profile.

## Install the Codex skill

Run this from the repository root. Back up any customized copy of the target skill before updating.

```powershell
$skillDir = Join-Path $env:USERPROFILE '.agents\skills\dsh-crew'
New-Item -ItemType Directory -Force -Path (Join-Path $skillDir 'scripts') | Out-Null
Copy-Item -LiteralPath 'skills/dsh-crew/SKILL.md' -Destination $skillDir
Copy-Item -LiteralPath 'skills/dsh-crew/scripts/crew.mjs','skills/dsh-crew/scripts/session-journal.mjs' -Destination (Join-Path $skillDir 'scripts')
```

Open a new Codex session and invoke `$dsh-crew`. For example, request `$dsh-crew Use Flash to calculate the mean of these sample values.` or `$dsh-crew Show progress for hub-…`.

## CLI quick start

With DSH Desktop running, pass one UTF-8 JSON object per invocation on standard input.

```powershell
$crew = Join-Path $env:USERPROFILE '.agents\skills\dsh-crew\scripts\crew.mjs'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

@{ action = 'status' } | ConvertTo-Json -Compress | node $crew

$job = @{ action = 'spawn'; task = 'Reply with CREW_OK only.'; tier = 'flash' } |
    ConvertTo-Json -Compress | node $crew | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw ($job | ConvertTo-Json -Compress) }

@{ action = 'result'; job_id = $job.id; wait_seconds = 10 } |
    ConvertTo-Json -Compress | node $crew
```

| Action | Purpose | Common parameters |
| --- | --- | --- |
| `status` | Check the Hub connection, discovery method, and MCP tools | None |
| `jobs` | List jobs visible to the MCP shim | None |
| `spawn` | Start a background task and return its Job ID and Session ID | `task`, `tier`, `cwd` |
| `run` | Start a task and wait for a bounded time | `task`, `tier`, `cwd`, `wait_seconds` |
| `result` | Inspect a snapshot or wait for a result | `job_id`, `wait_seconds`; use `0` for an immediate snapshot |
| `followup` | Steer a running job or continue its original conversation | `job_id`, `task`, `wait_seconds` |
| `cancel` | Cancel a specific Hub job | `job_id` |

`run` and `spawn` default to Flash and the current directory. Select `tier: "pro"` for the Pro tier, or supply both `provider` and `model` to select a route configured in DSH for that request. Supported `effort` values depend on the installed Hub and MCP shim.

## Compatibility and troubleshooting

- A successful `status` means the CLI reached the local Hub and obtained the MCP tool list. Dispatch requires a configured model. `hub_source` shows whether the CLI used the saved address or discovered the Hub through the DSH Desktop process.
- In-turn steering, delivery receipts, `assistant_stream`, and `effort: "auto"` require this edition’s Hub and MCP shim. The tested Qwen4 Max route used `provider: "bailian-tpp"`, `model: "qwen4-max"`, and `effort: "auto"`.
- CLI errors are written as JSON to standard output. Fields can include `error`, `stage`, and `tool`. `EPERM` during `read_hub_config` indicates that the process could not read the local Crew configuration. For Codex sandbox restrictions, use the session’s approval flow.
- After a timeout, look up the original Job ID. If dispatch timed out before returning an ID, use `jobs` to match the working directory and task. Restarting the Hub can invalidate Job IDs while the DSH session remains visible.
- A `cancel` command that exits with code `0` returns `cancelled`. A later `result` query on that job still returns `cancelled` and exits with code `1`. Automation can use both the JSON status and exit code.

## Verification and feedback

Check the scripts from the repository root, then use the quick start to verify discovery, dispatch, and result retrieval.

```powershell
node --check skills/dsh-crew/scripts/crew.mjs
node --check skills/dsh-crew/scripts/session-journal.mjs
```

When reporting a problem, include the Windows, Node.js, DSH, and Crew versions and a redacted CLI error. [Original upstream README](https://github.com/ZSeven-W/dsh-crew/blob/b00cc6d039cdecf8563b8863aa4b5404285f6e83/README.md)

## License and credits

Distributed under the [MIT License](LICENSE) with the original copyright notice retained. [ZSeven-W](https://github.com/ZSeven-W) created and maintains the [original DSH Crew plugin](https://github.com/ZSeven-W/dsh-crew). This edition is based on upstream `0.1.0-rc.15`, commit [`b00cc6d`](https://github.com/ZSeven-W/dsh-crew/commit/b00cc6d039cdecf8563b8863aa4b5404285f6e83). [I-am-not-sure](https://github.com/I-am-not-sure) designed and tested the live activity, steering, and Codex integration changes, with AI-assisted implementation.

---
name: dsh-crew
description: Delegate work to the local Windows DeepSeek Harness via DSH Crew. Inspect, steer, continue, or cancel a worker by Hub job ID. Use for DSH, DeepSeek Harness, ds-flash, and ds-pro requests.
---

Use the local DSH Crew Hub and the installed Codex-side MCP shim. DSH must be running. Prefer the MCP tools directly if exposed in the current Codex session. Otherwise run [scripts/crew.mjs](scripts/crew.mjs) with Node.js and a JSON request on standard input. The script probes the saved Hub URL and, if necessary, locates an active Hub on a verified DSH desktop process's loopback port. It does not save a new address.

- **New task.** Send a self-contained brief with `dsh_run_worker` for a short task or `dsh_spawn_worker` for a longer task. `spawn` returns the job and session IDs immediately. Use `flash` for straightforward work and `pro` when the task merits it. Include an authorized workspace and file paths only when needed. Fetch the terminal result before reporting completion.
- **Choose a model for a new task.** Use the model's exact DSH provider and model IDs. With MCP, call `dsh_worker_config` with `mode: "hub"` to see `available_providers`, then set `flash_provider` and `flash_model` (or `pro_provider` and `pro_model`) and dispatch on that tier in the same MCP session. The script performs the binding for one request when given `provider` and `model`.
- **Qwen4 Max on Alibaba Cloud Model Studio.** Use provider `bailian-tpp`, model `qwen4-max`, and `effort: "auto"`. This uses the local Crew patch to omit the reasoning-effort field. Omitting `effort` from the Crew request would apply Crew's session default, which this model rejects.
- **One conversation per task.** Reuse the original Hub job ID and DSH session. After a dispatch timeout, use `dsh_worker_status` or CLI `jobs` to locate the original task before trying to dispatch again. Match its workspace and brief, then check the result by ID. If the target is unclear, ask which job to use. If you cannot reconnect or the original job cannot continue, check its last known status, tell the user what is blocked and what work may still be running, and ask for their decision before opening a replacement conversation. A Hub restart clears live job IDs even when the DSH conversation is still visible in the app.
- **Read on demand.** Call `dsh_worker_result` with the job ID and `wait_seconds: 0` for an immediate snapshot. `activity` shows recent messages, tool calls and their status, and terminal commands. `messages` shows committed user and assistant text from that window. The patched Hub also provides available in-progress text in `assistant_stream` and unadmitted steering in `pending_messages`. If the Hub returns the Session ID without an `activity` array, the script's immediate `result` action can read committed activity for the same session from its local journal with `zstd` and reports `activity_source: "session_journal"`.
- **Send a follow-up.** Pass only the new instruction to `dsh_followup_worker` with the original job ID. Verify that the session ID still matches. With live steering support, a running worker acknowledges immediately and receives the message at the next model step. A tool already running can finish first. Match the receipt's `delivery.message_id` against `pending_messages` or `messages` to check delivery. A completed worker starts a new turn in the same session. After a timeout or rejection, inspect the same job before resending. If live steering is unavailable, wait for the same job to finish and continue there when possible.
- **Cancel a task.** Use `dsh_worker_cancel` or CLI `cancel` on the authorized Hub job ID. A `cancelled` status confirms that the Hub marked the job cancelled. Use `result` on the same ID if the cancellation request times out.
- If shell sandboxing blocks the loopback request, use the normal approval mechanism for that request. Keep dispatch in Hub mode. Do not switch to standalone, read API keys, or use desktop control as a workaround.

Send one UTF-8 JSON object on standard input per invocation. Each line below is a separate request.

```json
{"action":"status"}
{"action":"jobs"}
{"action":"spawn","task":"Your self-contained prompt","tier":"pro"}
{"action":"run","task":"Your self-contained prompt","tier":"flash","wait_seconds":30}
{"action":"spawn","task":"Reply with a brief greeting.","tier":"flash","provider":"bailian-tpp","model":"qwen4-max","effort":"auto"}
{"action":"result","job_id":"hub-1-example","wait_seconds":0}
{"action":"followup","job_id":"hub-1-example","task":"Your next instruction","wait_seconds":0}
{"action":"cancel","job_id":"hub-1-example"}
```

Resolve the script path relative to this skill. In PowerShell, serialize a hashtable with `ConvertTo-Json -Compress` and pipe it to `node <absolute-script-path>` using UTF-8. Both `run` and `spawn` accept optional `cwd` and `effort`. The default `cwd` is Codex's current directory. Supply `provider` and `model` together to select a model. If Crew rejects `effort: "auto"` as unknown, check the Hub and MCP shim versions before retrying.

Standard output carries a JSON value. `status` reports `hub`, `hub_source`, and the available tools. `jobs` lists jobs visible to the MCP shim. Request failures return `error` and a `stage` such as `read_hub_config`, `discover_hub`, `mcp_initialize`, or `mcp_list_tools`. For `cancel`, exit code 0 means the returned status is `cancelled`. A later `result` still reports that status with exit code 1.


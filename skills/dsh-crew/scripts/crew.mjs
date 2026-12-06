import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readSessionActivity } from './session-journal.mjs';

const home = homedir();
const crew = join(home, '.dsh', 'profiles', 'desktop', 'node_modules', '@zseven-w', 'dsh-crew');
const hostName = '127.0.0.1';
const dispatchActions = ['run', 'spawn'];
const jobActions = ['result', 'followup', 'cancel'];
const actions = ['status', 'jobs', ...dispatchActions, ...jobActions];
const jobIdPattern = /^hub-\d+-[a-z0-9]+$/;

class CrewError extends Error {
  constructor(stage, cause, tool) {
    super(cause.message, { cause });
    this.stage = stage;
    this.tool = tool;
  }
}

async function atStage(stage, work, tool) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrewError) throw error;
    throw new CrewError(stage, error, tool);
  }
}

async function isCrewHub(origin) {
  try {
    const response = await fetch(origin + '/_dsh/dsh-crew/ping', {
      signal: AbortSignal.timeout(1800),
      redirect: 'error',
    });
    return response.ok && (await response.json()).service === 'dsh-crew-hub';
  } catch {
    return false;
  }
}

async function findHub() {
  const config = await atStage('read_hub_config', async () => {
    const file = await readFile(join(home, '.config', 'dsh-crew', 'config.json'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '{}';
    });
    return JSON.parse(file.replace(/^\uFEFF/, ''));
  });
  const saved = config?.hub_url;
  if (typeof saved === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(saved)) {
    const origin = new URL(saved).origin;
    if (await isCrewHub(origin)) return { origin, hub_source: 'saved_url' };
  }

  const command = [
    "$dshIds = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)",
    "if ($dshIds.Count -gt 0) { Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -in $dshIds } | Select-Object -ExpandProperty LocalPort -Unique }",
  ].join('\n');
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true, timeout: 12000,
  });
  for (const port of stdout.trim().split(/\s+/)) {
    if (!/^\d{1,5}$/.test(port)) continue;
    const origin = 'http://' + hostName + ':' + port;
    if (await isCrewHub(origin)) return { origin, hub_source: 'desktop_process' };
  }
  throw new Error('No reachable DSH Crew desktop Hub. Check that DSH is running and the local connection is allowed.');
}

async function withMcp(origin, action) {
  const child = spawn(process.execPath, [join(crew, 'src', 'server.mjs')], {
    env: { ...process.env, DSHPLUGIN_CREW_HUB: origin },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 0;
  const rejectPending = error => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  };
  let transportError;
  function closeTransport(error) {
    transportError ??= error;
    rejectPending(transportError);
  }

  lines.on('line', line => {
    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      closeTransport(error);
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });
  child.on('error', closeTransport);
  child.on('close', (code, signal) => {
    closeTransport(new Error(`DSH Crew MCP closed before responding (${signal ?? `exit ${code}`}).`));
  });
  child.stdin.on('error', closeTransport);

  function send(method, params, timeoutMs = 15000) {
    if (transportError) return Promise.reject(transportError);
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out. For a dispatch or follow-up, check jobs or the original job before retrying.`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  async function call(name, args, timeoutMs) {
    return atStage('mcp_call', async () => {
      const reply = await send('tools/call', { name, arguments: args }, timeoutMs);
      const content = reply.content?.find(item => item.type === 'text');
      if (!content) throw new Error('DSH Crew MCP returned no text payload.');
      if (reply.isError) throw new Error(content.text);
      const result = JSON.parse(content.text);
      return result?.error && !result.status ? { ...result, stage: 'mcp_call', tool: name } : result;
    }, name);
  }

  try {
    await atStage('mcp_initialize', async () => {
      const init = await send('initialize', {
        protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Codex DSH Crew skill', version: '1' },
      });
      if (init.serverInfo?.name !== 'dsh-crew') throw new Error('Unexpected MCP server.');
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    });
    return await action(send, call);
  } finally {
    lines.close();
    child.kill();
  }
}

function validate(request) {
  if (!actions.includes(request?.action)) {
    throw new Error(`Specify action: ${actions.join(', ')}.`);
  }
  if ([...dispatchActions, 'followup'].includes(request.action) && (typeof request.task !== 'string' || !request.task.trim())) {
    throw new Error('A non-empty task string is required.');
  }
  if (jobActions.includes(request.action) && !jobIdPattern.test(request.job_id ?? '')) {
    throw new Error('A valid DSH Crew Hub job ID is required.');
  }
  if (request.action === 'spawn' && request.wait_seconds !== undefined) {
    throw new Error('spawn returns immediately. Pass wait_seconds to result to wait for the job.');
  }
  const seconds = request.wait_seconds ?? 30;
  if (!Number.isInteger(seconds) || seconds < (request.action === 'run' ? 1 : 0) || seconds > 120) {
    throw new Error('wait_seconds must be an integer up to 120 (at least 1 for run).');
  }
  return seconds;
}

function requestedRoute(request, tier) {
  if (!dispatchActions.includes(request.action) || (request.provider === undefined && request.model === undefined)) return;
  if (!['flash', 'pro'].includes(tier)) throw new Error('Model overrides require tier flash or pro.');
  if (typeof request.provider !== 'string' || !request.provider.trim()
    || typeof request.model !== 'string' || !request.model.trim()) {
    throw new Error('Supply both provider and model as non-empty DSH IDs.');
  }
  return { provider: request.provider.trim(), model: request.model.trim() };
}

let request;
try {
  request = await atStage('read_request', async () => {
    process.stdin.setEncoding('utf8');
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    return JSON.parse(input.replace(/^\uFEFF/, ''));
  });
  const { seconds, tier, route } = await atStage('validate_request', () => {
    const seconds = validate(request);
    const tier = request.tier ?? 'flash';
    return { seconds, tier, route: requestedRoute(request, tier) };
  });
  const { origin, hub_source } = await atStage('discover_hub', findHub);
  const result = await atStage('mcp_transport', () => withMcp(origin, async (send, call) => {
    const timeout = (seconds + 20) * 1000;
    if (request.action === 'status') {
      return atStage('mcp_list_tools', async () => {
        const { tools } = await send('tools/list', {});
        return { hub: origin, hub_source, tools: tools.map(tool => tool.name) };
      });
    }
    if (request.action === 'jobs') return call('dsh_worker_status', {});
    if (request.action === 'cancel') return call('dsh_worker_cancel', { job_id: request.job_id });
    if (request.action === 'result' || request.action === 'followup') {
      const args = { job_id: request.job_id, wait_seconds: seconds };
      if (request.action === 'result') {
        const job = await call('dsh_worker_result', args, timeout);
        if (seconds === 0 && job.sessionId && !Array.isArray(job.activity)) {
          return { ...job, ...await readSessionActivity(home, job.sessionId) };
        }
        return job;
      }
      return call('dsh_followup_worker', { ...args, task: request.task }, timeout);
    }
    const configArgs = { mode: 'hub', escalate_on_failure: false };
    if (route) {
      configArgs.tier_policy = 'auto';
      configArgs[`${tier}_provider`] = route.provider;
      configArgs[`${tier}_model`] = route.model;
    }
    await atStage('configure_worker', async () => {
      const config = await call('dsh_worker_config', configArgs);
      if (config.error) throw new Error(config.error);
      if (config.hub_reachable !== true) throw new Error('DSH Crew Hub is unavailable.');
      if (route) {
        if (!config.available_providers?.some(provider => provider.id === route.provider)) {
          throw new Error(`DSH has no configured provider "${route.provider}".`);
        }
        const binding = config.bindings?.[tier];
        if (binding?.provider !== route.provider || binding?.model !== route.model) {
          throw new Error(`DSH Crew did not apply the requested ${tier} model binding.`);
        }
      }
    });
    const args = {
      task: request.task, cwd: request.cwd ?? process.cwd(), tier,
      ...(request.effort === undefined ? {} : { effort: request.effort }),
    };
    if (request.action === 'spawn') return call('dsh_spawn_worker', args);
    return call('dsh_run_worker', {
      ...args, timeout_seconds: seconds,
    }, timeout);
  }));
  console.log(JSON.stringify(result, null, 2));
  if (request.action === 'cancel') {
    if (result?.status !== 'cancelled') process.exitCode = 1;
  } else if (result?.error || ['failed', 'cancelled', 'needs_input'].includes(result?.status)) {
    process.exitCode = 1;
  }
} catch (error) {
  const output = { error: error.message, stage: error.stage ?? 'cli' };
  if (error.tool) output.tool = error.tool;
  if (error.cause?.code) output.code = error.cause.code;
  if (typeof request?.action === 'string') output.action = request.action;
  if (jobActions.includes(request?.action) && jobIdPattern.test(request.job_id ?? '')) output.job_id = request.job_id;
  console.log(JSON.stringify(output, null, 2));
  console.error(error.message);
  process.exitCode = 1;
}


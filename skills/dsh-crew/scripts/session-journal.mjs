import { execFile } from 'node:child_process';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const JOURNAL = 'session.v4.jsonl.zstd';
const MAX_ENTRIES = 40;

function clipText(text) {
  return text.length > 4000 ? text.slice(0, 4000) + '…' : text;
}

function visibleActivity(event) {
  const data = event?.data;
  if (!data) return;
  if ((event.type === 'user/message' && data.source?.kind === 'user') || event.type === 'assistant/message') {
    const role = event.type === 'user/message' ? 'user' : 'assistant';
    const message = role === 'user' ? data : data.message;
    const text = (message?.content ?? []).filter(block => block?.type === 'text').map(block => block.text).join('');
    if (text) return { type: 'message', role, message_id: message.id, text: clipText(text) };
  }
  if (event.type === 'tool/call') {
    const activity = { type: 'tool_call', name: data.name, call_id: data.callId };
    if (['pwsh', 'powershell', 'bash', 'shell'].includes(data.name)) {
      try {
        const args = JSON.parse(data.arguments);
        const command = args?.command ?? args?.script;
        if (typeof command === 'string') activity.command = clipText(command);
      } catch {}
    }
    return activity;
  }
  if (event.type === 'tool/result' && data.message) {
    return { type: 'tool_result', call_id: data.message.toolCallId, is_error: data.message.isError === true };
  }
}

export async function readSessionActivity(home, sessionId) {
  if (!/^session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId)) return {};
  try {
    const root = join(home, '.dsh', 'sessions');
    const workspaces = await readdir(root, { withFileTypes: true });
    const candidates = await Promise.all(workspaces.filter(dir => dir.isDirectory()).map(async dir => {
      const sessionDir = join(root, dir.name, sessionId);
      if (!(await lstat(sessionDir).catch(() => null))?.isDirectory()) return;
      const journal = join(sessionDir, JOURNAL);
      if ((await lstat(journal).catch(() => null))?.isFile()) return journal;
    }));
    const journals = candidates.filter(Boolean);
    if (journals.length !== 1) return { activity_note: 'The original session journal is unavailable or ambiguous.' };
    const { stdout } = await promisify(execFile)('zstd', ['-q', '-dc', '--', journals[0]], {
      encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 16 * 1024 * 1024,
    });
    const activity = [];
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const entry = visibleActivity(row.event ?? row);
      if (!entry) continue;
      activity.push(entry);
      if (activity.length > MAX_ENTRIES) activity.shift();
    }
    return { activity_source: 'session_journal', activity, messages: activity.filter(entry => entry.type === 'message') };
  } catch (error) {
    const note = error.code === 'ENOENT'
      ? 'The session journal or the zstd command is unavailable.'
      : 'The session journal could not be read now. Check the same job again when needed.';
    return { activity_note: note };
  }
}

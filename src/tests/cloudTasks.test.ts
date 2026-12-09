import { describe, it, expect, beforeEach } from 'vitest';
import { createHttpTask, resetCloudTasksTokenCache } from '../lib/cloudTasks';

type Call = { url: string; init?: RequestInit };

function fakeFetch(taskStatus: number, calls: Call[]) {
  return async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.includes('metadata.google.internal')) {
      return new Response(JSON.stringify({ access_token: 'token-1', expires_in: 3599 }), { status: 200 });
    }
    return new Response(taskStatus === 200 ? '{}' : 'error body', { status: taskStatus });
  };
}

const input = {
  queuePath: 'projects/p/locations/europe-west3/queues/q',
  taskId: 'a'.repeat(64),
  url: 'https://admin.example/api/push/alerts-timer',
  body: { kind: 'invoice', id: 'INV-1' },
  scheduleAtMs: Date.UTC(2026, 11, 9, 12, 15, 48),
};

describe('createHttpTask', () => {
  beforeEach(() => resetCloudTasksTokenCache());

  it('books a named POST task at the given time with the JSON body', async () => {
    const calls: Call[] = [];
    await expect(createHttpTask(input, { fetchImpl: fakeFetch(200, calls) })).resolves.toBe('created');
    expect(calls[0].url).toContain('metadata.google.internal');
    expect(calls[1].url).toBe('https://cloudtasks.googleapis.com/v2/projects/p/locations/europe-west3/queues/q/tasks');
    expect((calls[1].init?.headers as any).Authorization).toBe('Bearer token-1');
    const task = JSON.parse(String(calls[1].init?.body)).task;
    expect(task.name).toBe(`${input.queuePath}/tasks/${input.taskId}`);
    expect(task.scheduleTime).toBe('2026-12-09T12:15:48.000Z');
    expect(task.httpRequest.url).toBe(input.url);
    expect(JSON.parse(Buffer.from(task.httpRequest.body, 'base64').toString())).toEqual(input.body);
  });

  it('treats an already-booked task as done and reuses the token', async () => {
    const calls: Call[] = [];
    const fetchImpl = fakeFetch(409, calls);
    await expect(createHttpTask(input, { fetchImpl })).resolves.toBe('exists');
    await expect(createHttpTask(input, { fetchImpl })).resolves.toBe('exists');
    expect(calls.filter((c) => c.url.includes('metadata.google.internal'))).toHaveLength(1);
  });

  it('reports any other failure', async () => {
    await expect(createHttpTask(input, { fetchImpl: fakeFetch(403, []) })).rejects.toThrow(/CLOUD_TASKS_403/);
  });
});

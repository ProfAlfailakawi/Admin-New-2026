// Minimal Cloud Tasks client for Cloud Run: an access token from the metadata server
// and one REST call, so the server needs no extra package for its alert wake-ups.

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const METADATA_TOKEN_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

let cachedToken: { value: string; expiresAtMs: number } | null = null;

export function resetCloudTasksTokenCache() {
  cachedToken = null;
}

async function metadataAccessToken(fetchImpl: FetchLike, nowMs: number): Promise<string> {
  if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) return cachedToken.value;
  const res = await fetchImpl(METADATA_TOKEN_URL, {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(3_000),
  });
  if (!res.ok) throw new Error(`METADATA_TOKEN_${res.status}`);
  const json: any = await res.json();
  if (!json?.access_token) throw new Error("METADATA_TOKEN_EMPTY");
  cachedToken = {
    value: String(json.access_token),
    expiresAtMs: nowMs + Math.max(0, Number(json.expires_in || 0)) * 1000,
  };
  return cachedToken.value;
}

export type HttpTaskInput = {
  /** projects/P/locations/L/queues/Q */
  queuePath: string;
  taskId: string;
  url: string;
  body: unknown;
  scheduleAtMs: number;
  /** When set, Cloud Tasks signs the call as this account (OIDC) and the handler checks it. */
  oidcServiceAccount?: string;
};

/**
 * Books an HTTP POST of `body` (as JSON) to `url` at `scheduleAtMs`. "exists" means a
 * task with this id was booked already (or ran within the last hour), which callers
 * treat as success.
 */
export async function createHttpTask(
  input: HttpTaskInput,
  deps: { fetchImpl?: FetchLike; nowMs?: number; timeoutMs?: number } = {},
): Promise<"created" | "exists"> {
  const fetchImpl = deps.fetchImpl ?? (fetch as FetchLike);
  const token = await metadataAccessToken(fetchImpl, deps.nowMs ?? Date.now());
  const res = await fetchImpl(`https://cloudtasks.googleapis.com/v2/${input.queuePath}/tasks`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      task: {
        name: `${input.queuePath}/tasks/${input.taskId}`,
        scheduleTime: new Date(input.scheduleAtMs).toISOString(),
        httpRequest: {
          httpMethod: "POST",
          url: input.url,
          headers: { "Content-Type": "application/json" },
          body: Buffer.from(JSON.stringify(input.body)).toString("base64"),
          ...(input.oidcServiceAccount ? { oidcToken: { serviceAccountEmail: input.oidcServiceAccount, audience: input.url } } : {}),
        },
      },
    }),
    signal: AbortSignal.timeout(deps.timeoutMs ?? 5_000),
  });
  if (res.status === 409) return "exists";
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`CLOUD_TASKS_${res.status} ${text.slice(0, 160)}`);
  }
  return "created";
}

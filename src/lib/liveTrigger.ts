/**
 * Who may wake the Live Activity dispatch (Eventarc and Cloud Tasks, each with a Google-signed OIDC token) and how
 * often it runs. As in the order app (Order-New-2026 src/lib/orderLiveTrigger.ts). Pure apart from what is injected.
 */
export type TriggerClaims = { email?: string; email_verified?: boolean; aud?: string | string[] };

export type TriggerAuthOptions = {
  /** The one service account both callers sign with. Empty: nobody is let in. */
  serviceAccount: () => string;
  /** Host names this service answers on; the token's audience must be a URL on one of them. */
  audienceHosts: () => string;
  /** Checks signature, issuer and expiry; throws on a token Google did not sign. */
  verify: (idToken: string) => Promise<TriggerClaims | undefined>;
};

const audienceHost = (aud: string) => {
  try {
    const url = new URL(aud);
    return url.protocol === 'https:' ? url.host.toLowerCase() : '';
  } catch {
    return '';
  }
};

export function triggerClaimsAllowed(claims: TriggerClaims | undefined, serviceAccount: string, hosts: string): boolean {
  if (!claims || !serviceAccount || claims.email_verified !== true || claims.email !== serviceAccount) return false;
  const allowed = new Set(hosts.toLowerCase().split(/[|,\s]+/).filter(Boolean));
  return [claims.aud ?? []].flat().some((aud) => allowed.has(audienceHost(aud)));
}

export function liveTriggerAuth(options: TriggerAuthOptions) {
  return async (req: { headers: { authorization?: string } }, res: { status: (code: number) => { end: () => unknown } }, next: () => void) => {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
    if (!token) return void res.status(401).end();
    let claims: TriggerClaims | undefined;
    try { claims = await options.verify(token); } catch { return void res.status(401).end(); }
    if (!triggerClaimsAllowed(claims, options.serviceAccount(), options.audienceHosts())) return void res.status(403).end();
    next();
  };
}

/**
 * Runs `run` at most once per `minIntervalMs`. Calls that arrive meanwhile share one later run, so no wake-up is lost;
 * the promise settles with the run that started after the call, and rejects when that run failed.
 */
export function spacedRunner(run: () => Promise<void>, minIntervalMs: number, now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  let lastStart = -Infinity;
  let current: Promise<void> = Promise.resolve();
  let queued: Promise<void> | null = null;
  return (): Promise<void> => queued ??= (async () => {
    await current.catch(() => {});
    const gap = lastStart + minIntervalMs - now();
    if (gap > 0) await wait(gap);
    queued = null;
    lastStart = now();
    current = run();
    return current;
  })();
}

/**
 * One read serving several askers: a result is reused while it is younger than the asker accepts. `drop()` says the data
 * moved. A failed read is never kept, and `keep` can refuse a result that must be read again the next time.
 */
export function sharedRead<T>(load: () => Promise<T>, keep: (value: T) => boolean = () => true, now: () => number = Date.now) {
  let entry: { at: number; value: Promise<T> } | null = null;
  return {
    read(maxAgeMs: number): Promise<T> {
      if (entry && now() - entry.at < maxAgeMs) return entry.value;
      const mine = { at: now(), value: load() };
      entry = mine;
      const forget = () => { if (entry === mine) entry = null; };
      mine.value.then((value) => { if (!keep(value)) forget(); }, forget);
      return mine.value;
    },
    drop() { entry = null; },
  };
}

import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from 'redis';

const ROUTING_ADMISSION_SCRIPT = `
local now = redis.call('TIME')
local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', nowMs - 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', nowMs)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
  return {0, 1}
end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[3]) then
  return {0, 2}
end
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', nowMs - 1000)
if redis.call('ZCARD', KEYS[3]) >= tonumber(ARGV[5]) then
  return {0, 3}
end
redis.call('ZADD', KEYS[1], nowMs, ARGV[1])
redis.call('ZADD', KEYS[3], nowMs, ARGV[1])
redis.call('ZADD', KEYS[2], nowMs + tonumber(ARGV[4]), ARGV[1])
redis.call('EXPIRE', KEYS[1], 3)
redis.call('EXPIRE', KEYS[3], 3)
redis.call('EXPIRE', KEYS[2], math.ceil(tonumber(ARGV[4]) / 1000) + 2)
return {1, 0}
`;

const ROUTING_LEASE_RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const ROUTING_CIRCUIT_ACQUIRE_SCRIPT = `
local now = redis.call('TIME')
local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)
local state = redis.call('GET', KEYS[1])
if not state then return {1, 0} end
if string.sub(state, 1, 5) == 'open:' then
  local openUntil = tonumber(string.sub(state, 6))
  if nowMs < openUntil then
    return {0, math.max(1, math.ceil((openUntil - nowMs) / 1000))}
  end
  local probeUntil = nowMs + tonumber(ARGV[3])
  redis.call('SET', KEYS[1], 'probe:' .. ARGV[1] .. ':' .. probeUntil,
    'PX', tonumber(ARGV[2]) + tonumber(ARGV[3]))
  return {1, 1}
end
if string.sub(state, 1, 6) == 'probe:' then
  local probeUntil = tonumber(string.match(state, '^probe:[^:]+:(%d+)$'))
  if probeUntil and nowMs >= probeUntil then
    local openUntil = nowMs + tonumber(ARGV[2])
    redis.call('SET', KEYS[1], 'open:' .. openUntil,
      'PX', tonumber(ARGV[2]) + tonumber(ARGV[3]))
    return {0, math.max(1, math.ceil(tonumber(ARGV[2]) / 1000))}
  end
  return {0, math.max(1, math.ceil(((probeUntil or nowMs + tonumber(ARGV[3])) - nowMs) / 1000))}
end
return {1, 0}
`;

const ROUTING_CIRCUIT_PROBE_RELEASE_SCRIPT = `
local state = redis.call('GET', KEYS[1])
if not state or string.sub(state, 1, 6) ~= 'probe:' or
   string.match(state, '^probe:([^:]+):') ~= ARGV[1] then
  return 0
end
local now = redis.call('TIME')
local nowMs = now[1] * 1000 + math.floor(now[2] / 1000)
redis.call('SET', KEYS[1], 'open:' .. (nowMs - 1),
  'PX', tonumber(ARGV[2]) + tonumber(ARGV[3]))
return 1
`;

const ROUTING_CIRCUIT_OUTCOME_SCRIPT = `
local state = redis.call('GET', KEYS[1])
if ARGV[1] == 'success' then
  if state and string.sub(state, 1, 5) == 'open:' then return 0 end
  if state and string.sub(state, 1, 6) == 'probe:' and
     string.match(state, '^probe:([^:]+):') ~= ARGV[2] then
    return 0
  end
  redis.call('DEL', KEYS[1])
  return 1
end
if state and string.sub(state, 1, 5) == 'open:' then return 0 end
if state and string.sub(state, 1, 6) == 'probe:' then
  if string.match(state, '^probe:([^:]+):') ~= ARGV[2] then return 0 end
  local now = redis.call('TIME')
  local openUntil = now[1] * 1000 + math.floor(now[2] / 1000) + tonumber(ARGV[4])
  redis.call('SET', KEYS[1], 'open:' .. openUntil, 'PX', tonumber(ARGV[4]) + tonumber(ARGV[5]))
  return 1
end
local failures = 0
if state then failures = tonumber(string.sub(state, 8)) or 0 end
failures = failures + 1
if failures >= tonumber(ARGV[3]) then
  local now = redis.call('TIME')
  local openUntil = now[1] * 1000 + math.floor(now[2] / 1000) + tonumber(ARGV[4])
  redis.call('SET', KEYS[1], 'open:' .. openUntil, 'PX', tonumber(ARGV[4]) + tonumber(ARGV[5]))
else
  redis.call('SET', KEYS[1], 'closed:' .. failures, 'EX', 3600)
end
return 1
`;

const ROUTING_RESULT_PUBLICATION_SCRIPT = `
if ARGV[3] ~= '' and redis.call('GET', KEYS[2]) ~= ARGV[3] then
  return 0
end
local current = redis.call('GET', KEYS[1])
if current then
  local currentValue = cjson.decode(current)
  local currentSequence = tostring(currentValue.sequence)
  local nextSequence = tostring(ARGV[2])
  if #currentSequence > #nextSequence or
     (#currentSequence == #nextSequence and currentSequence > nextSequence) then
    return 0
  end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[4])
return 1
`;

function createRoutingRedisClient(url: string, password?: string) {
  return createClient({
    url,
    password,
    socket: { connectTimeout: 2_000, reconnectStrategy: false },
    disableOfflineQueue: true,
  });
}

type RoutingRedisClient = ReturnType<typeof createRoutingRedisClient>;

type RoutingStorage = 'admission' | 'results';

interface MemoryValue {
  value: string;
  expiresAt: number;
}

interface MemoryAdmissionBucket {
  globalRequests: number[];
  inFlight: Map<string, number>;
  appRequests: Map<string, number[]>;
}

@Injectable()
export class RoutingCacheService implements OnApplicationShutdown {
  private readonly clients: Partial<Record<'admission' | 'results', RoutingRedisClient>> = {};
  private readonly connecting: Partial<Record<'admission' | 'results', Promise<RoutingRedisClient>>> = {};
  private readonly memoryValues = new Map<string, MemoryValue>();
  private readonly memoryAdmissions = new Map<string, MemoryAdmissionBucket>();
  private readonly memoryCircuits = new Map<string, MemoryValue>();
  private readonly redisRetryAt: Partial<Record<RoutingStorage, number>> = {};
  private readonly fallbackWarnings = new Set<RoutingStorage>();
  private readonly logger = new Logger(RoutingCacheService.name);
  private nextMemorySweepAt = 0;
  private shuttingDown = false;

  constructor(private readonly config: ConfigService) {}

  async get(key: string): Promise<string | null> {
    return this.run(
      (client) => client.get(key),
      'results',
      () => this.readMemoryValue(this.memoryValues, key),
    );
  }

  async publishResult(
    key: string,
    value: string,
    sequence: string,
    ttlSeconds: number,
    leaseToken?: string,
  ): Promise<boolean> {
    const result = await this.run(
      (client) =>
        client.eval(ROUTING_RESULT_PUBLICATION_SCRIPT, {
          keys: [`${key}:result`, `${key}:lease`],
          arguments: [value, sequence, leaseToken ?? '', String(ttlSeconds)],
        }),
      'results',
      () => this.publishMemoryResult(key, value, sequence, ttlSeconds, leaseToken),
    );
    return result === 1;
  }

  async acquireAdmission(
    billingScopeId: string,
    applicationId: string,
    _operation: string,
    attemptId: string,
    requestsPerSecond: number,
    maxInFlight: number,
    leaseMilliseconds: number,
    appRequestsPerSecond: number,
  ): Promise<boolean> {
    const digest = Buffer.from(billingScopeId).toString('hex');
    const appDigest = Buffer.from(`${billingScopeId}:${applicationId}`).toString('hex');
    const result = await this.run(
      (client) =>
        client.eval(ROUTING_ADMISSION_SCRIPT, {
          keys: [
            `geo:budget:rps:${digest}`,
            `geo:budget:inflight:${digest}`,
            `geo:budget:rps:app:${appDigest}`,
          ],
          arguments: [
            attemptId,
            String(requestsPerSecond),
            String(maxInFlight),
            String(leaseMilliseconds),
            String(appRequestsPerSecond),
          ],
        }),
      'admission',
      () => this.acquireMemoryAdmission(
        digest,
        appDigest,
        attemptId,
        requestsPerSecond,
        maxInFlight,
        leaseMilliseconds,
        appRequestsPerSecond,
      ),
    );
    const values = result as [number, number];
    if (values[0] === 1) return true;
    if (values[1] === 1) {
      throw new HttpException(
        {
          code: 'PROVIDER_RATE_LIMITED',
          message: 'The routing provider request limit has been reached.',
          retryAfterSeconds: 1,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (values[1] === 3) {
      throw new HttpException(
        {
          code: 'PROVIDER_APP_RATE_LIMITED',
          message: 'This application has reached its routing provider request limit.',
          retryAfterSeconds: 1,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw new ServiceUnavailableException({
      code: 'PROVIDER_BUSY',
      message: 'The routing provider is handling its maximum number of requests.',
    });
  }

  async releaseAdmission(
    billingScopeId: string,
    _operation: string,
    attemptId: string,
  ): Promise<void> {
    const digest = Buffer.from(billingScopeId).toString('hex');
    await this.run(
      (client) => client.zRem(`geo:budget:inflight:${digest}`, attemptId),
      'admission',
      () => this.releaseMemoryAdmission(digest, attemptId),
    );
  }

  async acquireProviderCircuit(
    billingScopeId: string,
    connectionId: string,
    operation: string,
    token: string,
    openMilliseconds: number,
    probeLeaseMilliseconds: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number; probe: boolean }> {
    const digest = Buffer.from(`${billingScopeId}:${connectionId}:${operation}`).toString('hex');
    const result = await this.run(
      (client) =>
        client.eval(ROUTING_CIRCUIT_ACQUIRE_SCRIPT, {
          keys: [`geo:budget:circuit:${digest}`],
          arguments: [token, String(openMilliseconds), String(probeLeaseMilliseconds)],
        }),
      'admission',
      () => this.acquireMemoryCircuit(
        `geo:budget:circuit:${digest}`,
        token,
        openMilliseconds,
        probeLeaseMilliseconds,
      ),
    );
    const values = result as [number, number];
    return {
      allowed: values[0] === 1,
      retryAfterSeconds: values[0] === 1 ? 0 : Number(values[1]),
      probe: values[0] === 1 && values[1] === 1,
    };
  }

  async releaseProviderCircuitProbe(
    billingScopeId: string,
    connectionId: string,
    operation: string,
    token: string,
    openMilliseconds: number,
    probeLeaseMilliseconds: number,
  ): Promise<void> {
    const digest = Buffer.from(`${billingScopeId}:${connectionId}:${operation}`).toString('hex');
    await this.run(
      (client) =>
        client.eval(ROUTING_CIRCUIT_PROBE_RELEASE_SCRIPT, {
          keys: [`geo:budget:circuit:${digest}`],
          arguments: [token, String(openMilliseconds), String(probeLeaseMilliseconds)],
        }),
      'admission',
      () => this.releaseMemoryCircuitProbe(
        `geo:budget:circuit:${digest}`,
        token,
        openMilliseconds,
        probeLeaseMilliseconds,
      ),
    );
  }

  async recordProviderCircuitOutcome(
    billingScopeId: string,
    connectionId: string,
    operation: string,
    token: string,
    outcome: 'success' | 'failure',
    failureThreshold: number,
    openMilliseconds: number,
    probeLeaseMilliseconds: number,
  ): Promise<void> {
    const digest = Buffer.from(`${billingScopeId}:${connectionId}:${operation}`).toString('hex');
    await this.run(
      (client) =>
        client.eval(ROUTING_CIRCUIT_OUTCOME_SCRIPT, {
          keys: [`geo:budget:circuit:${digest}`],
          arguments: [
            outcome,
            token,
            String(failureThreshold),
            String(openMilliseconds),
            String(probeLeaseMilliseconds),
          ],
        }),
      'admission',
      () => this.recordMemoryCircuitOutcome(
        `geo:budget:circuit:${digest}`,
        token,
        outcome,
        failureThreshold,
        openMilliseconds,
        probeLeaseMilliseconds,
      ),
    );
  }

  async acquireResultLease(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.run(
      (client) => client.set(`${key}:lease`, token, { EX: ttlSeconds, NX: true }),
      'results',
      () => this.acquireMemoryLease(`${key}:lease`, token, ttlSeconds),
    );
    return result === 'OK';
  }

  async acquireDistributedResultLease(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.run(
      (client) => client.set(`${key}:lease`, token, { EX: ttlSeconds, NX: true }),
      'results',
      () => null,
      false,
    );
    return result === 'OK';
  }

  async publishDistributedResult(
    key: string,
    value: string,
    sequence: string,
    ttlSeconds: number,
    leaseToken?: string,
  ): Promise<boolean> {
    const result = await this.run(
      (client) => client.eval(ROUTING_RESULT_PUBLICATION_SCRIPT, {
        keys: [`${key}:result`, `${key}:lease`],
        arguments: [value, sequence, leaseToken ?? '', String(ttlSeconds)],
      }),
      'results',
      () => 0,
      false,
    );
    return result === 1;
  }

  async acquireDistributedAdmission(
    billingScopeId: string,
    applicationId: string,
    _operation: string,
    attemptId: string,
    requestsPerSecond: number,
    maxInFlight: number,
    leaseMilliseconds: number,
    appRequestsPerSecond: number,
  ): Promise<boolean> {
    const digest = Buffer.from(billingScopeId).toString('hex');
    const appDigest = Buffer.from(`${billingScopeId}:${applicationId}`).toString('hex');
    const result = await this.run(
      (client) => client.eval(ROUTING_ADMISSION_SCRIPT, {
        keys: [
          `geo:budget:rps:${digest}`,
          `geo:budget:inflight:${digest}`,
          `geo:budget:rps:app:${appDigest}`,
        ],
        arguments: [
          attemptId,
          String(requestsPerSecond),
          String(maxInFlight),
          String(leaseMilliseconds),
          String(appRequestsPerSecond),
        ],
      }),
      'admission',
      () => [0, 0] as [number, number],
      false,
    );
    const values = result as [number, number];
    if (values[0] === 1) return true;
    if (values[1] === 1) {
      throw new HttpException({
        code: 'PROVIDER_RATE_LIMITED',
        message: 'The shared provider request limit has been reached.',
        retryAfterSeconds: 1,
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (values[1] === 3) {
      throw new HttpException({
        code: 'PROVIDER_APP_RATE_LIMITED',
        message: 'This application has reached its provider request limit.',
        retryAfterSeconds: 1,
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    throw new ServiceUnavailableException({
      code: 'PROVIDER_BUSY',
      message: 'The provider is handling its maximum number of requests.',
    });
  }

  async releaseResultLease(key: string, token: string): Promise<void> {
    await this.run(
      (client) =>
        client.eval(ROUTING_LEASE_RELEASE_SCRIPT, {
          keys: [`${key}:lease`],
          arguments: [token],
        }),
      'results',
      () => this.releaseMemoryLease(`${key}:lease`, token),
    );
  }

  async purgeApplicationResults(
    namespace: string,
    applicationId: string,
    operation = 'routing',
  ): Promise<void> {
    let cursor = '0';
    const prefix = `geo:route:${namespace}:1:${applicationId}:${operation}:`;
    const pattern = `${prefix}*`;
    do {
      const result = await this.run(
        (client) => client.scan(cursor, { MATCH: pattern, COUNT: 250 }),
        'results',
        () => ({ cursor: '0', keys: this.memoryKeysWithPrefix(prefix) }),
      );
      cursor = String(result.cursor);
      const keys = result.keys.flatMap((key) => [key, `${key}:result`, `${key}:lease`]);
      if (keys.length) {
        await this.run(
          (client) => client.del(keys),
          'results',
          () => this.deleteMemoryKeys(keys),
        );
      }
    } while (cursor !== '0');
  }

  async onApplicationShutdown(): Promise<void> {
    this.shuttingDown = true;
    const pendingClients = await Promise.allSettled(
      Object.values(this.connecting).filter(
        (connection): connection is Promise<RoutingRedisClient> => Boolean(connection),
      ),
    );
    const connectedClients = new Set([
      ...Object.values(this.clients).filter(
        (client): client is RoutingRedisClient => Boolean(client),
      ),
      ...pendingClients.flatMap((connection) =>
        connection.status === 'fulfilled' ? [connection.value] : [],
      ),
    ]);
    await Promise.all(
      [...connectedClients].map(async (client) => {
        if (client.isOpen) await client.quit().catch(() => undefined);
      }),
    );
    this.clients.admission = undefined;
    this.clients.results = undefined;
    this.connecting.admission = undefined;
    this.connecting.results = undefined;
    this.memoryValues.clear();
    this.memoryAdmissions.clear();
    this.memoryCircuits.clear();
  }

  private acquireMemoryAdmission(
    digest: string,
    appDigest: string,
    attemptId: string,
    requestsPerSecond: number,
    maxInFlight: number,
    leaseMilliseconds: number,
    appRequestsPerSecond: number,
  ): [number, number] {
    let bucket = this.memoryAdmissions.get(digest);
    if (!bucket) {
      bucket = {
        globalRequests: [],
        inFlight: new Map(),
        appRequests: new Map(),
      };
      this.memoryAdmissions.set(digest, bucket);
    }

    const now = Date.now();
    bucket.globalRequests = bucket.globalRequests.filter((timestamp) => timestamp > now - 1_000);
    for (const [id, expiresAt] of bucket.inFlight) {
      if (expiresAt <= now) bucket.inFlight.delete(id);
    }
    for (const [id, timestamps] of bucket.appRequests) {
      const active = timestamps.filter((timestamp) => timestamp > now - 1_000);
      if (active.length) bucket.appRequests.set(id, active);
      else bucket.appRequests.delete(id);
    }
    const appRequests = bucket.appRequests.get(appDigest) ?? [];

    if (bucket.globalRequests.length >= requestsPerSecond) return [0, 1];
    if (bucket.inFlight.size >= maxInFlight) return [0, 2];
    if (appRequests.length >= appRequestsPerSecond) return [0, 3];

    bucket.globalRequests.push(now);
    appRequests.push(now);
    bucket.appRequests.set(appDigest, appRequests);
    bucket.inFlight.set(attemptId, now + leaseMilliseconds);
    return [1, 0];
  }

  private releaseMemoryAdmission(digest: string, attemptId: string): number {
    return this.memoryAdmissions.get(digest)?.inFlight.delete(attemptId) ? 1 : 0;
  }

  private acquireMemoryCircuit(
    key: string,
    token: string,
    openMilliseconds: number,
    probeLeaseMilliseconds: number,
  ): [number, number] {
    const now = Date.now();
    const state = this.readMemoryValue(this.memoryCircuits, key);
    if (!state) return [1, 0];

    if (state.startsWith('open:')) {
      const openUntil = Number(state.slice('open:'.length));
      if (now < openUntil) {
        return [0, Math.max(1, Math.ceil((openUntil - now) / 1_000))];
      }
      const probeUntil = now + probeLeaseMilliseconds;
      this.writeMemoryValue(
        this.memoryCircuits,
        key,
        `probe:${token}:${probeUntil}`,
        openMilliseconds + probeLeaseMilliseconds,
      );
      return [1, 1];
    }

    if (state.startsWith('probe:')) {
      const match = /^probe:[^:]+:(\d+)$/.exec(state);
      const probeUntil = match ? Number(match[1]) : now + probeLeaseMilliseconds;
      if (match && now >= probeUntil) {
        const openUntil = now + openMilliseconds;
        this.writeMemoryValue(
          this.memoryCircuits,
          key,
          `open:${openUntil}`,
          openMilliseconds + probeLeaseMilliseconds,
        );
        return [0, Math.max(1, Math.ceil(openMilliseconds / 1_000))];
      }
      return [0, Math.max(1, Math.ceil((probeUntil - now) / 1_000))];
    }

    return [1, 0];
  }

  private releaseMemoryCircuitProbe(
    key: string,
    token: string,
    openMilliseconds: number,
    probeLeaseMilliseconds: number,
  ): number {
    const state = this.readMemoryValue(this.memoryCircuits, key);
    const match = state ? /^probe:([^:]+):\d+$/.exec(state) : null;
    if (!match || match[1] !== token) return 0;
    this.writeMemoryValue(
      this.memoryCircuits,
      key,
      `open:${Date.now() - 1}`,
      openMilliseconds + probeLeaseMilliseconds,
    );
    return 1;
  }

  private recordMemoryCircuitOutcome(
    key: string,
    token: string,
    outcome: 'success' | 'failure',
    failureThreshold: number,
    openMilliseconds: number,
    probeLeaseMilliseconds: number,
  ): number {
    const state = this.readMemoryValue(this.memoryCircuits, key);
    if (outcome === 'success') {
      if (state?.startsWith('open:')) return 0;
      if (state?.startsWith('probe:')) {
        const match = /^probe:([^:]+):\d+$/.exec(state);
        if (match?.[1] !== token) return 0;
      }
      this.memoryCircuits.delete(key);
      return 1;
    }

    if (state?.startsWith('open:')) return 0;
    if (state?.startsWith('probe:')) {
      const match = /^probe:([^:]+):\d+$/.exec(state);
      if (match?.[1] !== token) return 0;
      this.writeMemoryValue(
        this.memoryCircuits,
        key,
        `open:${Date.now() + openMilliseconds}`,
        openMilliseconds + probeLeaseMilliseconds,
      );
      return 1;
    }

    const failures = state?.startsWith('closed:')
      ? Number(state.slice('closed:'.length)) + 1
      : 1;
    if (failures >= failureThreshold) {
      this.writeMemoryValue(
        this.memoryCircuits,
        key,
        `open:${Date.now() + openMilliseconds}`,
        openMilliseconds + probeLeaseMilliseconds,
      );
    } else {
      this.writeMemoryValue(this.memoryCircuits, key, `closed:${failures}`, 3_600_000);
    }
    return 1;
  }

  private publishMemoryResult(
    key: string,
    value: string,
    sequence: string,
    ttlSeconds: number,
    leaseToken?: string,
  ): number {
    if (leaseToken && this.readMemoryValue(this.memoryValues, `${key}:lease`) !== leaseToken) {
      return 0;
    }
    const current = this.readMemoryValue(this.memoryValues, `${key}:result`);
    if (current) {
      const currentSequence = String(
        (JSON.parse(current) as { sequence?: unknown }).sequence ?? '0',
      );
      if (
        currentSequence.length > sequence.length ||
        (currentSequence.length === sequence.length && currentSequence > sequence)
      ) {
        return 0;
      }
    }
    this.writeMemoryValue(this.memoryValues, `${key}:result`, value, ttlSeconds * 1_000);
    return 1;
  }

  private acquireMemoryLease(key: string, token: string, ttlSeconds: number): 'OK' | null {
    if (this.readMemoryValue(this.memoryValues, key) !== null) return null;
    this.writeMemoryValue(this.memoryValues, key, token, ttlSeconds * 1_000);
    return 'OK';
  }

  private releaseMemoryLease(key: string, token: string): number {
    if (this.readMemoryValue(this.memoryValues, key) === token) {
      this.memoryValues.delete(key);
      return 1;
    }
    return 0;
  }

  private readMemoryValue(store: Map<string, MemoryValue>, key: string): string | null {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      store.delete(key);
      return null;
    }
    return entry.value;
  }

  private writeMemoryValue(
    store: Map<string, MemoryValue>,
    key: string,
    value: string,
    ttlMilliseconds: number,
  ): void {
    const now = Date.now();
    if (now >= this.nextMemorySweepAt) {
      for (const [storedKey, entry] of this.memoryValues) {
        if (entry.expiresAt <= now) this.memoryValues.delete(storedKey);
      }
      this.nextMemorySweepAt = now + 60_000;
    }
    store.set(key, { value, expiresAt: now + ttlMilliseconds });
  }

  private memoryKeysWithPrefix(prefix: string): string[] {
    const keys: string[] = [];
    for (const key of this.memoryValues.keys()) {
      if (key.startsWith(prefix) && this.readMemoryValue(this.memoryValues, key) !== null) {
        keys.push(key);
      }
    }
    return keys;
  }

  private deleteMemoryKeys(keys: string[]): number {
    let deleted = 0;
    for (const key of keys) {
      if (this.memoryValues.delete(key)) deleted += 1;
    }
    return deleted;
  }

  private warnMemoryFallback(storage: RoutingStorage): void {
    if (this.fallbackWarnings.has(storage)) return;
    this.fallbackWarnings.add(storage);
    this.logger.warn(
      `Redis ${storage} storage is unavailable; using process-local memory fallback.`,
    );
  }

  private async run<T>(
    operation: (client: RoutingRedisClient) => Promise<T>,
    storage: RoutingStorage,
    memoryFallback: () => T | Promise<T>,
    allowMemoryFallback = true,
  ): Promise<T> {
    if ((this.redisRetryAt[storage] ?? 0) > Date.now()) {
      if (!allowMemoryFallback) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_ADMISSION_UNAVAILABLE',
          message: 'Shared provider admission or result storage is unavailable.',
        });
      }
      this.warnMemoryFallback(storage);
      return memoryFallback();
    }
    try {
      const client = await this.getClient(storage);
      const timeoutMilliseconds = Number(
        this.config.get<string>('ROUTING_REDIS_COMMAND_TIMEOUT_MS', '1500'),
      );
      let timeout: NodeJS.Timeout | undefined;
      try {
        const result = await Promise.race([
          operation(client),
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(
              () => reject(new Error('Redis command deadline exceeded.')),
              timeoutMilliseconds,
            );
          }),
        ]);
        this.redisRetryAt[storage] = undefined;
        this.fallbackWarnings.delete(storage);
        return result;
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    } catch {
      const retryMilliseconds = Number(
        this.config.get<string>('ROUTING_REDIS_RETRY_INTERVAL_MS', '5000'),
      );
      this.redisRetryAt[storage] = Date.now() +
        (Number.isSafeInteger(retryMilliseconds) && retryMilliseconds >= 500
          ? retryMilliseconds
          : 5_000);
      if (!allowMemoryFallback) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_ADMISSION_UNAVAILABLE',
          message: 'Shared provider admission or result storage is unavailable.',
        });
      }
      this.warnMemoryFallback(storage);
      return memoryFallback();
    }
  }

  private async getClient(
    storage: 'admission' | 'results',
  ): Promise<RoutingRedisClient> {
    const current = this.clients[storage];
    if (current?.isReady) return current;
    const pending = this.connecting[storage];
    if (pending) return pending;

    const url = this.config.get<string>('REDIS_URL')?.trim();
    if (!url) {
      throw new ServiceUnavailableException({
        code: 'SHARED_CACHE_UNAVAILABLE',
        message: 'Shared routing storage is not configured.',
      });
    }
    const password = this.config.get<string>('REDIS_PASSWORD');
    const client = createRoutingRedisClient(url, password || undefined);
    client.on('error', () => undefined);
    const connection = client
      .connect()
      .then(async () => {
        this.connecting[storage] = undefined;
        if (this.shuttingDown) {
          if (client.isOpen) await client.quit().catch(() => undefined);
          throw new Error('Redis client connection completed during shutdown.');
        }
        this.clients[storage] = client;
        return client;
      })
      .catch((error: unknown) => {
        this.connecting[storage] = undefined;
        this.clients[storage] = undefined;
        throw error;
      });
    this.connecting[storage] = connection;
    return connection;
  }
}

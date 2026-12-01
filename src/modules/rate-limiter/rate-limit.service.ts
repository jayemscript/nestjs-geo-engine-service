import { Injectable } from '@nestjs/common';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  windowSeconds: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

@Injectable()
export class RateLimitService {
  private readonly requests = new Map<string, number[]>();
  private readonly retentionMs = 5 * 60 * 1000;

  consume(
    key: string,
    limit: number,
    windowSeconds: number,
    ceilingPerMinute: number,
  ): RateLimitResult {
    const now = Date.now();
    const timestamps = (this.requests.get(key) ?? []).filter(
      (timestamp) => now - timestamp < this.retentionMs,
    );
    const windowMs = windowSeconds * 1000;
    const inWindow = timestamps.filter((timestamp) => now - timestamp < windowMs);
    const inMinute = timestamps.filter((timestamp) => now - timestamp < 60_000);
    const windowExceeded = inWindow.length >= limit;
    const ceilingExceeded = inMinute.length >= ceilingPerMinute;
    const allowed = !windowExceeded && !ceilingExceeded;

    const nextAllowedAt = Math.max(
      windowExceeded && inWindow.length ? inWindow[0] + windowMs : now,
      ceilingExceeded && inMinute.length ? inMinute[0] + 60_000 : now,
    );
    if (allowed) timestamps.push(now);
    this.requests.set(key, timestamps);

    // Periodically discard inactive keys so long-lived processes do not grow forever.
    if (this.requests.size > 10_000) this.prune(now);

    return {
      allowed,
      limit: Math.min(limit, ceilingPerMinute),
      windowSeconds,
      remaining: allowed
        ? Math.max(
            0,
            Math.min(limit - inWindow.length - 1, ceilingPerMinute - inMinute.length - 1),
          )
        : 0,
      resetAt: Math.ceil(
        (allowed
          ? Math.max(
              inWindow.length ? inWindow[0] + windowMs : now + windowMs,
              inMinute.length ? inMinute[0] + 60_000 : now + 60_000,
            )
          : nextAllowedAt) / 1000,
      ),
      retryAfterSeconds: allowed
        ? 0
        : Math.max(1, Math.ceil((nextAllowedAt - now) / 1000)),
    };
  }

  private prune(now: number): void {
    for (const [key, timestamps] of this.requests) {
      const active = timestamps.filter(
        (timestamp) => now - timestamp < this.retentionMs,
      );
      if (active.length) this.requests.set(key, active);
      else this.requests.delete(key);
    }
  }
}

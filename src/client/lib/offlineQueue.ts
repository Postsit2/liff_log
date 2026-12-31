export type QueuedPunch = {
  kind: 'in' | 'out'
  coords?: { lat: number; lon: number }
  noCamera?: boolean
  qrToken?: string
  deviceId?: string
  queuedAt: number
  attempts?: number
  nextRetryAt?: number
}

export function parseQueue(raw: string | null): QueuedPunch[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as QueuedPunch[]) : []
  } catch {
    return []
  }
}

export function stringifyQueue(queue: QueuedPunch[]): string {
  return JSON.stringify(queue)
}

/** Exponential backoff capped at 5 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(5 * 60_000, 1_000 * 2 ** Math.max(0, attempts - 1))
}

export type ProcessResult = {
  remaining: QueuedPunch[]
  synced: number
  dropped: number
  stoppedForAuth: boolean
}

/**
 * Processes a queue of offline punches. `punch` performs the actual request and
 * may throw an object with a numeric `status` (e.g. an ApiError). Items that
 * conflict (409) or fail too many times are dropped; auth/permission failures
 * stop further processing and keep the rest for later.
 */
export async function processOfflineQueue(
  queue: QueuedPunch[],
  punch: (item: QueuedPunch) => Promise<unknown>,
  now: number = Date.now(),
  maxAttempts: number = 10,
): Promise<ProcessResult> {
  const remaining: QueuedPunch[] = []
  let synced = 0
  let dropped = 0
  let stoppedForAuth = false

  for (const item of queue) {
    if (stoppedForAuth) {
      remaining.push(item)
      continue
    }
    if (item.nextRetryAt && item.nextRetryAt > now) {
      remaining.push(item)
      continue
    }

    try {
      await punch(item)
      synced += 1
    } catch (caught) {
      const status = (caught as { status?: number } | null)?.status
      if (status === 409) {
        dropped += 1
        continue
      }
      if (status === 401 || status === 403) {
        remaining.push(item)
        stoppedForAuth = true
        continue
      }
      const attempts = (item.attempts ?? 0) + 1
      if (attempts >= maxAttempts) {
        dropped += 1
        continue
      }
      remaining.push({
        ...item,
        attempts,
        nextRetryAt: now + backoffMs(attempts),
      })
    }
  }

  return { remaining, synced, dropped, stoppedForAuth }
}

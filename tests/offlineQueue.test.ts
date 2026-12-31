import { expect, test } from 'bun:test'
import {
  backoffMs,
  parseQueue,
  processOfflineQueue,
  stringifyQueue,
  type QueuedPunch,
} from '../src/client/lib/offlineQueue'

const item = (overrides: Partial<QueuedPunch> = {}): QueuedPunch => ({
  kind: 'in',
  queuedAt: 1000,
  ...overrides,
})

test('parseQueue returns [] for empty or invalid input', () => {
  expect(parseQueue(null)).toEqual([])
  expect(parseQueue('')).toEqual([])
  expect(parseQueue('not json')).toEqual([])
  expect(parseQueue('{"a":1}')).toEqual([])
})

test('parseQueue and stringifyQueue round trip', () => {
  const queue = [item({ kind: 'out', attempts: 2, nextRetryAt: 5000 })]
  expect(parseQueue(stringifyQueue(queue))).toEqual(queue)
})

test('backoffMs grows exponentially and caps at 5 minutes', () => {
  expect(backoffMs(1)).toBe(1000)
  expect(backoffMs(2)).toBe(2000)
  expect(backoffMs(10)).toBe(5 * 60_000)
})

test('processOfflineQueue syncs successful punches and empties the queue', async () => {
  const queue = [item(), item({ kind: 'out' })]
  const punch = async () => {}
  const result = await processOfflineQueue(queue, punch, 1000)
  expect(result.synced).toBe(2)
  expect(result.remaining).toEqual([])
  expect(result.dropped).toBe(0)
  expect(result.stoppedForAuth).toBe(false)
})

test('processOfflineQueue retries with backoff on network errors', async () => {
  const queue = [item({ attempts: 0 })]
  const punch = async () => {
    throw { status: 0 }
  }
  const result = await processOfflineQueue(queue, punch, 1000)
  expect(result.synced).toBe(0)
  expect(result.remaining).toHaveLength(1)
  expect(result.remaining[0]!.attempts).toBe(1)
  expect(result.remaining[0]!.nextRetryAt).toBe(1000 + 1000)
})

test('processOfflineQueue skips items not yet due for retry', async () => {
  const queue = [item({ nextRetryAt: 5000 })]
  let called = false
  const punch = async () => {
    called = true
  }
  const result = await processOfflineQueue(queue, punch, 1000)
  expect(called).toBe(false)
  expect(result.synced).toBe(0)
  expect(result.remaining).toHaveLength(1)
})

test('processOfflineQueue drops conflicting (409) items', async () => {
  const queue = [item()]
  const punch = async () => {
    throw { status: 409 }
  }
  const result = await processOfflineQueue(queue, punch, 1000)
  expect(result.dropped).toBe(1)
  expect(result.remaining).toEqual([])
})

test('processOfflineQueue stops on auth errors and keeps the rest', async () => {
  const queue = [item(), item({ kind: 'out' })]
  const punch = async (q: QueuedPunch) => {
    if (q.kind === 'in') throw { status: 401 }
  }
  const result = await processOfflineQueue(queue, punch, 1000)
  expect(result.stoppedForAuth).toBe(true)
  expect(result.remaining).toHaveLength(2)
})

test('processOfflineQueue drops items after too many attempts', async () => {
  const queue = [item({ attempts: 9 })]
  const punch = async () => {
    throw { status: 500 }
  }
  const result = await processOfflineQueue(queue, punch, 1000)
  expect(result.dropped).toBe(1)
  expect(result.remaining).toEqual([])
})

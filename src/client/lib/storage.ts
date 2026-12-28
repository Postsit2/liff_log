import type { PinoraState } from '../../shared/types'
import { createMockState } from '../data/mock'

export const STORAGE_KEY = 'pinora:v1'
/** Approximate browser LocalStorage budget, used for the usage meter. */
export const STORAGE_BUDGET = 5 * 1024 * 1024

/**
 * Storage boundary for Pinora.
 *
 * The UI only needs `load` and `save`. To move to Supabase or Firebase, swap
 * this object for an async repository that reads/writes the same PinoraState
 * shape (one document per owner, or boards + items tables).
 */
export type PinoraRepository = {
  load: () => PinoraState
  save: (state: PinoraState) => void
}

function isPinoraState(value: unknown): value is PinoraState {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<PinoraState>
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.boards) &&
    Boolean(candidate.owner && typeof candidate.owner.name === 'string')
  )
}

export const localPinoraRepository: PinoraRepository = {
  load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed: unknown = JSON.parse(raw)
        if (isPinoraState(parsed)) return parsed
      }
    } catch {
      // Corrupt or unavailable storage falls back to the starter boards.
    }
    return createMockState()
  },
  save(state) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  },
}

/** UTF-16 bytes used by the serialized state, so the meter matches reality. */
export function estimateStateSize(state: PinoraState): number {
  try {
    return JSON.stringify(state).length * 2
  } catch {
    return 0
  }
}

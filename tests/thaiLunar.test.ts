import { expect, test } from 'bun:test'
import { isWanPhra } from '../src/worker/thaiLunar'

test('isWanPhra returns true only on full-moon (15 ค่ำ) days', () => {
  expect(isWanPhra('2026-01-03')).toBe(true)
  expect(isWanPhra('2026-03-03')).toBe(true)
  expect(isWanPhra('2026-05-31')).toBe(true)
  expect(isWanPhra('2026-07-29')).toBe(true)
})

test('isWanPhra returns false on non-full-moon days', () => {
  expect(isWanPhra('2026-01-11')).toBe(false)
  expect(isWanPhra('2026-03-11')).toBe(false)
  expect(isWanPhra('2026-03-18')).toBe(false)
  expect(isWanPhra('2026-12-25')).toBe(false)
})

test('isWanPhra returns false for out-of-range or invalid input', () => {
  expect(isWanPhra('1800-01-01')).toBe(false)
  expect(isWanPhra('not-a-date')).toBe(false)
})
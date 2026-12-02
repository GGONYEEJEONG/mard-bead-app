import { describe, expect, it } from 'vitest'
import { needsLabelBand, normalizeCode, palette, relativeLuminance } from './palette'

describe('normalizeCode', () => {
  it('앞 0과 대소문자를 맞춘다', () => {
    expect(normalizeCode('A01')).toBe('A1')
    expect(normalizeCode(' h07 ')).toBe('H7')
    expect(normalizeCode('M15')).toBe('M15')
    expect(normalizeCode('B10')).toBe('B10')
  })
})

describe('palette', () => {
  it('221색, 9계열, 계열별 개수가 맞다', () => {
    expect(palette.colors).toHaveLength(221)
    const counts = Object.fromEntries(palette.series.map((s) => [s.key, s.colors.length]))
    expect(counts).toEqual({ A: 26, B: 32, C: 29, D: 26, E: 24, F: 25, G: 21, H: 23, M: 15 })
  })
  it('색번호가 겹치지 않는다', () => {
    expect(new Set(palette.colors.map((c) => c.code)).size).toBe(221)
  })
})

describe('대비', () => {
  it('휘도: 검정 0, 흰색 1', () => {
    expect(relativeLuminance([0, 0, 0])).toBe(0)
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1, 6)
  })
  it('진한 색에만 흰 띠를 깐다', () => {
    expect(needsLabelBand([0, 0, 0])).toBe(true) // H7
    expect(needsLabelBand([250, 244, 200])).toBe(false) // A1
  })
})

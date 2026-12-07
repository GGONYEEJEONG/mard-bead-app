import { describe, expect, it } from 'vitest'
import { toLabPalette } from './color'
import { EMPTY } from './pattern'
import { applyStyle, lineColorIndex } from './style'

const PAL = toLabPalette([
  { code: 'H7', rgb: [0, 0, 0] },
  { code: 'A1', rgb: [250, 235, 190] },
  { code: 'A2', rgb: [222, 200, 150] },
  { code: 'H6', rgb: [47, 43, 47] },
])
const E = EMPTY
// 5×5: 바깥 빈칸, 검정 윤곽, 안쪽 크림
const grid = Int16Array.from([
  E, 0, 0, 0, E,
  0, 1, 1, 1, 0,
  0, 1, 1, 1, 0,
  0, 1, 1, 1, 0,
  E, 0, 0, 0, E,
])

describe('도안 스타일', () => {
  it('윤곽선 색은 가장 많이 쓰인 어두운 색', () => {
    expect(lineColorIndex(grid, PAL)).toBe(0)
  })
  it('윤곽선 색 바꾸기', () => {
    const out = applyStyle(grid, 5, 5, PAL, { outline: 3, shade: false })
    expect([...out].filter((v) => v === 3).length).toBe(12)
    expect([...out].filter((v) => v === 0).length).toBe(0)
  })
  it('윤곽 안쪽 한 줄 그림자, 가운데는 그대로', () => {
    const out = applyStyle(grid, 5, 5, PAL, { outline: -1, shade: true })
    expect(out[12]).toBe(1)
    expect(out[6]).toBe(2)
    expect(out[8]).toBe(2)
  })
  it('둘 다 끄면 그대로', () => {
    expect(applyStyle(grid, 5, 5, PAL, { outline: -1, shade: false })).toBe(grid)
  })
})

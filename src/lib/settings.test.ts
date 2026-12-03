import { describe, expect, it } from 'vitest'
import { parseBoardCells } from './settings'
import { patternTicks } from './drawPattern'

describe('parseBoardCells', () => {
  it('저장된 판 크기를 읽고, 없거나 이상하면 52칸', () => {
    expect(parseBoardCells('78')).toBe(78)
    expect(parseBoardCells('29')).toBe(29)
    expect(parseBoardCells(null)).toBe(52)
    expect(parseBoardCells('60')).toBe(52)
    expect(parseBoardCells('abc')).toBe(52)
  })
})

describe('patternTicks', () => {
  it('1, 5칸마다, 마지막 칸 번호(앞 숫자와 너무 붙으면 앞 숫자를 뺀다)', () => {
    expect(patternTicks(50)).toEqual([1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50])
    expect(patternTicks(58)).toEqual([1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 58])
    expect(patternTicks(74)).toEqual([1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 74])
    expect(patternTicks(51)).toEqual([1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 51])
    expect(patternTicks(3)).toEqual([1, 3])
  })
})

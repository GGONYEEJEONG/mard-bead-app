import { describe, expect, it } from 'vitest'
import { singleBoardFor } from './settings'
import { patternTicks } from './drawPattern'

describe('singleBoardFor', () => {
  it('테두리 1칸을 두고 들어가는 가장 작은 한 장짜리 판', () => {
    expect(singleBoardFor(50, 40, 1)).toBe(52)
    expect(singleBoardFor(55, 61, 1)).toBe(78)
    expect(singleBoardFor(88, 80, 1)).toBe(104)
    expect(singleBoardFor(103, 150, 1)).toBe(0)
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

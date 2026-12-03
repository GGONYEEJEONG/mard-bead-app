import { describe, expect, it } from 'vitest'
import { singleBoardFor } from './settings'

describe('singleBoardFor', () => {
  it('테두리 1칸을 두고 들어가는 가장 작은 한 장짜리 판', () => {
    expect(singleBoardFor(50, 40, 1)).toBe(52)
    expect(singleBoardFor(55, 61, 1)).toBe(78)
    expect(singleBoardFor(88, 80, 1)).toBe(104)
    expect(singleBoardFor(103, 150, 1)).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { rgbToLab, type LabColor } from './color'
import { EMPTY } from './pattern'
import { softenShadows } from './shadows'

const lab = (hex: string): LabColor => {
  const n = parseInt(hex.slice(1), 16)
  return { lab: rgbToLab([n >> 16, (n >> 8) & 255, n & 255]) } as LabColor
}
// 0 몸(H13 연노랑), 1 그늘(G11 진한 노랑), 2 중간(G16), 3 검정 선, 4 분홍 볼(E15)
const pal = [lab('#F5ECD2'), lab('#E0C593'), lab('#F8DFB8'), lab('#1D1414'), lab('#F8C7C9')]
const grid = (rows: string[]) => Int16Array.from(rows.join('').split('').map((ch) => (ch === '.' ? EMPTY : Number(ch))))
const img = grid([
  '000000',
  '011030',
  '011040',
  '000000',
])

describe('softenShadows', () => {
  it('그대로면 바꾸지 않는다', () => {
    expect(softenShadows(img, 6, 4, pal, 'keep')).toBe(img)
  })
  it('없애기: 몸 안의 그늘은 몸 색으로, 선·볼은 그대로', () => {
    const out = softenShadows(img, 6, 4, pal, 'remove')
    expect([...out]).toEqual([...grid(['000000', '000030', '000040', '000000'])])
  })
  it('연하게: 그늘은 몸 색과 그늘 사이 색으로', () => {
    const out = softenShadows(img, 6, 4, pal, 'soft')
    expect(out[7]).not.toBe(1)
    expect(out[10]).toBe(3)
    expect(out[16]).toBe(4)
  })
})

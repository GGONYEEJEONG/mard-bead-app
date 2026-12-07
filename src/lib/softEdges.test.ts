import { describe, expect, it } from 'vitest'
import { snapSoftEdges, softShare } from './softEdges'
import type { RgbaImage } from './pattern'

/** 흰 바탕에 굵기 10px 검은 세로선. blur>0이면 가로로 흐려서 선 양옆이 회색으로 번진다 */
function bar(blur: number): RgbaImage {
  const w = 40, h = 20, data = new Uint8ClampedArray(w * h * 4)
  const row = Array.from({ length: w }, (_, x) => (x >= 15 && x < 25 ? 0 : 255))
  const soft = row.map((_, x) => {
    let t = 0, n = 0
    for (let k = -blur; k <= blur; k++) { const xx = Math.min(w - 1, Math.max(0, x + k)); t += row[xx]; n++ }
    return Math.round(t / n)
  })
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4
      data[p] = data[p + 1] = data[p + 2] = soft[x]
      data[p + 3] = 255
    }
  return { width: w, height: h, data }
}
const greys = (img: RgbaImage) => { let n = 0; for (let p = 0; p < img.data.length; p += 4) if (img.data[p] > 30 && img.data[p] < 225) n++; return n }

describe('흐린 가장자리 정리', () => {
  it('또렷한 그림은 그대로 둔다', () => {
    const img = bar(0)
    expect(softShare(img)).toBeLessThan(0.45)
    expect(snapSoftEdges(img)).toBe(img)
  })
  it('흐린 선 옆 회색 띠를 검정·흰색으로 되돌린다', () => {
    const img = bar(2)
    expect(greys(img)).toBeGreaterThan(0)
    expect(softShare(img)).toBeGreaterThanOrEqual(0.45)
    expect(greys(snapSoftEdges(img))).toBe(0)
  })
})

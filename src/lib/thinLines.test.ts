import { describe, expect, it } from 'vitest'
import { toLabPalette } from './color'
import { EMPTY, buildPattern, type RgbaImage } from './pattern'
import { redrawThinLines } from './thinLines'

const W = 0xfffaf0, K = 0x000000
/** 흰 바탕 w×h 이미지에 굵기 t 픽셀 선(꼭짓점 목록)을 그린다 */
function lineImage(w: number, h: number, polys: Array<Array<[number, number]>>, t: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) { data[i * 4] = 255; data[i * 4 + 1] = 250; data[i * 4 + 2] = 240; data[i * 4 + 3] = 255 }
  for (const poly of polys)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      for (let k = 0; k + 1 < poly.length; k++) {
        const [ax, ay] = poly[k], [bx, by] = poly[k + 1]
        const dx = bx - ax, dy = by - ay
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
        if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= t / 2) { const p = (y * w + x) * 4; data[p] = data[p + 1] = data[p + 2] = 0; break }
      }
    }
  return { width: w, height: h, data }
}
/** 선 칸을 칸마다 굵게 그린 시작 도안(가는 선이 2칸 굵기로 잡힌 상황) */
function coarse(img: RgbaImage, cols: number, rows: number): Int32Array {
  const cw = img.width / cols, ch = img.height / rows
  const out = new Int32Array(cols * rows).fill(W)
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++)
    if (img.data[(y * img.width + x) * 4] < 50) out[Math.floor(y / ch) * cols + Math.floor(x / cw)] = K
  return out
}

describe('짧고 가는 선 다시 그리기', () => {
  it('ω 입(지그재그)은 칸 열마다 한 칸인 1칸 굵기 선이 된다', () => {
    const img = lineImage(80, 60, [[[12, 20], [22, 36], [32, 20], [42, 36], [52, 20]]], 5)
    const before = coarse(img, 8, 6)
    const after = redrawThinLines(img, before, 8, 6, 30)
    let dark = 0, thick = 0
    for (let c = 0; c < 8; c++) {
      let n = 0
      for (let r = 0; r < 6; r++) if (after[r * 8 + c] === K) n++
      dark += n
      if (n > 1) thick++
    }
    expect(dark).toBeGreaterThanOrEqual(5)
    // 굵기 2칸 덩어리였던 곳이 줄어든다
    let bd = 0
    for (const v of before) if (v === K) bd++
    expect(dark).toBeLessThan(bd)
    expect(thick).toBeLessThanOrEqual(2)
  })

  it('나란한 짧은 선 두 줄이 칸에서 맞닿으면 1칸 띄운다', () => {
    const img = lineImage(100, 60, [[[45, 10], [45, 35]], [[53, 10], [53, 35]]], 2)
    const after = redrawThinLines(img, coarse(img, 10, 6), 10, 6, 30)
    const colsWith = new Set<number>()
    for (let i = 0; i < after.length; i++) if (after[i] === K) colsWith.add(i % 10)
    const cs = [...colsWith].sort((a, b) => a - b)
    expect(cs.length).toBe(2)
    expect(cs[1] - cs[0]).toBeGreaterThanOrEqual(2)
  })
})

describe('눈 반짝임 지키기', () => {
  it('색 수를 줄여도 반짝임 한 칸은 흰색으로 남는다', () => {
    const PAL = toLabPalette([
      { code: 'H2', rgb: [255, 255, 255] },
      { code: 'A1', rgb: [250, 240, 200] },
      { code: 'H7', rgb: [0, 0, 0] },
      { code: 'F1', rgb: [250, 180, 190] },
    ])
    const SH = 0xfefefe, FACE = 0xfaf0c8
    const cells = new Int32Array(25).fill(FACE)
    for (const i of [6, 7, 8, 11, 12, 13, 16, 17, 18]) cells[i] = K
    cells[6] = SH
    cells[20] = cells[21] = 0xfab4be
    const plain = buildPattern(cells, 5, 5, PAL, { maxColors: 3, cleanLone: false })
    const kept = buildPattern(cells, 5, 5, PAL, { maxColors: 3, cleanLone: false }, new Set([SH]))
    expect(plain.cells[6]).not.toBe(0)
    expect(kept.cells[6]).toBe(0)
    expect(kept.cells.filter((v) => v !== EMPTY).length).toBe(25)
  })
  it('키링 입은 ω 특징(올라간 양끝·가운데 볼록·꼬리)을 살려 다시 그린다', () => {
    const img = lineImage(100, 90, [[[27, 45], [37, 58], [50, 46], [63, 58], [73, 45]], [[37, 58], [37, 75]]], 4)
    const eyes = [{ r0: 2, c0: 1, s: 2 }, { r0: 2, c0: 7, s: 2 }]
    const after = redrawThinLines(img, coarse(img, 10, 9), 10, 9, 30, undefined, { eyes, redrawMouth: true })
    const top = (c: number) => { for (let r = 0; r < 9; r++) if (after[r * 10 + c] === K) return r; return -1 }
    const cs = [...Array(10).keys()].filter((c) => top(c) >= 0)
    const L = cs[0], R = cs[cs.length - 1]
    const mid = cs.filter((c) => c > L && c < R)
    // 양끝은 옆 칸보다 위
    expect(top(L)).toBeLessThan(top(L + 1))
    expect(top(R)).toBeLessThan(top(R - 1))
    // 가운데에 볼록(골짜기보다 위)한 칸이 있다
    expect(mid.some((c) => top(c) < Math.max(top(L + 1), top(R - 1)))).toBe(true)
    // 꼬리: ω 아래 줄보다 더 아래에 칸이 있다
    let low = 0
    for (let i = 0; i < after.length; i++) if (after[i] === K) low = Math.max(low, Math.floor(i / 10))
    expect(low).toBeGreaterThan(top(L + 1))
  })
})

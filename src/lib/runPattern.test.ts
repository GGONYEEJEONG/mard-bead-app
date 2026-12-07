import { describe, expect, it } from 'vitest'
import { EMPTY, type PatternOptions } from './pattern'
import { runPattern } from './runPattern'
import { summarize } from './summary'
import { palette } from './palette'

const opts: PatternOptions = { longSide: 4, maxColors: 0, cleanLone: true, removeBg: true, bgTolerance: 10, sampling: 'average', removeRim: false }

/** 8×8: 검정 배경 + 가운데 4×4 빨강(왼쪽)·파랑(오른쪽) */
function sample() {
  const w = 8, h = 8
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4
      const inside = x >= 2 && x < 6 && y >= 2 && y < 6
      const rgb = !inside ? [0, 0, 0] : x < 4 ? [230, 40, 40] : [40, 80, 220]
      data.set([...rgb, 255], p)
    }
  return { width: w, height: h, data }
}

describe('runPattern', () => {
  it('그림에 맞춤: 윤곽선 굵기(4픽셀)가 비즈 한 칸이 되도록 긴 변 칸 수를 정한다', () => {
    // 200×200 흰 바탕에 굵기 4픽셀 검은 네모 윤곽선 → 200 / 4 = 50칸
    const w = 200, data = new Uint8ClampedArray(w * w * 4)
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const ring = x >= 20 && x < 180 && y >= 20 && y < 180 && !(x >= 24 && x < 176 && y >= 24 && y < 176)
      data.set(ring ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * w + x) * 4)
    }
    const r = runPattern({ width: w, height: w, data }, { ...opts, removeBg: false, longSide: 30, autoFit: true, boardFit: 52 }, palette.colors, new Set())
    expect(r.cols).toBe(50)
    expect(r.rows).toBe(50)
  })
  it('판 맞춤: 판 크기 정사각형, 사방 1칸 여백', () => {
    const r = runPattern(sample(), { ...opts, boardFit: 6 }, palette.colors, new Set())
    expect([r.cols, r.rows]).toEqual([6, 6])
    const c = r.recommended.cells
    for (let i = 0; i < 6; i++) {
      expect(c[i]).toBe(EMPTY) // 맨 윗줄
      expect(c[30 + i]).toBe(EMPTY) // 맨 아랫줄
      expect(c[i * 6]).toBe(EMPTY) // 왼쪽
      expect(c[i * 6 + 5]).toBe(EMPTY) // 오른쪽
    }
    expect(r.recommended.total).toBe(16) // 그림 4×4칸
  })
  it('판 꽉 채우기: 세로로 긴 그림도 안쪽 칸을 가로·세로 모두 채운다', () => {
    const w = 8, h = 16
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) data.set([230, 40, 40, 255], i * 4)
    const tall = { width: w, height: h, data }
    const keep = runPattern(tall, { ...opts, removeBg: false, boardFit: 10 }, palette.colors, new Set())
    expect(keep.recommended.total).toBe(4 * 8) // 비율 유지: 4×8칸
    const fill = runPattern(tall, { ...opts, removeBg: false, boardFit: 10, fillBoard: true }, palette.colors, new Set())
    expect([fill.cols, fill.rows]).toEqual([10, 10])
    expect(fill.recommended.total).toBe(8 * 8) // 사방 1칸 빼고 꽉
    expect(fill.recommended.cells[0]).toBe(EMPTY)
    expect(fill.recommended.cells[11]).not.toBe(EMPTY)
  })
  it('1판 도안의 손볼 곳은 판 테두리 안쪽부터 센다', () => {
    const counts = new Int32Array(palette.colors.length)
    counts[0] = 1
    const p = { cols: 52, rows: 52, cells: new Int16Array(52 * 52), counts, total: 1, cleaned: 0, lone: [{ row: 1, col: 10, color: 0 }] }
    expect(summarize(p, 52, 52, palette.colors, new Set()).fixes[0]).toMatch(/^2행 11열/)
    expect(summarize(p, 52, 52, palette.colors, new Set(), 52, 6, 1).fixes[0]).toMatch(/^1행 10열/)
  })
  it('내 색·추천 색 두 도안을 만들고, 보유 색이 없으면 내 색 도안은 null', () => {
    const r = runPattern(sample(), opts, palette.colors, new Set())
    expect(r.cols).toBe(4)
    expect(r.rows).toBe(4)
    expect(r.mine).toBeNull()
    // 배경을 지운 뒤 투명 여백을 잘라 가운데 4×4픽셀만 4×4칸으로
    expect(r.recommended.total).toBe(16)
    expect(r.recommended.cells.includes(EMPTY)).toBe(false)
    expect(r.removedRatio).toBeCloseTo(48 / 64)
  })
  it('내 색 도안은 보유 색만 쓰고, 색 위치는 전체 팔레트 기준', () => {
    const r = runPattern(sample(), opts, palette.colors, new Set(['H1', 'H7']))
    const used = new Set([...r.mine!.cells].filter((v) => v !== EMPTY).map((v) => palette.colors[v].code))
    for (const c of used) expect(['H1', 'H7']).toContain(c)
    const s = summarize(r.recommended, r.cols, r.rows, palette.colors, new Set(['H1', 'H7']))
    expect(s.total).toBe(16)
    expect(s.missing.length).toBe(s.used.length) // 빨강·파랑은 보유하지 않음
    expect(s.boards.total).toBe(1)
    expect(s.widthCm).toBe('1.0')
  })
  it('키링: 테두리·고리까지 포함해 긴 변이 정한 칸 수 안, 고리 빈칸은 비어 있다', () => {
    // 200×200 흰 바탕에 분홍 원
    const w = 200, data = new Uint8ClampedArray(w * w * 4)
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const inside = (x - 100) ** 2 + (y - 100) ** 2 < 80 ** 2
      data.set(inside ? [245, 160, 180, 255] : [255, 255, 255, 255], (y * w + x) * 4)
    }
    const kopts: PatternOptions = { ...opts, longSide: 20, maxColors: 12, sampling: 'dominant', keyring: { border: 'H7', hook: true, hookShift: 0 } }
    const r = runPattern({ width: w, height: w, data }, kopts, palette.colors, new Set(['H2', 'F1']))
    expect(Math.max(r.cols, r.rows)).toBe(20)
    const rec = r.recommended
    expect(rec.hole).toBeTruthy()
    expect(rec.cells[rec.hole!.row * rec.cols + rec.hole!.col]).toBe(EMPTY)
    const h7 = palette.colors.findIndex((c) => c.code === 'H7')
    expect(rec.counts[h7]).toBeGreaterThan(0)
    expect(rec.cells[(rec.hole!.row - 1) * rec.cols + rec.hole!.col]).toBe(h7)
    // 내 색에 H7이 없으면 가진 색 중 가장 가까운 색으로 두른다
    const used = new Set([...r.mine!.cells].filter((v) => v !== EMPTY).map((v) => palette.colors[v].code))
    for (const c of used) expect(['H2', 'F1']).toContain(c)
    expect(r.bigPieces).toBe(1)
  })
  it('분홍 볼 위 굵고 짧은 빗금은 칸이 작아도 지운다', () => {
    // 200×200 크림 바탕, 가운데 분홍 볼, 볼 위에 굵기 7px·길이 16px 빗금 3개(한 칸 약 7px)
    const w = 200, data = new Uint8ClampedArray(w * w * 4)
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const pink = (x - 100) ** 2 + (y - 100) ** 2 < 40 ** 2
      let rgb = pink ? [248, 199, 201] : [250, 244, 200]
      for (const sx of [78, 96, 114]) {
        // 기울어진 짧은 선: 위 오른쪽 → 아래 왼쪽
        const t = y - 92
        if (t >= 0 && t < 16 && Math.abs(x - (sx + 6 - t * 0.4)) < 3.5) rgb = [20, 15, 15]
      }
      data.set([...rgb, 255], (y * w + x) * 4)
    }
    const r = runPattern({ width: w, height: w, data }, { ...opts, removeBg: false, longSide: 28, sampling: 'dominant' }, palette.colors, new Set())
    // 어두운 비즈(밝기 합 < 150) 칸 수
    const dark = [...r.recommended.cells].filter((v) => v !== EMPTY && palette.colors[v].rgb[0] + palette.colors[v].rgb[1] + palette.colors[v].rgb[2] < 150).length
    expect(dark).toBe(0)
  })
})

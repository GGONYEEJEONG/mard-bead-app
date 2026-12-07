/**
 * 도안 스타일(손도안처럼): 윤곽선 색 바꾸기, 윤곽 안쪽 한 줄 그림자.
 * 둘 다 기본은 꺼짐(원본대로). 팔레트 위치 격자(EMPTY = 빈칸)에서 동작한다.
 */
import { deltaE2000, type Lab, type LabColor } from './color'
import { EMPTY } from './pattern'

export interface StyleOptions {
  /** 윤곽선(그림에서 가장 많이 쓰인 어두운 색)을 이 팔레트 위치 색으로. -1 = 원본대로 */
  outline: number
  /** 윤곽 바로 안쪽 한 줄을 같은 계열의 조금 진한 색으로 */
  shade: boolean
}

export const STYLE = {
  /** 이 밝기(L) 미만인 색을 선 색 후보로 본다 */
  lineL: 30,
  /** 그림자 색: 바탕색보다 이만큼 어둡게(L) */
  shadeDL: 12,
  /** 그림자 색 후보는 목표 색과 이 거리(ΔE00) 안 */
  shadeMaxDE: 14,
  /** 전체 칸의 이 비율 이상인 큰 면 색에만 그림자 */
  shadeShare: 0.03,
}

const at = (cells: Int16Array, cols: number, rows: number, r: number, c: number) =>
  r < 0 || c < 0 || r >= rows || c >= cols ? EMPTY : cells[r * cols + c]

/** 가장 많이 쓰인 어두운 색(윤곽선 색). 없으면 -1 */
export function lineColorIndex(cells: Int16Array, pal: readonly LabColor[]): number {
  const n = new Map<number, number>()
  for (const v of cells) if (v !== EMPTY && pal[v].lab[0] < STYLE.lineL) n.set(v, (n.get(v) ?? 0) + 1)
  let best = -1, bn = 0
  for (const [v, k] of n) if (k > bn) { bn = k; best = v }
  return best
}

export function applyStyle(input: Int16Array, cols: number, rows: number, pal: readonly LabColor[], opt: StyleOptions): Int16Array {
  if (opt.outline < 0 && !opt.shade) return input
  const cells = input.slice()
  const line = lineColorIndex(cells, pal)
  if (line < 0) return cells
  if (opt.shade) {
    // 그림 바깥과 닿은 선 칸(실루엣 윤곽)
    const rim = new Uint8Array(cells.length)
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (cells[r * cols + c] !== line) continue
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (at(cells, cols, rows, r + dr, c + dc) === EMPTY) rim[r * cols + c] = 1
    }
    let total = 0
    const count = new Map<number, number>()
    for (const v of cells) if (v !== EMPTY) { total++; count.set(v, (count.get(v) ?? 0) + 1) }
    const shadeOf = new Map<number, number>()
    const pick = (v: number) => {
      if (shadeOf.has(v)) return shadeOf.get(v)!
      const [L, a, b] = pal[v].lab
      const want: Lab = [L - STYLE.shadeDL, a * 1.1, b * 1.1]
      let best = -1, bd = STYLE.shadeMaxDE
      pal.forEach((p, k) => {
        if (k === v || k === line || p.lab[0] >= L - 3) return
        const d = deltaE2000(p.lab, want)
        if (d < bd) { bd = d; best = k }
      })
      shadeOf.set(v, best)
      return best
    }
    const out = cells.slice()
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, v = cells[i]
      if (v === EMPTY || v === line || (count.get(v) ?? 0) < STYLE.shadeShare * total) continue
      let nearRim = false
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const rr = r + dr, cc = c + dc
        if (rr >= 0 && cc >= 0 && rr < rows && cc < cols && rim[rr * cols + cc]) nearRim = true
      }
      if (!nearRim) continue
      const s = pick(v)
      if (s >= 0) out[i] = s
    }
    cells.set(out)
  }
  if (opt.outline >= 0) for (let i = 0; i < cells.length; i++) if (cells[i] === line) cells[i] = opt.outline
  return cells
}

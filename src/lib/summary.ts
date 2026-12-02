/** 도안 결과 요약(화면 카드·PNG 범례·테스트 공용). */
import { boardsNeeded } from './pattern'
import type { PatternData } from './runPattern'
import { SETTINGS, approxCm } from './settings'

export interface UsedColor {
  index: number
  code: string
  count: number
  owned: boolean
  /** 세트 1통(약 1,000알)을 넘는지 */
  overSet: boolean
}

export interface PatternSummary {
  cols: number
  rows: number
  widthCm: string
  heightCm: string
  boards: { across: number; down: number; total: number }
  used: UsedColor[]
  total: number
  missing: UsedColor[]
  overSet: UsedColor[]
  /** 손볼 곳 문구(최대 limit개) + 전체 수 */
  fixes: string[]
  fixCount: number
}

export function summarize(
  p: PatternData,
  cols: number,
  rows: number,
  colors: ReadonlyArray<{ code: string }>,
  owned: ReadonlySet<string>,
  boardCells: number = SETTINGS.boardCells,
  limit = 6,
): PatternSummary {
  const used: UsedColor[] = []
  p.counts.forEach((n, i) => {
    if (n > 0) used.push({ index: i, code: colors[i].code, count: n, owned: owned.has(colors[i].code), overSet: n > SETTINGS.beadsPerColor })
  })
  used.sort((a, b) => b.count - a.count || a.index - b.index)
  const fixes = p.lone.slice(0, limit).map((l) => `${l.row + 1}행 ${l.col + 1}열 ${colors[l.color].code}`)
  return {
    cols,
    rows,
    widthCm: approxCm(cols),
    heightCm: approxCm(rows),
    boards: boardsNeeded(cols, rows, boardCells),
    used,
    total: p.total,
    missing: used.filter((u) => !u.owned),
    overSet: used.filter((u) => u.overSet),
    fixes,
    fixCount: p.lone.length,
  }
}

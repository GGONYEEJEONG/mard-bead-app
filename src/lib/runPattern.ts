/**
 * 사진 한 장 → '내 색 도안'과 '추천 색 도안'을 한 번에 만든다. Worker와 테스트에서 같이 쓴다.
 * 결과의 색은 전체 팔레트(colors) 위치로 맞춰 돌려준다.
 */
import { snapSoftEdges } from './softEdges'
import { redrawThinLines } from './thinLines'
import { applyStyle } from './style'
import { softenShadows } from './shadows'
import type { EyeBox } from './pattern'
import { deltaE2000, toLabPalette, type LabColor, type Rgb } from './color'
import { finishKeyring } from './keyring'
import {
  EMPTY,
  buildPattern,
  downsample,
  gridSize,
  removeBackground,
  removeLightRim,
  trimEmptyCells,
  centerOnBoard,
  normalizeDots,
  downsampleLines,
  pickDarkL,
  stripBorderLines,
  BOARD_MARGIN,
  trimTransparent,
  removeSpecks,
  suggestLongSide,
  countColors,
  findLoneCells,
  type LoneCell,
  type PatternOptions,
  type RgbaImage,
} from './pattern'

/** 이 비율(칸 넓이 대비)보다 작은 떨어진 조각은 지운다 */
const SPECK_CELL_SHARE = 0.5

export interface PaletteColor {
  code: string
  rgb: Rgb
}

export interface PatternData {
  /** 이 도안의 칸 수(키링은 테두리 덧대기에 따라 두 도안이 다를 수 있다) */
  cols: number
  rows: number
  /** 키링 고리 빈칸 자리 */
  hole?: { row: number; col: number } | null
  /** 키링: 고리 붙이기 전 몸통(전체 팔레트 위치)과 고리 색 — 고리 자리를 직접 고를 때 */
  body?: { cells: Int16Array; cols: number; rows: number }
  tabColor?: number
  /** 칸마다 전체 팔레트 위치(EMPTY=빈칸) */
  cells: Int16Array
  /** 전체 팔레트 위치별 개수 */
  counts: Int32Array
  total: number
  cleaned: number
  /** 손볼 곳(남은 외톨이), color는 전체 팔레트 위치 */
  lone: LoneCell[]
}

export interface RunResult {
  cols: number
  rows: number
  /** 보유 색이 없으면 null */
  mine: PatternData | null
  recommended: PatternData
  /** 배경 지우기로 지운 픽셀 비율(0~1) */
  removedRatio: number
  /** 키링: 큰 덩어리 수(2 이상이면 '캐릭터 하나만 잘라 주세요') */
  bigPieces?: number
  /** 키링: 배경이 안 지워져 네모 그대로 */
  rectangle?: boolean
  ms: number
}

/** 키링 그림 칸 수: 전체 긴 변 N에서 테두리(좌우·위아래 1칸씩)와 고리 탭(위 2칸)을 뺀 자리에 맞춘다 */
export function keyringPictureLong(w: number, h: number, total: number, hook: boolean): number {
  const maxW = total - 2
  const maxH = total - 2 - (hook ? 2 : 0)
  return w >= h ? Math.max(1, Math.min(maxW, Math.floor((maxH * w) / h))) : Math.max(1, Math.min(maxH, Math.floor((maxW * h) / w)))
}

/** 팔레트에서 테두리 색 자리: 그 색이 있으면 그 색, 없으면 가장 가까운 색 */
function borderIndex(pal: readonly LabColor[], codes: readonly string[], code: string, full: readonly LabColor[], fullCodes: readonly string[]): number {
  const i = codes.indexOf(code)
  if (i >= 0) return i
  const want = full[fullCodes.indexOf(code)]
  if (!want) return -1
  let best = -1, bd = Infinity
  pal.forEach((p, k) => { const d = deltaE2000(p.lab, want.lab); if (d < bd) { bd = d; best = k } })
  return best
}

/** 흰 스티커 테두리 두께 한도(이미지 긴 변 대비, 시험 그림 테두리 약 10~12px/1600px) */
export const RIM_DEPTH = 0.012

const labCache = new WeakMap<readonly PaletteColor[], ReturnType<typeof toLabPalette>>()

export function runPattern(img: RgbaImage, opts: PatternOptions, colors: readonly PaletteColor[], ownedCodes: ReadonlySet<string>): RunResult {
  const t0 = performance.now()
  let full = labCache.get(colors)
  if (!full) {
    full = toLabPalette(colors)
    labCache.set(colors, full)
  }
  // 화면 캡처 가장자리의 얇은 테두리 선은 그림이 아니다
  let src = stripBorderLines(img)
  // 흐린 그림: 선과 바탕 사이 회색 띠를 양쪽 색으로 되돌린다(그림 방식만)
  if (opts.sampling === 'dominant') src = snapSoftEdges(src)
  let removed = 0
  if (opts.removeBg) {
    const r = removeBackground(src, opts.bgTolerance)
    src = r.image
    removed = r.removed
  }
  // 흰 스티커 테두리: 이미지 긴 변의 1.2% 두께까지만 지운다
  if (opts.removeRim) src = removeLightRim(src, Math.max(2, Math.round(Math.max(img.width, img.height) * RIM_DEPTH)))
  const kr = opts.keyring
  const fit = kr || opts.autoFit ? 0 : (opts.boardFit ?? 0)
  let long = fit > 0 ? Math.max(1, fit - 2 * BOARD_MARGIN) : opts.longSide
  // 비즈 반 알보다 작은 떨어진 조각(캡처 모서리 찌꺼기 등)은 지운다
  if (removed > 0) {
    const cellPx = Math.max(src.width, src.height) / long
    src = removeSpecks(src, Math.max(4, SPECK_CELL_SHARE * cellPx * cellPx))
  }
  // 투명 여백을 잘라 칸을 그림에 다 쓴다
  src = trimTransparent(src)
  // 꽉 채우기: 가로·세로 모두 안쪽 칸 수로(그림이 늘어난다)
  // 그림에 맞춤: 선 굵기를 재서 칸 수를 정한다(선이 거의 없으면 정한 longSide 그대로)
  if (opts.autoFit && !kr) long = suggestLongSide(src, pickDarkL(src)) || long
  if (kr) long = keyringPictureLong(src.width, src.height, opts.longSide, kr.hook)
  const [gc, gr] = fit > 0 && opts.fillBoard ? [long, long] : gridSize(src.width, src.height, long)
  // 윤곽선 밝기 기준은 그림마다(검은 선 / 짙은 갈색 선)
  const darkL = pickDarkL(src)
  let sampled = opts.sampling === 'dominant' ? downsampleLines(src, gc, gr, darkL) : downsample(src, gc, gr)
  // 눈·점은 크기를 고르게(두 눈 짝짝이 방지)
  const shine = new Set<number>()
  const eyes: EyeBox[] = []
  if (opts.sampling === 'dominant') sampled = normalizeDots(src, sampled, gc, gr, darkL, shine, eyes)
  // 짧고 가는 선(입·감은 눈·움직임 선)은 1칸 굵기로 다시 그리고, 그 칸은 외톨이 정리에서 지킨다
  if (opts.sampling === 'dominant') sampled = redrawThinLines(src, sampled, gc, gr, darkL, shine, { eyes, joinCorners: !!kr, redrawMouth: !!kr })
  // 가장자리 빈 줄은 잘라 낸다(그림이 절반 미만인 가장자리 칸)
  const trimmed = trimEmptyCells(sampled, gc, gr)
  let cells = trimmed.cells
  let cols = trimmed.cols
  let rows = trimmed.rows
  if (fit > 0) {
    // 판 한 장 크기로, 그림은 가운데에 사방 여백을 두고
    cells = centerOnBoard(cells, cols, rows, fit, fit)
    cols = fit
    rows = fit
  }

  const toGlobal = (map: number[], res: ReturnType<typeof buildPattern>): PatternData => {
    const g = new Int16Array(res.cells.length)
    for (let i = 0; i < g.length; i++) g[i] = res.cells[i] === EMPTY ? EMPTY : map[res.cells[i]]
    const counts = new Int32Array(colors.length)
    res.counts.forEach((n, i) => { if (n) counts[map[i]] += n })
    return { cols: res.cols, rows: res.rows, cells: g, counts, total: res.total, cleaned: res.cleaned, lone: res.lone.map((l) => ({ ...l, color: map[l.color] })) }
  }

  const fullCodes = colors.map((c) => c.code)
  let bigPieces: number | undefined
  let rectangle: boolean | undefined
  /** 한 팔레트로 도안 만들기(키링이면 마무리까지) */
  const make = (map: number[]): PatternData => {
    const pal = map.map((i) => full[i])
    /** 도안 만들기 + 그림자 정리 */
    const build = (o: PatternOptions) => {
      const r = buildPattern(cells, cols, rows, pal, o, shine)
      if (!o.shadow || o.shadow === 'keep') return r
      const s = softenShadows(r.cells, cols, rows, pal, o.shadow, o.maxColors)
      const counts = countColors(s, pal.length)
      let total = 0
      counts.forEach((k) => { total += k })
      return { ...r, cells: s, counts, total, lone: findLoneCells(s, cols, rows) }
    }
    let res = build(opts)
    const codesAll = map.map((i) => fullCodes[i])
    if (opts.style && (opts.style.outline || opts.style.shade)) {
      const outline = opts.style.outline ? borderIndex(pal, codesAll, opts.style.outline, full, fullCodes) : -1
      const styled = applyStyle(res.cells, cols, rows, pal, { outline, shade: opts.style.shade })
      const counts = countColors(styled, pal.length)
      let total = 0
      counts.forEach((n) => { total += n })
      res = { ...res, cells: styled, counts, total, lone: findLoneCells(styled, cols, rows) }
    }
    if (!kr) return toGlobal(map, res)
    const codes = map.map((i) => fullCodes[i])
    const border = kr.border ? borderIndex(pal, codes, kr.border, full, fullCodes) : -1
    // 테두리 색이 새로 들어가 최대 색 수를 넘으면 한 색 적게 다시 만든다
    if (border >= 0 && opts.maxColors > 0 && !res.counts[border]) {
      let used = 0
      res.counts.forEach((n) => { if (n) used++ })
      if (used >= opts.maxColors) res = build({ ...opts, maxColors: opts.maxColors - 1 })
    }
    const k = finishKeyring({ cells: res.cells, cols, rows }, pal, { border, hook: kr.hook, hookShift: kr.hookShift })
    bigPieces = Math.max(bigPieces ?? 0, k.bigPieces)
    rectangle = rectangle || k.rectangle
    const counts = countColors(k.cells, pal.length)
    let total = 0
    counts.forEach((n) => { total += n })
    const out = toGlobal(map, { cols: k.cols, rows: k.rows, cells: k.cells, counts, total, cleaned: res.cleaned, lone: [] })
    out.hole = k.hole
    const bc = new Int16Array(k.body.cells.length)
    for (let i = 0; i < bc.length; i++) bc[i] = k.body.cells[i] === EMPTY ? EMPTY : map[k.body.cells[i]]
    out.body = { cells: bc, cols: k.body.cols, rows: k.body.rows }
    out.tabColor = map[k.tabColor]
    return out
  }

  const recommended = make(full.map((_, i) => i))

  const ownedMap: number[] = []
  colors.forEach((c, i) => { if (ownedCodes.has(c.code)) ownedMap.push(i) })
  const mine = ownedMap.length ? make(ownedMap) : null

  return {
    cols: recommended.cols,
    rows: recommended.rows,
    mine,
    recommended,
    removedRatio: removed / Math.max(1, img.width * img.height),
    bigPieces,
    rectangle,
    ms: performance.now() - t0,
  }
}

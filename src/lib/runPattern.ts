/**
 * 사진 한 장 → '내 색 도안'과 '추천 색 도안'을 한 번에 만든다. Worker와 테스트에서 같이 쓴다.
 * 결과의 색은 전체 팔레트(colors) 위치로 맞춰 돌려준다.
 */
import { toLabPalette, type Rgb } from './color'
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
  ms: number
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
  let removed = 0
  if (opts.removeBg) {
    const r = removeBackground(src, opts.bgTolerance)
    src = r.image
    removed = r.removed
  }
  // 흰 스티커 테두리: 이미지 긴 변의 1.2% 두께까지만 지운다
  if (opts.removeRim) src = removeLightRim(src, Math.max(2, Math.round(Math.max(img.width, img.height) * RIM_DEPTH)))
  const fit = opts.autoFit ? 0 : (opts.boardFit ?? 0)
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
  if (opts.autoFit) long = suggestLongSide(src, pickDarkL(src)) || long
  const [gc, gr] = fit > 0 && opts.fillBoard ? [long, long] : gridSize(src.width, src.height, long)
  // 윤곽선 밝기 기준은 그림마다(검은 선 / 짙은 갈색 선)
  const darkL = pickDarkL(src)
  let sampled = opts.sampling === 'dominant' ? downsampleLines(src, gc, gr, darkL) : downsample(src, gc, gr)
  // 눈·점은 크기를 고르게(두 눈 짝짝이 방지)
  if (opts.sampling === 'dominant') sampled = normalizeDots(src, sampled, gc, gr, darkL)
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
    return { cells: g, counts, total: res.total, cleaned: res.cleaned, lone: res.lone.map((l) => ({ ...l, color: map[l.color] })) }
  }

  const fullMap = full.map((_, i) => i)
  const recommended = toGlobal(fullMap, buildPattern(cells, cols, rows, full, opts))

  const ownedMap: number[] = []
  colors.forEach((c, i) => { if (ownedCodes.has(c.code)) ownedMap.push(i) })
  const mine = ownedMap.length
    ? toGlobal(ownedMap, buildPattern(cells, cols, rows, ownedMap.map((i) => full[i]), opts))
    : null

  return { cols, rows, mine, recommended, removedRatio: removed / Math.max(1, img.width * img.height), ms: performance.now() - t0 }
}

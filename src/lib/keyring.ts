/**
 * 키링 마무리: v0.2 엔진이 색을 정한 칸 격자(팔레트 위치, EMPTY=빈칸)를 받아
 * 실루엣 보강 → 테두리 → 가는 곳 덧대기 → 고리 탭 순서로 다듬는다.
 * 색 계산은 하지 않고 칸 모양만 다룬다(3D 앞판·뒷판에도 다시 쓴다).
 *
 * 비즈는 상하좌우로 맞닿아야 녹아 붙는다. 대각선으로만 닿은 두 칸은 다려도 거의 안 붙는다.
 */
import { deltaE2000, type LabColor } from './color'
import { EMPTY } from './pattern'

/** 설정값 */
export const KEYRING = {
  /** 크기(긴 변 칸 수, 테두리·고리 포함) */
  sizes: [
    { key: 's', label: '소', cells: 30 },
    { key: 'm', label: '중', cells: 35 },
    { key: 'l', label: '대', cells: 40 },
  ],
  customMin: 15,
  customMax: 50,
  defaultMaxColors: 12,
  /** 기본 테두리 색 */
  borderCode: 'H7',
  /** 이 칸 수 이하인 떨어진 조각은 버린다 */
  speckCells: 3,
  /** 이 칸 수 이하인 안쪽 구멍은 메운다 */
  holeCells: 2,
  /** 그림 가장자리 칸이 테두리 색과 이만큼(ΔE00) 가까우면 그 칸을 테두리로 친다(두 겹 방지) */
  outlineMergeDE: 15,
  /** 가장 큰 덩어리의 이 비율 이상이면 큰 덩어리(2개 이상이면 '하나만 잘라 주세요' 안내, 다리로 이음).
   *  이보다 작은 떨어진 장식(음표·당근 등)은 키링에선 버린다(가는 다리로 이으면 부러지기 쉬움) */
  pieceShare: 0.15,
  /** 그림이 둘레 네모를 이 비율 이상 채우면 배경이 안 지워진 네모로 본다 */
  rectFill: 0.92,
  /** 고리 탭 받침을 아래로 이 칸 수까지 덧댄다 */
  maxSupport: 3,
} as const

export interface Grid {
  cells: Int16Array
  cols: number
  rows: number
}

const N4: ReadonlyArray<[number, number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]]
const N8: ReadonlyArray<[number, number]> = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]

function at(g: Grid, r: number, c: number): number {
  return r < 0 || c < 0 || r >= g.rows || c >= g.cols ? EMPTY : g.cells[r * g.cols + c]
}

/** 상하좌우 이웃 중 가장 많은 색(없으면 EMPTY). 같으면 작은 번호. */
function majorityNeighbor(g: Grid, r: number, c: number, nb = N4): number {
  const tally = new Map<number, number>()
  for (const [dr, dc] of nb) {
    const v = at(g, r + dr, c + dc)
    if (v !== EMPTY) tally.set(v, (tally.get(v) ?? 0) + 1)
  }
  let best = EMPTY, most = 0
  for (const [k, n] of tally) if (n > most || (n === most && k < best)) { most = n; best = k }
  return best
}

/** 사방에 n칸씩 빈칸을 두른 새 격자 */
export function pad(g: Grid, top: number, right = top, bottom = top, left = right): Grid {
  const cols = g.cols + left + right, rows = g.rows + top + bottom
  const cells = new Int16Array(cols * rows).fill(EMPTY)
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) cells[(r + top) * cols + c + left] = g.cells[r * g.cols + c]
  return { cells, cols, rows }
}

/** 빈 가장자리 줄을 잘라 낸다 */
export function cropToContent(g: Grid): Grid & { offRow: number; offCol: number } {
  let r0 = g.rows, r1 = -1, c0 = g.cols, c1 = -1
  for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
    if (g.cells[r * g.cols + c] === EMPTY) continue
    if (r < r0) r0 = r
    if (r > r1) r1 = r
    if (c < c0) c0 = c
    if (c > c1) c1 = c
  }
  if (r1 < 0) return { cells: new Int16Array(0), cols: 0, rows: 0, offRow: 0, offCol: 0 }
  const cols = c1 - c0 + 1, rows = r1 - r0 + 1
  const cells = new Int16Array(cols * rows)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells[r * cols + c] = g.cells[(r + r0) * g.cols + c + c0]
  return { cells, cols, rows, offRow: r0, offCol: c0 }
}

/** 상하좌우로 이어진 덩어리. keyOf로 같은 덩어리 조건을 정한다. */
function components(g: Grid, inside: (v: number) => boolean): Int32Array[] {
  const seen = new Uint8Array(g.cells.length)
  const out: Int32Array[] = []
  const stack: number[] = []
  for (let i = 0; i < g.cells.length; i++) {
    if (seen[i] || !inside(g.cells[i])) continue
    const list: number[] = []
    seen[i] = 1
    stack.push(i)
    while (stack.length) {
      const k = stack.pop()!
      list.push(k)
      const r = Math.floor(k / g.cols), c = k % g.cols
      for (const [dr, dc] of N4) {
        const rr = r + dr, cc = c + dc
        if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols) continue
        const j = rr * g.cols + cc
        if (!seen[j] && inside(g.cells[j])) { seen[j] = 1; stack.push(j) }
      }
    }
    out.push(Int32Array.from(list))
  }
  return out
}

/** 채워진 칸 덩어리(상하좌우 연결), 큰 순서 */
export function pieces(g: Grid): Int32Array[] {
  return components(g, (v) => v !== EMPTY).sort((a, b) => b.length - a.length)
}

// ───────────────────────── 1. 실루엣 보강 ─────────────────────────

/**
 * 대각선으로만 닿은 두 칸 사이를 한 칸 채운다. 2×2에서 한 대각선만 차 있으면,
 * 남은 두 빈칸 중 채워진 이웃이 많은 쪽(안쪽)을 상하좌우 이웃 중 많은 색으로 채운다.
 */
export function bridgeDiagonals(g: Grid, fill?: number): Grid {
  const out: Grid = { ...g, cells: new Int16Array(g.cells) }
  let changed = true
  for (let pass = 0; changed && pass < 4; pass++) {
    changed = false
    for (let r = 0; r + 1 < out.rows; r++) {
      for (let c = 0; c + 1 < out.cols; c++) {
        const a = at(out, r, c), b = at(out, r, c + 1), d = at(out, r + 1, c), e = at(out, r + 1, c + 1)
        let empties: Array<[number, number]> | null = null
        if (a !== EMPTY && e !== EMPTY && b === EMPTY && d === EMPTY) empties = [[r, c + 1], [r + 1, c]]
        else if (b !== EMPTY && d !== EMPTY && a === EMPTY && e === EMPTY) empties = [[r, c], [r + 1, c + 1]]
        if (!empties) continue
        const filledAround = ([rr, cc]: [number, number]) => N8.reduce((n, [dr, dc]) => n + (at(out, rr + dr, cc + dc) !== EMPTY ? 1 : 0), 0)
        const [p, q] = empties
        const [rr, cc] = filledAround(q) > filledAround(p) ? q : p
        out.cells[rr * out.cols + cc] = fill ?? majorityNeighbor(out, rr, cc)
        changed = true
      }
    }
  }
  return out
}

/** maxCells칸 이하인 떨어진 조각을 지운다(가장 큰 덩어리는 남김). */
export function dropSpecks(g: Grid, maxCells: number = KEYRING.speckCells): Grid {
  const out: Grid = { ...g, cells: new Int16Array(g.cells) }
  const ps = pieces(g)
  for (let i = 1; i < ps.length; i++) if (ps[i].length <= maxCells) for (const k of ps[i]) out.cells[k] = EMPTY
  return out
}

/** 바깥과 이어지지 않은 maxCells칸 이하 빈 구멍을 이웃 색으로 메운다. */
export function fillHoles(g: Grid, maxCells: number = KEYRING.holeCells): Grid {
  const out: Grid = { ...g, cells: new Int16Array(g.cells) }
  for (const hole of components(g, (v) => v === EMPTY)) {
    if (hole.length > maxCells) continue
    let touchesEdge = false
    for (const k of hole) {
      const r = Math.floor(k / g.cols), c = k % g.cols
      if (r === 0 || c === 0 || r === g.rows - 1 || c === g.cols - 1) { touchesEdge = true; break }
    }
    if (touchesEdge) continue
    for (const k of hole) out.cells[k] = majorityNeighbor(g, Math.floor(k / g.cols), k % g.cols, N8)
  }
  return out
}

/** 실루엣 보강: 대각선 이음 → 작은 조각 버리기 → 작은 구멍 메우기 */
export function reinforceSilhouette(g: Grid): Grid {
  return fillHoles(dropSpecks(bridgeDiagonals(g)))
}

/** 가장 큰 덩어리의 share 비율보다 작은 떨어진 조각을 지운다 */
export function dropSmallPieces(g: Grid, share: number = KEYRING.pieceShare): Grid {
  const ps = pieces(g)
  if (ps.length <= 1) return g
  const out: Grid = { ...g, cells: new Int16Array(g.cells) }
  for (let i = 1; i < ps.length; i++) if (ps[i].length < share * ps[0].length) for (const k of ps[i]) out.cells[k] = EMPTY
  return out
}

/** 채워진 칸이 둘레 네모를 거의 다 채우는지(배경이 안 지워진 사진) */
export function isRectangle(g: Grid, fill: number = KEYRING.rectFill): boolean {
  const c = cropToContent(g)
  if (!c.cells.length) return false
  let n = 0
  for (const v of c.cells) if (v !== EMPTY) n++
  return n >= fill * c.cells.length
}

// ───────────────────────── 2. 테두리·가는 곳 ─────────────────────────

/** 격자 가장자리에서 상하좌우로 이어진 빈칸 = 바깥 */
export function outsideMask(g: Grid): Uint8Array {
  const mask = new Uint8Array(g.cells.length)
  const stack: number[] = []
  const push = (r: number, c: number) => {
    const k = r * g.cols + c
    if (!mask[k] && g.cells[k] === EMPTY) { mask[k] = 1; stack.push(k) }
  }
  for (let c = 0; c < g.cols; c++) { push(0, c); push(g.rows - 1, c) }
  for (let r = 0; r < g.rows; r++) { push(r, 0); push(r, g.cols - 1) }
  while (stack.length) {
    const k = stack.pop()!
    const r = Math.floor(k / g.cols), c = k % g.cols
    for (const [dr, dc] of N4) {
      const rr = r + dr, cc = c + dc
      if (rr >= 0 && cc >= 0 && rr < g.rows && cc < g.cols) push(rr, cc)
    }
  }
  return mask
}

/**
 * 바깥쪽에 테두리 한 줄(8방향, 대각선 틈 없이)을 두른다. 격자는 사방 1칸 커진다.
 * 그림 가장자리 칸이 이미 테두리 색과 가까우면(윤곽선) 그 칸을 테두리 색으로 바꾸고 바깥에 또 두르지 않는다.
 */
export function addBorder(g: Grid, border: number, palette: readonly LabColor[], mergeDE: number = KEYRING.outlineMergeDE): Grid {
  const p = pad(g, 1)
  const out: Grid = { ...p, cells: new Int16Array(p.cells) }
  const outside = outsideMask(p)
  const isEdge = (k: number) => {
    const r = Math.floor(k / p.cols), c = k % p.cols
    return N4.some(([dr, dc]) => {
      const rr = r + dr, cc = c + dc
      return rr >= 0 && cc >= 0 && rr < p.rows && cc < p.cols && outside[rr * p.cols + cc] === 1
    })
  }
  // 가장자리 칸 중 이미 윤곽선인 칸
  const isOutline = new Uint8Array(p.cells.length)
  for (let k = 0; k < p.cells.length; k++) {
    const v = p.cells[k]
    if (v === EMPTY || !isEdge(k)) continue
    if (v === border || deltaE2000(palette[v].lab, palette[border].lab) < mergeDE) {
      isOutline[k] = 1
      out.cells[k] = border
    }
  }
  // 윤곽선이 아닌 칸 바깥에 테두리
  for (let k = 0; k < p.cells.length; k++) {
    if (!outside[k]) continue
    const r = Math.floor(k / p.cols), c = k % p.cols
    for (const [dr, dc] of N8) {
      const rr = r + dr, cc = c + dc
      if (rr < 0 || cc < 0 || rr >= p.rows || cc >= p.cols) continue
      const j = rr * p.cols + cc
      if (p.cells[j] !== EMPTY && !isOutline[j]) { out.cells[k] = border; break }
    }
  }
  // 윤곽선 칸과 새 테두리 칸이 대각선으로만 닿은 곳을 잇는다
  return bridgeDiagonals(out, border)
}

/** 2×2로 꽉 찬 묶음에 하나도 안 드는 칸 = 폭 1칸짜리(다리면 부러지기 쉬움) */
export function thinCells(g: Grid): number[] {
  const covered = new Uint8Array(g.cells.length)
  for (let r = 0; r + 1 < g.rows; r++) for (let c = 0; c + 1 < g.cols; c++) {
    const ks = [r * g.cols + c, r * g.cols + c + 1, (r + 1) * g.cols + c, (r + 1) * g.cols + c + 1]
    if (ks.every((k) => g.cells[k] !== EMPTY)) for (const k of ks) covered[k] = 1
  }
  const out: number[] = []
  for (let k = 0; k < g.cells.length; k++) if (g.cells[k] !== EMPTY && !covered[k]) out.push(k)
  return out
}

/** 폭 1칸짜리 칸 바깥(8방향 빈칸)에 테두리 색을 덧대 폭 3칸으로. 격자는 사방 1칸 커진다. */
export function thickenThin(g: Grid, border: number): Grid {
  let cur = pad(g, 1)
  for (let pass = 0; pass < 2; pass++) {
    const thin = thinCells(cur)
    if (!thin.length) break
    const outside = outsideMask(cur)
    const next: Grid = { ...cur, cells: new Int16Array(cur.cells) }
    for (const k of thin) {
      const r = Math.floor(k / cur.cols), c = k % cur.cols
      for (const [dr, dc] of N8) {
        const rr = r + dr, cc = c + dc
        if (rr < 0 || cc < 0 || rr >= cur.rows || cc >= cur.cols) continue
        const j = rr * cur.cols + cc
        if (outside[j]) next.cells[j] = border
      }
    }
    cur = next
  }
  return cur
}

/** 떨어진 덩어리를 가장 큰 덩어리에 테두리 색 다리 칸(상하좌우 길)으로 잇는다. */
export function connectPieces(g: Grid, border: number): Grid {
  const out: Grid = { ...g, cells: new Int16Array(g.cells) }
  for (let guard = 0; guard < 50; guard++) {
    const ps = pieces(out)
    if (ps.length <= 1) break
    const main = ps[0], other = ps[1]
    // 가장 가까운 두 칸(맨해튼 거리)
    let best = Infinity, a = 0, b = 0
    for (const i of other) {
      const ri = Math.floor(i / out.cols), ci = i % out.cols
      for (const j of main) {
        const d = Math.abs(ri - Math.floor(j / out.cols)) + Math.abs(ci - (j % out.cols))
        if (d < best) { best = d; a = i; b = j }
      }
    }
    let r = Math.floor(a / out.cols), c = a % out.cols
    const r1 = Math.floor(b / out.cols), c1 = b % out.cols
    while (r !== r1 || c !== c1) {
      if (r !== r1) r += Math.sign(r1 - r)
      else c += Math.sign(c1 - c)
      const k = r * out.cols + c
      if (out.cells[k] === EMPTY) out.cells[k] = border
    }
  }
  return out
}

// ───────────────────────── 3. 고리 탭 ─────────────────────────

export interface HookPlace {
  /** 탭 가운데 열 */
  col: number
  /** 탭 맨 아랫줄(몸통 꼭대기 줄) */
  base: number
  /** 받침으로 덧대야 할 칸 수 */
  support: number
}

/** 열마다 가장 위에 찬 칸의 줄(없으면 rows) */
function columnTops(g: Grid): number[] {
  const tops: number[] = []
  for (let c = 0; c < g.cols; c++) {
    let t = g.rows
    for (let r = 0; r < g.rows; r++) if (g.cells[r * g.cols + c] !== EMPTY) { t = r; break }
    tops.push(t)
  }
  return tops
}

/** col을 가운데로 하는 탭 자리. 세 열 중 가장 높은 꼭대기에 얹는다. 그 위 두 줄은 비어 있어야 한다(격자 위에 2줄 여유 필요). */
export function hookAt(g: Grid, col: number): HookPlace | null {
  if (col < 1 || col > g.cols - 2) return null
  const tops = columnTops(g)
  const base = Math.min(tops[col - 1], tops[col], tops[col + 1])
  if (base >= g.rows || base < 2) return null
  let support = 0
  for (let c = col - 1; c <= col + 1; c++) {
    // 탭 아랫줄 칸이 몸통이 아니면 그 아래로 몸통까지 받침이 필요
    if (at(g, base, c) !== EMPTY) continue
    const gap = tops[c] - base - 1
    support += gap + 1
    if (gap > KEYRING.maxSupport || tops[c] >= g.rows) return null
  }
  return { col, base, support }
}

/** 자동 자리: 높은 꼭대기, 가운데 열 가까이, 받침이 적은 곳 */
export function autoHook(g: Grid): HookPlace | null {
  const cx = (g.cols - 1) / 2
  let best: HookPlace | null = null, bestScore = Infinity
  for (let c = 1; c < g.cols - 1; c++) {
    const h = hookAt(g, c)
    if (!h) continue
    const score = h.base + 0.25 * Math.abs(c - cx) + h.support
    if (score < bestScore) { bestScore = score; best = h }
  }
  return best
}

/** 3×3 탭(가운데 빈칸)을 얹고 받침을 덧댄다. 탭 아랫줄이 몸통 꼭대기 줄. */
export function placeHook(g: Grid, h: HookPlace, color: number): Grid {
  const out: Grid = { ...g, cells: new Int16Array(g.cells) }
  const tops = columnTops(g)
  for (let r = h.base - 2; r <= h.base; r++) for (let c = h.col - 1; c <= h.col + 1; c++) {
    if (r === h.base - 1 && c === h.col) continue
    if (out.cells[r * out.cols + c] === EMPTY) out.cells[r * out.cols + c] = color
  }
  for (let c = h.col - 1; c <= h.col + 1; c++) for (let r = h.base + 1; r < tops[c]; r++) out.cells[r * out.cols + c] = color
  return out
}

// ───────────────────────── 한 번에 ─────────────────────────

export interface KeyringOptions {
  /** 테두리 색(팔레트 위치), -1이면 테두리 없음 */
  border: number
  /** 고리 탭 */
  hook: boolean
  /** 자동 자리에서 좌우로 옮긴 칸 수 */
  hookShift: number
}

export interface KeyringResult extends Grid {
  /** 고리 빈칸 자리(⭕) */
  hole: { row: number; col: number } | null
  /** 큰 덩어리 수(2 이상이면 '하나만 잘라 주세요') */
  bigPieces: number
  /** 배경이 안 지워져 네모 그대로인지 */
  rectangle: boolean
  /** 고리 붙이기 전 몸통(사용자가 고리 자리를 직접 고를 때 씀) */
  body: Grid
  /** 고리·받침 색 */
  tabColor: number
}

/** 키링 마무리 전체. 색이 정해진 격자를 받아 테두리·고리까지 붙인 격자를 돌려준다. */
export function finishKeyring(input: Grid, palette: readonly LabColor[], opts: KeyringOptions): KeyringResult {
  let g = dropSmallPieces(reinforceSilhouette(input))
  const bigPieces = pieces(g).length
  const rectangle = isRectangle(g)
  const tabColor = opts.border >= 0 ? opts.border : majorityColor(g)
  if (opts.border >= 0) g = addBorder(g, opts.border, palette)
  g = thickenThin(g, tabColor)
  g = connectPieces(g, tabColor)
  g = cropToContent(g)
  const body: Grid = { cells: g.cells, cols: g.cols, rows: g.rows }
  let hole: KeyringResult['hole'] = null
  if (opts.hook && g.cols >= 3) {
    g = pad(g, 2, 1, 0, 1)
    const auto = autoHook(g)
    let h = auto
    if (auto && opts.hookShift) {
      const want = auto.col + opts.hookShift
      h = hookAt(g, Math.max(1, Math.min(g.cols - 2, want))) ?? auto
    }
    if (h) {
      g = placeHook(g, h, tabColor)
      hole = { row: h.base - 1, col: h.col }
    }
    const cropped = cropToContent(g)
    if (hole) hole = { row: hole.row - cropped.offRow, col: hole.col - cropped.offCol }
    g = cropped
  }
  return { cells: g.cells, cols: g.cols, rows: g.rows, hole, bigPieces, rectangle, body, tabColor }
}

function majorityColor(g: Grid): number {
  const tally = new Map<number, number>()
  for (const v of g.cells) if (v !== EMPTY) tally.set(v, (tally.get(v) ?? 0) + 1)
  let best = 0, most = -1
  for (const [k, n] of tally) if (n > most) { most = n; best = k }
  return best
}

// ───────────────────────── 고리 자리 직접 고르기 ─────────────────────────

export interface ManualHole extends Grid {
  /** 구멍 자리(결과 격자 기준) */
  hole: { row: number; col: number } | null
  /** 결과 격자가 입력 격자에서 얼마나 밀렸는지: 입력 (r, c) = 결과 (r - offRow, c - offCol) */
  offRow: number
  offCol: number
  /** 구멍 둘레가 눈·입 같은 얼굴 안쪽 어두운 칸에 닿음 */
  face: boolean
  /** 몸통에서 너무 멀어 붙일 수 없음(격자는 그대로) */
  tooFar: boolean
}

/** 바깥과 닿지 않는 어두운 덩어리(눈·입·눈썹)에 든 칸 */
function featureCells(g: Grid, isDark: (v: number) => boolean): Uint8Array {
  const outside = outsideMask(g)
  const feat = new Uint8Array(g.cells.length)
  for (const comp of components(g, (v) => v !== EMPTY && isDark(v))) {
    let edge = false
    for (const k of comp) {
      const r = Math.floor(k / g.cols), c = k % g.cols
      for (const [dr, dc] of N8) {
        const rr = r + dr, cc = c + dc
        if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols || outside[rr * g.cols + cc]) { edge = true; break }
      }
      if (edge) break
    }
    if (!edge) for (const k of comp) feat[k] = 1
  }
  return feat
}

/**
 * 사용자가 고른 칸(row, col: 입력 격자 기준, 격자 밖이어도 됨)에 고리 구멍을 낸다.
 * - 그림 안쪽(또는 안쪽 빈칸): 그 칸을 빈칸으로, 둘레 8칸 중 빈칸은 color로 채워 구멍을 감싼다.
 * - 그림 바깥: 그 칸을 가운데로 3×3 탭을 붙이고, 몸통 쪽으로 받침(최대 maxSupport칸)을 3칸 폭으로 덧대 잇는다.
 */
export function placeHoleAt(input: Grid, row: number, col: number, color: number, isDark: (v: number) => boolean): ManualHole {
  const P = 3 + KEYRING.maxSupport
  const g0 = pad(input, P)
  const g: Grid = { ...g0, cells: new Int16Array(g0.cells) }
  const r = row + P, c = col + P
  const fail = (): ManualHole => ({ ...input, cells: new Int16Array(input.cells), hole: null, offRow: 0, offCol: 0, face: false, tooFar: true })
  if (r < 1 || c < 1 || r >= g.rows - 1 || c >= g.cols - 1) return fail()
  const outside = outsideMask(g0)
  const feat = featureCells(g0, isDark)
  const idx = (rr: number, cc: number) => rr * g.cols + cc
  let face = false
  const ring = N8.map(([dr, dc]) => [r + dr, c + dc] as [number, number])
  if (!outside[idx(r, c)]) {
    // 안쪽: 구멍 + 둘레
    if (feat[idx(r, c)]) face = true
    g.cells[idx(r, c)] = EMPTY
    for (const [rr, cc] of ring) {
      if (feat[idx(rr, cc)]) face = true
      if (g.cells[idx(rr, cc)] === EMPTY) g.cells[idx(rr, cc)] = color
    }
  } else {
    // 바깥: 가장 가까운 몸통 칸 쪽으로 잇는다
    let best = Infinity, br = 0, bc = 0
    for (let k = 0; k < g0.cells.length; k++) {
      if (g0.cells[k] === EMPTY) continue
      const kr = Math.floor(k / g.cols), kc = k % g.cols
      const d = Math.max(Math.abs(kr - r), Math.abs(kc - c))
      if (d < best) { best = d; br = kr; bc = kc }
    }
    // 탭 둘레(거리 1) 바로 바깥부터 몸통까지 빈칸 수 = best - 2
    if (!Number.isFinite(best) || best - 2 > KEYRING.maxSupport) return fail()
    for (const [rr, cc] of ring) {
      if (feat[idx(rr, cc)]) face = true
      if (g.cells[idx(rr, cc)] === EMPTY) g.cells[idx(rr, cc)] = color
    }
    g.cells[idx(r, c)] = EMPTY
    // 받침: 몸통 쪽 큰 방향으로 탭 폭(3칸) 띠를 몸통에 닿을 때까지
    const vertical = Math.abs(br - r) >= Math.abs(bc - c)
    const dir = vertical ? Math.sign(br - r) : Math.sign(bc - c)
    for (let o = -1; o <= 1; o++) {
      for (let step = 2; step <= 2 + KEYRING.maxSupport; step++) {
        const rr = vertical ? r + dir * step : r + o
        const cc = vertical ? c + o : c + dir * step
        if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols) break
        if (g0.cells[idx(rr, cc)] !== EMPTY) break
        g.cells[idx(rr, cc)] = color
      }
    }
  }
  // 새로 채운 칸과 그림이 대각선으로만 닿는 곳을 잇는다(구멍 자리는 건드리지 않게 잠시 채워 둠)
  g.cells[idx(r, c)] = color
  const b = bridgeDiagonals(g, color)
  b.cells[idx(r, c)] = EMPTY
  const cr = cropToContent(b)
  return {
    cells: cr.cells, cols: cr.cols, rows: cr.rows,
    hole: { row: r - cr.offRow, col: c - cr.offCol },
    offRow: cr.offRow - P, offCol: cr.offCol - P,
    face, tooFar: false,
  }
}

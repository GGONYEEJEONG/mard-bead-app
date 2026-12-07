import { describe, expect, it } from 'vitest'
import { toLabPalette } from './color'
import { EMPTY } from './pattern'
import {
  addBorder,
  dropSmallPieces,
  isRectangle,
  autoHook,
  bridgeDiagonals,
  dropSpecks,
  fillHoles,
  finishKeyring,
  pad,
  pieces,
  placeHook,
  placeHoleAt,
  reinforceSilhouette,
  thickenThin,
  thinCells,
  type Grid,
} from './keyring'

/** 그림 문자열 → 격자. '.'=빈칸, 숫자=팔레트 위치 */
function grid(...lines: string[]): Grid {
  const rows = lines.length, cols = lines[0].length
  const cells = new Int16Array(rows * cols)
  lines.forEach((l, r) => [...l].forEach((ch, c) => { cells[r * cols + c] = ch === '.' ? EMPTY : Number(ch) }))
  return { cells, cols, rows }
}
function show(g: Grid): string[] {
  const out: string[] = []
  for (let r = 0; r < g.rows; r++) {
    let s = ''
    for (let c = 0; c < g.cols; c++) { const v = g.cells[r * g.cols + c]; s += v === EMPTY ? '.' : String(v) }
    out.push(s)
  }
  return out
}
/** 0=검정(테두리), 1=흰색, 2=분홍, 3=아주 짙은 갈색(윤곽선) */
const PAL = toLabPalette([
  { code: 'H7', rgb: [0, 0, 0] },
  { code: 'H1', rgb: [255, 255, 255] },
  { code: 'F1', rgb: [250, 170, 190] },
  { code: 'X', rgb: [20, 14, 12] },
])

/** 상하좌우로만 이웃을 봤을 때 대각선으로만 닿은 2×2가 없는지 */
function noDiagonalOnly(g: Grid): boolean {
  for (let r = 0; r + 1 < g.rows; r++) for (let c = 0; c + 1 < g.cols; c++) {
    const a = g.cells[r * g.cols + c] !== EMPTY, b = g.cells[r * g.cols + c + 1] !== EMPTY
    const d = g.cells[(r + 1) * g.cols + c] !== EMPTY, e = g.cells[(r + 1) * g.cols + c + 1] !== EMPTY
    if ((a && e && !b && !d) || (b && d && !a && !e)) return false
  }
  return true
}

describe('실루엣 보강', () => {
  it('대각선으로만 닿은 두 칸 사이를 채운다', () => {
    const g = bridgeDiagonals(grid(
      '11..',
      '11..',
      '..22',
      '..22',
    ))
    expect(noDiagonalOnly(g)).toBe(true)
    expect(pieces(g)).toHaveLength(1)
  })

  it('3칸 이하 떨어진 조각은 버리고 큰 덩어리는 남긴다', () => {
    const g = dropSpecks(grid(
      '1111..2',
      '1111..2',
      '1111...',
      '.......',
      '22..222',
      '....222',
    ))
    expect(show(g)).toEqual([
      '1111...',
      '1111...',
      '1111...',
      '.......',
      '....222',
      '....222',
    ])
  })

  it('안쪽 1~2칸 구멍은 메우고, 바깥과 이어진 틈이나 큰 구멍은 둔다', () => {
    const g = fillHoles(grid(
      '22222222',
      '2.22...2',
      '2.22...2',
      '22222222',
      '2222.222',
    ))
    expect(show(g)).toEqual([
      '22222222',
      '2222...2',
      '2222...2',
      '22222222',
      '2222.222',
    ])
  })

  it('reinforceSilhouette는 세 가지를 차례로 한다', () => {
    const g = reinforceSilhouette(grid(
      '1.....',
      '.2222.',
      '.2.22.',
      '.2222.',
      '......',
    ))
    // 대각선 조각(1)은 이어져 남고, 구멍은 메워진다
    expect(pieces(g)).toHaveLength(1)
    expect(g.cells[2 * 6 + 2]).toBe(2)
  })
})

describe('조각·네모 검사', () => {
  it('가장 큰 덩어리의 15%보다 작은 떨어진 조각만 지운다', () => {
    const g = dropSmallPieces(grid(
      '2222222222..11',
      '2222222222..11',
      '2222222222....',
    ))
    expect(pieces(g)).toHaveLength(1)
    expect(isRectangle(g)).toBe(true)
    expect(isRectangle(grid('.2.', '222', '.2.'))).toBe(false)
  })
})

describe('테두리', () => {
  it('바깥에 대각선 틈 없는 한 줄을 두른다', () => {
    const g = addBorder(grid(
      '.2.',
      '222',
      '.2.',
    ), 0, PAL)
    expect(show(g)).toEqual([
      '.000.',
      '00200',
      '02220',
      '00200',
      '.000.',
    ])
    expect(noDiagonalOnly(g)).toBe(true)
  })

  it('가장자리가 이미 윤곽선이면 두 겹으로 두르지 않는다', () => {
    const g = addBorder(grid(
      '3333',
      '3223',
      '3223',
      '3333',
    ), 0, PAL)
    expect(show(g)).toEqual([
      '......',
      '.0000.',
      '.0220.',
      '.0220.',
      '.0000.',
      '......',
    ])
  })

  it('윤곽선과 새 테두리가 만나는 곳도 대각선 틈이 없다', () => {
    const g = addBorder(grid(
      '3332',
      '3222',
      '2222',
    ), 0, PAL)
    expect(noDiagonalOnly(g)).toBe(true)
    expect(pieces(g)).toHaveLength(1)
  })
})

describe('가는 곳 덧대기', () => {
  it('1칸 귀(윤곽선만 남은 가는 선)를 폭 3칸으로 덧댄다', () => {
    const body = addBorder(grid(
      '.3..',
      '.3..',
      '3333',
      '3223',
      '3333',
    ), 0, PAL)
    expect(thinCells(body).length).toBeGreaterThan(0)
    const g = thickenThin(body, 0)
    expect(thinCells(g)).toHaveLength(0)
  })

  it('2칸 목은 그대로 둔다(테두리가 이미 폭을 넉넉히 만든다)', () => {
    const src = grid(
      '2222',
      '2222',
      '.22.',
      '2222',
      '2222',
    )
    const body = addBorder(src, 0, PAL)
    expect(thinCells(body)).toHaveLength(0)
    const g = thickenThin(body, 0)
    expect(show(g)).toEqual(show(pad(body, 1)))
  })
})

describe('고리 탭', () => {
  it('둥근 머리: 가운데 꼭대기에 3×3 탭, 가운데는 빈칸', () => {
    const g = pad(grid(
      '..000..',
      '.02220.',
      '0222220',
      '0222220',
      '.02220.',
      '..000..',
    ), 2, 0, 0, 0)
    const h = autoHook(g)!
    expect(h.col).toBe(3)
    expect(h.base).toBe(2)
    const out = placeHook(g, h, 0)
    expect(show(out).slice(0, 4)).toEqual([
      '..000..',
      '..0.0..',
      '..000..',
      '.02220.',
    ])
  })

  it('귀 두 개: 빈 골짜기 대신 귀 위에 얹는다', () => {
    const g = pad(grid(
      '000...000',
      '020...020',
      '000000000',
      '022222220',
      '000000000',
    ), 2, 0, 0, 0)
    const h = autoHook(g)!
    expect(h.base).toBe(2)
    expect([1, 7]).toContain(h.col)
  })

  it('뾰족한 꼭대기(1칸)면 받침을 덧대 3칸이 맞닿게 한다', () => {
    const g = pad(grid(
      '...0...',
      '..000..',
      '.00200.',
      '0022200',
      '0000000',
    ), 2, 0, 0, 0)
    const h = autoHook(g)!
    const out = placeHook(g, h, 0)
    // 탭 아랫줄 바로 아래 세 칸이 모두 차 있다
    const below = [h.col - 1, h.col, h.col + 1].map((c) => out.cells[(h.base + 1) * out.cols + c])
    expect(below.every((v) => v !== EMPTY)).toBe(true)
    expect(out.cells[(h.base - 1) * out.cols + h.col]).toBe(EMPTY)
  })
})

describe('키링 마무리 전체', () => {
  it('테두리·고리까지 붙이고 고리 빈칸 자리를 알려 준다', () => {
    const r = finishKeyring(grid(
      '.222.',
      '22222',
      '21212',
      '22222',
      '.222.',
    ), PAL, { border: 0, hook: true, hookShift: 0 })
    expect(r.hole).not.toBeNull()
    expect(r.cells[r.hole!.row * r.cols + r.hole!.col]).toBe(EMPTY)
    expect(r.hole!.row).toBe(1)
    expect(r.cols).toBe(7)
    expect(r.rows).toBe(9)
    expect(noDiagonalOnly(r)).toBe(true)
    expect(pieces(r)).toHaveLength(1)
    expect(thinCells(r).filter((k) => Math.floor(k / r.cols) > 2)).toHaveLength(0)
    expect(r.bigPieces).toBe(1)
  })

  it('큰 덩어리가 둘이면 알려 주고, 다리로 이어 한 조각으로 만든다', () => {
    const r = finishKeyring(grid(
      '222.......222',
      '222.......222',
      '222.......222',
    ), PAL, { border: 0, hook: false, hookShift: 0 })
    expect(r.bigPieces).toBe(2)
    expect(pieces(r)).toHaveLength(1)
  })

  it('작은 떨어진 장식은 버리고, 네모 그림은 알려 준다', () => {
    const r = finishKeyring(grid(
      '22222222..1.',
      '22222222..1.',
      '22222222....',
      '22222222....',
    ), PAL, { border: 0, hook: false, hookShift: 0 })
    expect(r.bigPieces).toBe(1)
    expect(r.cols).toBe(10)
    expect(r.rectangle).toBe(true)
  })

  it('고리를 옮기면 그 열로 간다', () => {
    const src = grid(
      '2222222',
      '2222222',
      '2222222',
    )
    const a = finishKeyring(src, PAL, { border: 0, hook: true, hookShift: 0 })
    const b = finishKeyring(src, PAL, { border: 0, hook: true, hookShift: 2 })
    expect(b.hole!.col - a.hole!.col).toBe(2)
  })
})

describe('고리 자리 직접 고르기', () => {
  const body = () => grid(
    '0000000',
    '0222220',
    '0222220',
    '0223220',
    '0222220',
    '0222220',
    '0000000',
  )
  const dark = (v: number) => v === 0 || v === 3
  const ringFull = (g: Grid, r: number, c: number) => {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue
      if (g.cells[(r + dr) * g.cols + c + dc] === EMPTY) return false
    }
    return true
  }
  it('그림 안쪽 칸: 그 칸만 빈칸, 둘레 8칸은 그대로 차 있다', () => {
    const r = placeHoleAt(body(), 1, 1, 0, dark)
    expect(r.tooFar).toBe(false)
    expect(r.cells[r.hole!.row * r.cols + r.hole!.col]).toBe(EMPTY)
    expect(ringFull(r, r.hole!.row, r.hole!.col)).toBe(true)
    expect([r.cols, r.rows]).toEqual([7, 7])
    expect(r.face).toBe(false)
  })
  it('테두리 위 칸: 바깥에 한 줄을 덧대 구멍 둘레를 채운다', () => {
    const r = placeHoleAt(body(), 0, 3, 0, dark)
    expect(r.rows).toBe(8)
    expect(r.offRow).toBe(-1)
    expect(r.cells[r.hole!.row * r.cols + r.hole!.col]).toBe(EMPTY)
    expect(ringFull(r, r.hole!.row, r.hole!.col)).toBe(true)
    expect(pieces(r)).toHaveLength(1)
  })
  it('그림 바깥 칸: 3×3 탭을 붙이고 받침으로 몸통에 3칸 폭으로 잇는다', () => {
    const r = placeHoleAt(body(), -3, 3, 0, dark)
    expect(r.tooFar).toBe(false)
    expect(r.cells[r.hole!.row * r.cols + r.hole!.col]).toBe(EMPTY)
    expect(ringFull(r, r.hole!.row, r.hole!.col)).toBe(true)
    expect(pieces(r)).toHaveLength(1)
    // 탭 아랫줄과 몸통 사이 3칸이 모두 차 있다
    const top = -r.offRow // 입력 0번 줄의 결과 위치
    for (let c = 2; c <= 4; c++) expect(r.cells[(top - 1) * r.cols + c - r.offCol]).not.toBe(EMPTY)
  })
  it('몸통에서 너무 멀면 붙이지 않는다', () => {
    const r = placeHoleAt(body(), -12, 3, 0, dark)
    expect(r.tooFar).toBe(true)
    expect(r.hole).toBeNull()
  })
  it('구멍 둘레가 눈(바깥과 안 닿는 어두운 칸)에 닿으면 알려 준다', () => {
    expect(placeHoleAt(body(), 2, 3, 0, dark).face).toBe(true)
    expect(placeHoleAt(body(), 1, 1, 0, dark).face).toBe(false)
  })
})


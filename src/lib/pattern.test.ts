import { describe, expect, it } from 'vitest'
import { rgbToLab, toLabPalette, type Rgb } from './color'
import { palette } from './palette'
import {
  EMPTY,
  boardsNeeded,
  buildPattern,
  cleanLoneCells,
  countColors,
  downsample,
  downsampleDominant,
  mergeSimilarColors,
  smoothMajority,
  findLoneCells,
  gridSize,
  keepContrast,
  PIXEL_DEFAULTS,
  normalizeDots,
  downsampleLines,
  pickDarkL,
  stripBorderLines,
  removeSpecks,
  matchCells,
  reduceColors,
  removeBackground,
  removeLightRim,
  trimEmptyCells,
  centerOnBoard,
  trimTransparent,
  unpackRgb,
  type RgbaImage,
} from './pattern'

/** 픽셀 배열(문자 하나 = 픽셀 하나)로 가짜 이미지 만들기. '.'는 투명. */
function fake(rows: string[], colors: Record<string, Rgb>): RgbaImage {
  const h = rows.length
  const w = rows[0].length
  const data = new Uint8ClampedArray(w * h * 4)
  rows.forEach((line, y) =>
    [...line].forEach((ch, x) => {
      const p = (y * w + x) * 4
      if (ch === '.') return
      const [r, g, b] = colors[ch]
      data.set([r, g, b, 255], p)
    }),
  )
  return { width: w, height: h, data }
}
const alphaAt = (img: RgbaImage, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]

const K: Rgb = [0, 0, 0]
const W: Rgb = [255, 255, 255]
const R: Rgb = [220, 30, 30]
const B: Rgb = [30, 60, 200]
const PAL = toLabPalette([
  { code: 'K', rgb: K },
  { code: 'W', rgb: W },
  { code: 'R', rgb: R },
  { code: 'B', rgb: B },
  { code: 'G', rgb: [128, 128, 128] },
  { code: 'L', rgb: [228, 228, 228] },
])

describe('gridSize · boardsNeeded', () => {
  it('긴 변 기준, 짧은 변은 비율대로', () => {
    expect(gridSize(1600, 1600, 40)).toEqual([40, 40])
    expect(gridSize(1600, 900, 100)).toEqual([100, 56])
    expect(gridSize(900, 1600, 70)).toEqual([39, 70])
    expect(gridSize(2000, 10, 40)).toEqual([40, 1])
  })
  it('52칸 판 수', () => {
    expect(boardsNeeded(100, 100, 52)).toEqual({ across: 2, down: 2, total: 4 })
    expect(boardsNeeded(40, 40, 52).total).toBe(1)
    expect(boardsNeeded(104, 52, 52).total).toBe(2)
    expect(boardsNeeded(105, 52, 52).total).toBe(3)
  })
})

describe('removeBackground', () => {
  const img = fake(
    [
      'KKKKKKK',
      'KWWWWWK',
      'KWKKKWK',
      'KWKRKWK',
      'KWKKKWK',
      'KWWWWWK',
      'KKKKKKK',
    ],
    { K, W, R },
  )
  it('가장자리와 이어진 배경만 지우고, 흰 외곽선 안쪽 검정은 남긴다', () => {
    const { image, removed } = removeBackground(img, 10)
    expect(removed).toBe(24) // 바깥 테두리 7×7 - 5×5
    expect(alphaAt(image, 0, 0)).toBe(0)
    expect(alphaAt(image, 1, 1)).toBe(255) // 흰 외곽선
    expect(alphaAt(image, 2, 2)).toBe(255) // 안쪽 검정
    expect(alphaAt(image, 3, 3)).toBe(255)
    expect(alphaAt(img, 0, 0)).toBe(255) // 원본은 그대로
  })
  it('허용 범위가 크면 흰색까지 넘어간다', () => {
    expect(removeBackground(img, 200).removed).toBe(49)
  })
  it('이미 투명한 PNG는 그대로 두고 통로로 쓴다', () => {
    const t = fake(['...', '.R.', '...'], { R })
    const { image, removed } = removeBackground(t, 10)
    expect(removed).toBe(0)
    expect(alphaAt(image, 1, 1)).toBe(255)
  })
  const solid = (w: number, h: number, f: (x: number, y: number) => number[]): RgbaImage => {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4)
    return { width: w, height: h, data }
  }
  it('체크무늬(투명 배경 무늬)는 두 색 모두 배경으로 지운다', () => {
    const t = solid(20, 20, (x, y) => (x >= 8 && x < 12 && y >= 8 && y < 12 ? [200, 30, 30] : ((x >> 2) + (y >> 2)) % 2 ? [255, 255, 255] : [204, 204, 204]))
    const { image, removed } = removeBackground(t, 10)
    expect(removed).toBe(400 - 16)
    expect(alphaAt(image, 10, 10)).toBe(255)
  })
  it('하늘·풀밭처럼 서로 다른 색 배경(장면 그림)은 지우지 않는다', () => {
    const t = solid(20, 20, (_x, y) => (y < 10 ? [150, 200, 250] : [120, 200, 100]))
    expect(removeBackground(t, 10).removed).toBe(0)
  })
  it('윤곽선이 1픽셀 끊겨도 안쪽 흰 몸통까지 새어 들어가지 않는다', () => {
    // 흰 바탕, 10~29 사각형 검은 선(두께 2), 위쪽 선에 1픽셀 틈
    const t = solid(40, 40, (x, y) => {
      const ring = x >= 10 && x < 30 && y >= 10 && y < 30 && !(x >= 12 && x < 28 && y >= 12 && y < 28)
      return ring && x !== 20 ? [20, 20, 20] : [255, 255, 255]
    })
    const { image } = removeBackground(t, 10)
    expect(alphaAt(image, 2, 2)).toBe(0)
    expect(alphaAt(image, 20, 20)).toBe(255) // 몸통 가운데
  })
})

describe('removeSpecks', () => {
  it('정해진 넓이보다 작은 떨어진 조각만 지운다', () => {
    const t = fake(['R....', '.....', '..RRR', '..RRR', '..RRR'], { R })
    const out = removeSpecks(t, 4)
    expect(alphaAt(out, 0, 0)).toBe(0)
    expect(alphaAt(out, 3, 3)).toBe(255)
  })
})

describe('downsample', () => {
  it('영역 평균', () => {
    const img = fake(['KKWW', 'KKWW', 'WWWW', 'WWKK'], { K, W })
    const cells = downsample(img, 2, 2)
    expect(unpackRgb(cells[0])).toEqual([0, 0, 0])
    expect(unpackRgb(cells[1])).toEqual([255, 255, 255])
    expect(unpackRgb(cells[3])).toEqual([128, 128, 128]) // 흰2+검2 평균(반올림)
  })
  it('불투명이 절반 미만이면 빈칸, 절반이면 채움(투명 픽셀은 평균에서 뺌)', () => {
    const img = fake(['R...', '....', 'RR..', '....'], { R })
    const cells = downsample(img, 2, 2)
    expect(cells[0]).toBe(EMPTY) // 1/4
    expect(unpackRgb(cells[2])).toEqual(R) // 2/4
    expect(cells[1]).toBe(EMPTY)
  })
  it('나눠 떨어지지 않는 크기도 모든 픽셀을 쓴다', () => {
    const img = fake(['RRRRR', 'RRRRR', 'RRRRR'], { R })
    const cells = downsample(img, 2, 2)
    expect([...cells].every((v) => v !== EMPTY)).toBe(true)
  })
})

describe('downsampleDominant', () => {
  it('검정 3 + 흰색 1 칸은 회색이 아니라 검정', () => {
    const img = fake(['KK', 'KW'], { K, W })
    expect(unpackRgb(downsampleDominant(img, 1, 1)[0])).toEqual([0, 0, 0])
  })
  it('비슷한 색끼리 묶어 그 평균을 쓴다', () => {
    const img = fake(['ab', 'aW'], { a: [200, 10, 10], b: [202, 12, 12], W })
    expect(unpackRgb(downsampleDominant(img, 1, 1)[0])).toEqual([201, 11, 11])
  })
  it('불투명이 절반 미만이면 빈칸', () => {
    expect(downsampleDominant(fake(['K.', '..'], { K }), 1, 1)[0]).toBe(EMPTY)
  })
  it('윤곽선 우선: 검정이 3할 이상이면 흰색이 더 많아도 검정', () => {
    const img = fake(['KKKW', 'WWWW', 'WWWW', 'WWWW'], { K, W }) // 검정 3/16 < 0.3 → 흰색
    expect(unpackRgb(downsampleDominant(img, 1, 1, 0.3, 30, 1)[0])).toEqual(W)
    const img2 = fake(['KKKK', 'KWWW', 'WWWW', 'WWWW'], { K, W })
    expect(unpackRgb(downsampleDominant(img2, 1, 1, 0.3, 30, 1)[0])).toEqual(K) // 칸 전체로 보면 검정 5/16
    expect(unpackRgb(downsampleDominant(img2, 1, 1, 2, 30, 1)[0])).toEqual(W) // 윤곽선 우선을 끄면 최다 색
  })
  it('칸 가운데만 보고 고른다: 가장자리를 스치는 선은 칸을 차지하지 않는다', () => {
    // 맨 윗줄만 검정인 4×4 칸: 가운데 2×2는 흰색 → 흰색
    expect(unpackRgb(downsampleDominant(fake(['KKKK', 'WWWW', 'WWWW', 'WWWW'], { K, W }), 1, 1)[0])).toEqual(W)
    // 가운데를 지나는 선 → 검정
    expect(unpackRgb(downsampleDominant(fake(['WWWW', 'KKKK', 'WWWW', 'WWWW'], { K, W }), 1, 1)[0])).toEqual(K)
  })
})

describe('픽셀 정리', () => {
  const pal = toLabPalette([
    { code: 'P1', rgb: [240, 180, 190] },
    { code: 'P2', rgb: [236, 176, 188] }, // P1과 아주 비슷
    { code: 'W', rgb: W },
    { code: 'L', rgb: [228, 228, 228] }, // 흰색과 밝기 차가 커서 합치지 않음
    { code: 'K', rgb: K },
  ])
  it('비슷한 색은 많이 쓰인 쪽으로 합치고, 흰색·연회색은 남긴다', () => {
    const out = mergeSimilarColors(Int16Array.from([0, 0, 0, 1, 2, 2, 3, EMPTY]), pal, 6, 4)
    expect([...out]).toEqual([0, 0, 0, 0, 2, 2, 3, EMPTY])
  })
  it('다수결: 주변 3칸 이상이 비슷한 색이면 바꾸고, 대비가 큰 칸(눈)은 그대로', () => {
    const idx = Int16Array.from([
      0, 0, 0,
      0, 1, 0,
      0, 4, 0,
    ])
    const out = smoothMajority(idx, 3, 3, pal, 20)
    expect(out[4]).toBe(0)
    const eye = Int16Array.from([0, 0, 0, 0, 4, 0, 0, 0, 0])
    expect(smoothMajority(eye, 3, 3, pal, 20)[4]).toBe(4)
  })
})

describe('matchCells · reduceColors', () => {
  it('가장 가까운 색으로, 빈칸은 빈칸으로', () => {
    const idx = matchCells(Int32Array.from([0x050505, EMPTY, 0xd01818]), PAL)
    expect([...idx]).toEqual([0, EMPTY, 2])
  })
  it('최대 색 수를 넘으면 적게 쓰인 색부터 가까운 색으로 합친다', () => {
    // K 4, W 3, G 1, R 2 → 3색이면 G(1개)가 사라짐
    const idx = Int16Array.from([0, 0, 0, 0, 1, 1, 1, 4, 2, 2])
    const out = reduceColors(idx, PAL, 3)
    const counts = countColors(out, PAL.length)
    expect(counts[4]).toBe(0)
    expect([...counts].filter((n) => n > 0)).toHaveLength(3)
    expect(counts[0] + counts[1] + counts[2]).toBe(10)
  })
  it('minCount 미만 색은 제한 없이도 합친다', () => {
    const idx = Int16Array.from([0, 0, 0, 1, 1, 1, 3])
    const counts = countColors(reduceColors(idx, PAL, Infinity, 2), PAL.length)
    expect(counts[3]).toBe(0)
    expect(counts[0] + counts[1]).toBe(7)
  })
})

describe('외톨이 정리', () => {
  const E = EMPTY
  it('주변과 비슷한 외톨이는 바꾸고, 대비가 큰 칸(눈)은 남긴다', () => {
    // 가운데 L(연회색)은 W 사이 외톨이 → W로. 오른쪽 아래 K는 W 사이 외톨이지만 대비가 커서 남김.
    const idx = Int16Array.from([
      1, 1, 1, 1, 1,
      1, 5, 1, 1, 1,
      1, 1, 1, 1, 1,
      1, 1, 1, 0, 1,
      1, 1, 1, 1, 1,
    ])
    const res = cleanLoneCells(idx, 5, 5, PAL, 25)
    expect(res.cells[6]).toBe(1)
    expect(res.cells[18]).toBe(0)
    expect(res.changed).toBe(1)
    expect(res.kept).toEqual([{ row: 3, col: 3, color: 0 }])
  })
  it('대각선으로 이어진 윤곽선은 외톨이가 아니다', () => {
    const idx = Int16Array.from([
      0, 1, 1,
      1, 0, 1,
      1, 1, 0,
    ])
    expect(findLoneCells(idx, 3, 3)).toEqual([])
  })
  it('빈칸에 둘러싸인 칸은 바꿀 색이 없어 남긴다', () => {
    const idx = Int16Array.from([E, E, E, E, 2, E, E, E, E])
    const res = cleanLoneCells(idx, 3, 3, PAL, 25)
    expect(res.changed).toBe(0)
    expect(res.kept).toHaveLength(1)
  })
})

describe('buildPattern', () => {
  it('보유 팔레트와 전체 팔레트로 각각 만들고 개수를 센다', () => {
    const img = fake(
      ['KKKKKK', 'KRRBBK', 'KRRBBK', 'KKKKKK'],
      { K, R, B },
    )
    const cells = downsample(removeBackground(img, 10).image, 6, 4)
    const full = buildPattern(cells, 6, 4, PAL, { maxColors: 0, cleanLone: true })
    expect(full.total).toBe(8) // 배경 검정은 지워지고 빨강 4 + 파랑 4
    expect(full.counts[2]).toBe(4)
    expect(full.counts[3]).toBe(4)
    const ownedPal = PAL.filter((c) => c.code === 'R' || c.code === 'W')
    const owned = buildPattern(cells, 6, 4, ownedPal, { maxColors: 0, cleanLone: true })
    expect(owned.total).toBe(8)
    expect(owned.counts[0] + owned.counts[1]).toBe(8) // 파랑이 없어도 보유 색(R·W) 안에서만 고른다
  })
})

describe('흰 테두리 · 여백', () => {
  it('투명과 맞닿은 흰 테두리를 깊이만큼만 지운다', () => {
    const img = fake(['.WWWWW', '.WKKKK', '.WKWWW'], { W, K })
    const out = removeLightRim(img, 1)
    expect(alphaAt(out, 1, 0)).toBe(0) // 투명 옆 흰색
    expect(alphaAt(out, 2, 0)).toBe(255) // 투명에서 2칸 떨어진 흰색은 깊이 1이라 남김
    expect(alphaAt(out, 2, 1)).toBe(255) // 검정 윤곽선은 남김
    expect(alphaAt(out, 3, 2)).toBe(255) // 윤곽선 안쪽 흰 면은 남김
  })
  it('투명 여백을 잘라 낸다', () => {
    const t = trimTransparent(fake(['....', '.RR.', '.R..', '....'], { R }))
    expect([t.width, t.height]).toEqual([2, 2])
    expect(alphaAt(t, 1, 1)).toBe(0)
    const full = fake(['RR', 'RR'], { R })
    expect(trimTransparent(full)).toBe(full)
  })
})

describe('판 맞춤', () => {
  const E = EMPTY
  it('바깥 빈 줄·열을 잘라 낸다', () => {
    const t = trimEmptyCells(Int32Array.from([E, E, E, E, 5, E, E, 6, 7]), 3, 3)
    expect([t.cols, t.rows, ...t.cells]).toEqual([2, 2, 5, E, 6, 7])
  })
  it('판 가운데에 놓는다', () => {
    const out = centerOnBoard(Int32Array.from([1, 2]), 2, 1, 4, 3)
    expect([...out]).toEqual([E, E, E, E, E, 1, 2, E, E, E, E, E])
  })
})

describe('keepContrast', () => {
  const full = toLabPalette(palette.colors)
  const code = (i: number) => palette.colors[i].code
  it('검정 윤곽선과 짙은 회색 머리가 거의 같은 비즈로 가지 않게 한다', () => {
    const black = 0x000000, hair = 0x3b3b3b, skin = 0xfff4f2
    const cells = new Int32Array([...Array(40).fill(black), ...Array(40).fill(hair), ...Array(40).fill(skin)])
    const before = matchCells(cells, full)
    const after = keepContrast(cells, before, full)
    expect(code(before[0])).toBe('H7')
    expect(code(before[40])).toBe('H6') // 가장 가까운 색
    expect(code(after[40])).toBe('H5') // 거의 같은 거리의 더 밝은 회색으로
    expect(code(after[0])).toBe('H7')
    expect(after[80]).toBe(before[80]) // 피부는 그대로
  })
  it('검정 선과 거의 검정인 옷처럼 원래 다른 큰 색은 같은 비즈로 합치지 않는다', () => {
    const cells = new Int32Array([...Array(50).fill(0x000000), ...Array(40).fill(0x141414), ...Array(40).fill(0xfff4f2)])
    const before = matchCells(cells, full)
    expect(before[50]).toBe(before[0]) // 가장 가까운 색만 쓰면 둘 다 H7
    const after = keepContrast(cells, before, full)
    expect(code(after[0])).toBe('H7') // 많은 쪽은 그대로
    expect(code(after[50])).toBe('H6') // 적은 쪽은 구별되는 짙은 회색으로
    expect(after[90]).toBe(before[90])
  })
  it('바꿀 필요가 없으면 그대로 돌려준다', () => {
    const cells = new Int32Array([...Array(10).fill(0x000000), ...Array(10).fill(0xffffff)])
    const idx = matchCells(cells, full)
    expect(keepContrast(cells, idx, full)).toBe(idx)
  })
})

describe('normalizeDots', () => {
  /** 흰 바탕에 검은 원 두 개: 격자에 걸친 위치가 다르다 */
  function twoEyes() {
    const w = 100, h = 40, data = new Uint8ClampedArray(w * h * 4).fill(255)
    const circle = (cx: number, cy: number, r: number) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) data.set([0, 0, 0, 255], (y * w + x) * 4)
    }
    circle(25, 20, 10) // 칸 경계(20, 30)에 걸침
    circle(75, 15, 10) // 칸 가운데(70~80)
    circle(50, 32, 2) // 아주 작은 점
    return { width: w, height: h, data }
  }
  it('같은 크기의 점은 위치와 상관없이 같은 크기의 칸 덩어리가 되고, 아주 작은 점은 지운다', () => {
    const img = twoEyes()
    const cols = 10, rows = 4
    const out = normalizeDots(img, downsampleDominant(img, cols, rows), cols, rows)
    const black = (c0: number, c1: number) => { let n = 0; for (let r = 0; r < rows; r++) for (let c = c0; c < c1; c++) if (out[r * cols + c] === 0) n++; return n }
    expect(black(0, 5)).toBe(4) // 왼쪽 눈 2×2
    expect(black(5, 10)).toBe(4) // 오른쪽 눈 2×2
    expect(out[3 * cols + 5]).not.toBe(0) // 작은 점은 지워짐
  })
  it('분홍 볼 위의 짧은 빗금은 지워 볼을 분홍으로 남기고, 흰 바탕 위 짧은 선(입)은 남긴다', () => {
    const w = 80, h = 40, data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cheek = (x - 20) ** 2 / 225 + (y - 20) ** 2 / 100 <= 1
      data.set(cheek ? [248, 180, 195, 255] : [255, 255, 255, 255], (y * w + x) * 4)
    }
    // 볼 위 빗금 하나, 흰 바탕 위 같은 크기 선 하나(대각선 두께 2)
    for (let t = 0; t < 12; t++) for (const [ox, oy] of [[14, 14], [54, 14]]) for (let k = 0; k < 2; k++) data.set([20, 20, 20, 255], ((oy + t) * w + ox + Math.floor(t / 2) + k) * 4)
    const img = { width: w, height: h, data }
    const cols = 8, rows = 4
    const out = normalizeDots(img, downsampleLines(img, cols, rows, 30), cols, rows, 30)
    const darkIn = (c0: number, c1: number) => { let n = 0; for (let r = 0; r < rows; r++) for (let c = c0; c < c1; c++) if (out[r * cols + c] === 0x141414) n++; return n }
    expect(darkIn(0, 4)).toBe(0)
    expect(darkIn(4, 8)).toBeGreaterThan(0)
  })
  it('흰 반짝임이 든 큰 눈 두 개는 크기가 조금 달라도 같은 모양(귀퉁이 뺀 4×4 + 반짝임)이 된다', () => {
    const w = 120, h = 60, data = new Uint8ClampedArray(w * h * 4).fill(240)
    const eye = (cx: number, cy: number, r: number) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const d2 = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2
        if (d2 > r * r) continue
        const hl = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy + r / 3) ** 2 <= (r / 3) ** 2
        data.set(hl ? [255, 255, 255, 255] : [20, 20, 20, 255], (y * w + x) * 4)
      }
    }
    eye(30, 30, 20) // 지름 40 = 4칸
    eye(88, 32, 18.5) // 조금 작은 눈
    const img = { width: w, height: h, data }
    const cols = 12, rows = 6
    const out = normalizeDots(img, downsampleDominant(img, cols, rows), cols, rows, 30)
    const shape = (c0: number, c1: number) => {
      const lines: string[] = []
      for (let r = 0; r < rows; r++) {
        let line = ''
        for (let c = c0; c < c1; c++) {
          const v = out[r * cols + c]
          line += v === 0x141414 ? 'B' : v === 0xffffff ? 'W' : '-'
        }
        lines.push(line)
      }
      return lines.join('/').replace(/^[-/]+|[-/]+$/g, '')
    }
    const left = shape(0, 6), right = shape(6, 12)
    expect(left.replace(/-/g, '')).toBe(right.replace(/-/g, ''))
    expect((left.match(/B/g) ?? []).length + (left.match(/W/g) ?? []).length).toBe(12) // 16칸 - 귀퉁이 4
    expect(left).toContain('W')
  })
})

describe('선 살리기', () => {
  function canvas(w: number, h: number, bg: number[]) {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) data.set(bg, i * 4)
    return { width: w, height: h, data }
  }
  it('칸 경계에 걸친 가는 선이 두 칸 굵기가 되면 한 칸 굵기로 줄인다(끊기지 않게)', () => {
    const img = canvas(48, 48, [250, 240, 210, 255])
    for (let y = 6; y < 10; y++) for (let x = 0; x < 48; x++) img.data.set([0, 0, 0, 255], (y * 48 + x) * 4)
    const cols = 6, rows = 6
    const out = downsampleLines(img, cols, rows, 30)
    const dark = (r: number, c: number) => out[r * cols + c] === 0
    let n = 0
    for (let c = 0; c < cols; c++) {
      expect(dark(0, c) || dark(1, c)).toBe(true) // 칸마다 선이 이어짐
      n += (dark(0, c) ? 1 : 0) + (dark(1, c) ? 1 : 0)
    }
    expect(n).toBeLessThan(2 * cols)
  })
  it('pickDarkL: 검은 선 그림은 기본값, 짙은 갈색 선 그림은 그 갈색까지', () => {
    const black = canvas(40, 40, [250, 240, 210, 255])
    for (let x = 0; x < 40; x++) black.data.set([0, 0, 0, 255], (20 * 40 + x) * 4)
    expect(pickDarkL(black)).toBe(PIXEL_DEFAULTS.darkL)
    const brown = canvas(40, 40, [250, 240, 210, 255])
    for (let x = 0; x < 40; x++) brown.data.set([60, 38, 27, 255], (20 * 40 + x) * 4)
    expect(pickDarkL(brown)).toBeGreaterThan(rgbToLab([60, 38, 27])[0])
  })
  it('stripBorderLines: 캡처 맨 위의 1픽셀 선을 잘라 낸다', () => {
    const img = canvas(30, 30, [255, 255, 255, 255])
    for (let x = 0; x < 30; x++) img.data.set([34, 36, 42, 255], x * 4)
    const out = stripBorderLines(img)
    expect([out.width, out.height]).toEqual([30, 29])
    expect(stripBorderLines(out)).toBe(out) // 더 자를 게 없으면 그대로
  })
  it('stripBorderLines: 캡처 창의 두꺼운 테두리(4픽셀)도 잘라 내고, 그림 배경은 그대로 둔다', () => {
    const w = 100, h = 100, data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const frame = x < 4 || y < 4 || x >= w - 4 || y >= h - 4
      data.set(frame ? [34, 36, 42, 255] : [255, 230, 230, 255], (y * w + x) * 4)
    }
    const out = stripBorderLines({ width: w, height: h, data })
    expect([out.width, out.height]).toEqual([92, 92])
    // 테두리 없이 같은 색 배경만 있으면 자르지 않는다
    const plain = { width: 50, height: 50, data: new Uint8ClampedArray(50 * 50 * 4).fill(200) }
    expect(stripBorderLines(plain)).toBe(plain)
  })
  it('downsampleLines: 칸보다 가는 대각선도 끊기지 않고 1칸 굵기로', () => {
    const n = 100, img = canvas(n, n, [250, 240, 210, 255])
    for (let i = 0; i < n; i++) for (let t = -2; t <= 2; t++) { const x = i + t; if (x >= 0 && x < n) img.data.set([0, 0, 0, 255], (i * n + x) * 4) }
    const cells = downsampleLines(img, 10, 10)
    for (let r = 0; r < 10; r++) {
      let dark = 0
      for (let c = 0; c < 10; c++) if (cells[r * 10 + c] === 0) dark++
      expect(dark).toBeGreaterThanOrEqual(1) // 줄마다 선이 있다(끊기지 않음)
      expect(dark).toBeLessThanOrEqual(2) // 두껍게 번지지 않는다
    }
  })
})

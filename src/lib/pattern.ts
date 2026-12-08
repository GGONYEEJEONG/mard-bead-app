/**
 * 도안 엔진: 배경 지우기 → 칸으로 줄이기 → 색 맞추기 → 색 수 줄이기 → 외톨이 정리 → 개수 세기.
 * 화면 코드와 분리된 순수 함수. Web Worker에서 돌린다. 계열·색 수는 입력 팔레트에서만 읽는다.
 */
import { createMatcher, deltaE2000, rgbToLab, type Lab, type LabColor, type Rgb } from './color'

/** 캔버스 ImageData와 같은 모양(RGBA 한 줄씩). */
export interface RgbaImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** 이 값 이상이면 불투명 픽셀로 본다. */
export const OPAQUE_ALPHA = 128
/** 빈칸 표시 */
export const EMPTY = -1

// ───────────────────────── 크기 ─────────────────────────

/** 긴 변 칸 수 → [가로, 세로] 칸. 짧은 변은 사진 비율대로(최소 1칸). */
export function gridSize(imgW: number, imgH: number, longSide: number): [number, number] {
  if (imgW >= imgH) return [longSide, Math.max(1, Math.round((longSide * imgH) / imgW))]
  return [Math.max(1, Math.round((longSide * imgW) / imgH)), longSide]
}

/** 필요한 판 수(판을 이어 붙이는 연결형 기준). */
export function boardsNeeded(cols: number, rows: number, boardCells: number): { across: number; down: number; total: number } {
  const across = Math.ceil(cols / boardCells)
  const down = Math.ceil(rows / boardCells)
  return { across, down, total: across * down }
}

// ───────────────────────── 배경 지우기 ─────────────────────────

/**
 * 네 가장자리에서 시작해, 가장자리 평균색과 CIEDE2000 거리가 tolerance 이하인 '이어진' 픽셀을 투명하게 만든다.
 * 가장자리와 이어지지 않은 안쪽 픽셀은 같은 색이어도 남긴다(윤곽선 안쪽의 검정 옷 등).
 * 이미 투명한 픽셀은 통로로 쓴다(투명 PNG도 그대로 동작). 원본은 건드리지 않고 새 이미지를 돌려준다.
 */
/** 가장자리에서 이 비율 이상인 색 묶음은 배경색 후보 */
const BG_SEED_SHARE = 0.15
/** 배경색 후보가 이보다 많으면 장면 그림으로 보고 배경을 지우지 않는다 */
const BG_MAX_SEEDS = 2
/** 배경색 후보가 가장자리를 이 비율 이상 덮어야 배경을 지운다 */
const BG_MIN_COVER = 0.6
/** 끊긴 윤곽선 틈 막기 폭(짧은 변 대비) */
const BG_GAP_FRAC = 0.01
/** 틈 막기 폭 최대(픽셀) */
const BG_GAP_MAX = 4
/** 틈 막기로 덜 지워진 양이 그림의 이 비율을 넘으면 '새어 들어감'으로 보고 막은 결과를 쓴다 */
const BG_LEAK_FRAC = 0.03
/** 배경색 후보가 둘일 때 서로 이 거리(ΔE2000) 안이어야(체크무늬처럼) 배경으로 본다 */
const BG_SEED_PAIR_DE = 15
/** 가장자리 픽셀의 이 백분위 거리로 바탕이 얼마나 고른지 잰다 */
const BG_STRICT_PCT = 0.9
/** 엄격한 바탕 기준의 최소값(ΔE2000) */
const BG_STRICT_MIN = 3
/** 엄격한 기준은 사용자가 정한 허용 범위의 이 비율 이상(범위를 넓히면 같이 넓어지게) */
const BG_STRICT_SHARE = 0.3
/** 원래 기준으로 더 지우는 깊이(이미지 긴 변 대비) */
const BG_LOOSE_DEPTH = 0.008

export function removeBackground(img: RgbaImage, tolerance: number): { image: RgbaImage; removed: number } {
  const { width: w, height: h } = img
  const src = img.data
  const out = new Uint8ClampedArray(src)
  const n = w * h
  if (n === 0) return { image: { width: w, height: h, data: out }, removed: 0 }

  // 가장자리 불투명 픽셀의 주된 색들(체크무늬 투명 배경처럼 두 색이 번갈아도 둘 다 배경으로)
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>()
  let cnt = 0
  const addEdge = (i: number) => {
    const p = i * 4
    if (src[p + 3] < OPAQUE_ALPHA) return
    const key = ((src[p] >> 4) << 8) | ((src[p + 1] >> 4) << 4) | (src[p + 2] >> 4)
    const e = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    e.n++; e.r += src[p]; e.g += src[p + 1]; e.b += src[p + 2]
    bins.set(key, e)
    cnt++
  }
  for (let x = 0; x < w; x++) { addEdge(x); if (h > 1) addEdge((h - 1) * w + x) }
  for (let y = 1; y < h - 1; y++) { addEdge(y * w); if (w > 1) addEdge(y * w + w - 1) }

  const visited = new Uint8Array(n)
  const stack = new Int32Array(n)
  let sp = 0
  let removed = 0

  // 가장자리 색이 없으면(테두리가 전부 투명) 투명 픽셀만 통로로 쓰고 지울 색은 없다.
  // 가장자리의 BG_SEED_SHARE 이상을 차지하는 색 묶음을 배경색으로, 없으면 전체 평균 하나
  const bgLabs: Lab[] = []
  if (cnt) {
    const big = [...bins.values()].filter((e) => e.n >= BG_SEED_SHARE * cnt)
    if (big.length) for (const e of big) bgLabs.push(rgbToLab([e.r / e.n, e.g / e.n, e.b / e.n]))
    else {
      let sr = 0, sg = 0, sb = 0
      for (const e of bins.values()) { sr += e.r; sg += e.g; sb += e.b }
      bgLabs.push(rgbToLab([sr / cnt, sg / cnt, sb / cnt]))
    }
  }
  const near = new Map<number, number>()
  /** 배경색까지 거리(ΔE2000). 투명은 0, 배경색이 없으면 무한 */
  const bgDist = (i: number): number => {
    const p = i * 4
    if (src[p + 3] < OPAQUE_ALPHA) return 0
    if (!bgLabs.length) return Infinity
    const key = (src[p] << 16) | (src[p + 1] << 8) | src[p + 2]
    let v = near.get(key)
    if (v === undefined) {
      const lab = rgbToLab([src[p], src[p + 1], src[p + 2]])
      v = Math.min(...bgLabs.map((b) => deltaE2000(b, lab)))
      near.set(key, v)
    }
    return v
  }
  // 바탕이 고른 색(제품 사진의 새하얀 바탕 등)이면 엄격한 기준으로 바탕을 찾고,
  // 원래 기준은 바탕 둘레 몇 픽셀(번진 가장자리)에만 쓴다: 흰 대파처럼 바탕과 비슷한 밝은 물체가 통째로 지워지지 않게
  const edgeD: number[] = []
  const addD = (i: number) => { if (src[i * 4 + 3] >= OPAQUE_ALPHA) edgeD.push(bgDist(i)) }
  for (let x = 0; x < w; x++) { addD(x); if (h > 1) addD((h - 1) * w + x) }
  for (let y = 1; y < h - 1; y++) { addD(y * w); if (w > 1) addD(y * w + w - 1) }
  edgeD.sort((a, b) => a - b)
  const spread = edgeD.length ? edgeD[Math.floor(edgeD.length * BG_STRICT_PCT)] : 0
  const strict = Math.min(tolerance, Math.max(BG_STRICT_MIN, tolerance * BG_STRICT_SHARE, spread * 1.5 + 1))
  const passable = (i: number): boolean => bgDist(i) <= strict
  // 장면 그림(가장자리에 주된 배경색이 셋 이상이거나 가장자리를 다 못 덮음)은 배경을 지우지 않는다:
  // 풀밭·하늘처럼 여러 색 배경은 그림 속 비슷한 색까지 같이 지워진다
  if (cnt) {
    let seedN = 0, seedShare = 0
    for (const e of bins.values()) if (e.n >= BG_SEED_SHARE * cnt) { seedN++; seedShare += e.n / cnt }
    // 하늘+풀밭처럼 서로 다른 두 배경색도 장면 그림
    const farPair = bgLabs.length === 2 && deltaE2000(bgLabs[0], bgLabs[1]) > BG_SEED_PAIR_DE
    if (seedN > BG_MAX_SEEDS || seedShare < BG_MIN_COVER || farPair) return { image: { width: w, height: h, data: out }, removed: 0 }
  }
  // 끊긴 윤곽선 틈으로 그림 속(흰 몸통 등)까지 새어 들어가지 않게, 배경색이 아닌 픽셀을 gap칸 넓혀 막고 채운 뒤
  // 막힌 띠만큼(gap 걸음) 다시 넓혀 선 바로 바깥 배경까지 지운다
  const gap = Math.min(BG_GAP_MAX, Math.max(1, Math.round(Math.min(w, h) * BG_GAP_FRAC)))
  const pass = new Uint8Array(n)
  for (let i = 0; i < n; i++) pass[i] = passable(i) ? 1 : 0
  // 가로·세로로 나눠 넓히기(정사각형 팽창)
  const blockH = new Uint8Array(n)
  for (let y = 0; y < h; y++) {
    let last = -1e9
    for (let x = 0; x < w; x++) { if (!pass[y * w + x]) last = x; if (x - last <= gap) blockH[y * w + x] = 1 }
    last = 1e9
    for (let x = w - 1; x >= 0; x--) { if (!pass[y * w + x]) last = x; if (last - x <= gap) blockH[y * w + x] = 1 }
  }
  const block = new Uint8Array(n)
  for (let x = 0; x < w; x++) {
    let last = -1e9
    for (let y = 0; y < h; y++) { if (blockH[y * w + x]) last = y; if (y - last <= gap) block[y * w + x] = 1 }
    last = 1e9
    for (let y = h - 1; y >= 0; y--) { if (blockH[y * w + x]) last = y; if (last - y <= gap) block[y * w + x] = 1 }
  }
  const flood = (useBlock: boolean): Uint8Array => {
    visited.fill(0)
    sp = 0
    const g = new Uint8Array(n)
    const push = (i: number) => {
      if (visited[i]) return
      visited[i] = 1
      if (!pass[i] || (useBlock && block[i])) return
      stack[sp++] = i
    }
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x) }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1) }
    while (sp > 0) {
      const i = stack[--sp]
      g[i] = 1
      const x = i % w
      if (x > 0) push(i - 1)
      if (x < w - 1) push(i + 1)
      if (i >= w) push(i - w)
      if (i < n - w) push(i + w)
    }
    return g
  }
  const plain = flood(false)
  const gone = flood(true)
  // 막힌 띠 되살리기: 지운 곳에서 배경색 픽셀로 gap+1걸음까지만 넓힌다(가장자리에 붙은 띠는 처음부터 이어짐)
  let front: number[] = []
  for (let i = 0; i < n; i++) if (gone[i]) front.push(i)
  // 가장자리 띠(막혀서 시작도 못 한 곳)도 시작점으로
  const seedEdge = (i: number) => { if (pass[i] && !gone[i]) { gone[i] = 1; front.push(i) } }
  for (let x = 0; x < w; x++) { seedEdge(x); seedEdge((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { seedEdge(y * w); seedEdge(y * w + w - 1) }
  for (let step = 0; step <= gap && front.length; step++) {
    const next: number[] = []
    for (const i of front) {
      const x = i % w
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]
      for (const j of nb) if (j >= 0 && pass[j] && !gone[j]) { gone[j] = 1; next.push(j) }
    }
    front = next
  }
  // 틈을 막아도 지워지는 양이 거의 같으면(새는 곳 없음) 막지 않은 결과를 쓴다
  let np = 0, ng = 0
  for (let i = 0; i < n; i++) { np += plain[i]; ng += gone[i] }
  const use = np - ng > BG_LEAK_FRAC * n ? gone : plain
  if (strict < tolerance) {
    // 번진 가장자리: 지운 곳에서 원래 기준 안의 픽셀로 몇 걸음만 넓힌다
    const depth = Math.max(2, Math.round(Math.max(w, h) * BG_LOOSE_DEPTH))
    let fr: number[] = []
    for (let i = 0; i < n; i++) if (use[i]) fr.push(i)
    for (let step = 0; step < depth && fr.length; step++) {
      const next: number[] = []
      for (const i of fr) {
        const x = i % w
        const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]
        for (const j of nb) {
          if (j < 0 || use[j] || bgDist(j) > tolerance) continue
          use[j] = 1
          // 엄격한 기준의 바탕색이면 걸음을 쓰지 않는다(넓힌 곳 너머의 바탕도 이어서 지움)
          if (passable(j) && (use !== gone || !block[j])) fr.push(j)
          else next.push(j)
        }
      }
      fr = next
    }
  }
  for (let i = 0; i < n; i++) if (use[i]) { if (out[i * 4 + 3] >= OPAQUE_ALPHA) removed++; out[i * 4 + 3] = 0 }
  return { image: { width: w, height: h, data: out }, removed }
}

/**
 * 흰 스티커 테두리 지우기: 투명 부분에서 시작해 depth px 안쪽까지만, 밝고 색이 거의 없는 픽셀(Lab L ≥ minL, 채도 ≤ maxC)을 투명하게.
 * 캐릭터 그림을 둘러싼 흰 외곽선이 도안에서 들쭉날쭉한 흰 비즈 테두리가 되는 것을 막는다.
 * 깊이를 제한해 테두리와 맞닿은 흰 면(귀 안쪽 등)은 가장자리만 조금 깎이고 남는다.
 */
export function removeLightRim(img: RgbaImage, depth: number, minL = 85, maxC = 12): RgbaImage {
  const { width: w, height: h } = img
  const d = new Uint8ClampedArray(img.data)
  const n = w * h
  const cache = new Map<number, boolean>()
  const light = (i: number) => {
    const p = i * 4
    const key = (d[p] << 16) | (d[p + 1] << 8) | d[p + 2]
    let v = cache.get(key)
    if (v === undefined) {
      const [L, a, b] = rgbToLab([d[p], d[p + 1], d[p + 2]])
      v = L >= minL && Math.hypot(a, b) <= maxC
      cache.set(key, v)
    }
    return v
  }
  const dist = new Int32Array(n).fill(-1)
  let queue = new Int32Array(n)
  let qh = 0, qt = 0
  for (let i = 0; i < n; i++) if (d[i * 4 + 3] < OPAQUE_ALPHA) { dist[i] = 0; queue[qt++] = i }
  while (qh < qt) {
    const i = queue[qh++]
    if (dist[i] >= depth) continue
    const x = i % w
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]
    for (const j of nb) {
      if (j < 0 || dist[j] >= 0) continue
      if (!light(j)) continue
      dist[j] = dist[i] + 1
      d[j * 4 + 3] = 0
      queue[qt++] = j
    }
  }
  queue = new Int32Array(0)
  return { width: w, height: h, data: d }
}

/** 투명 여백을 잘라 내용이 있는 네모만 남긴다(칸을 그림에 다 쓰도록). 내용이 없으면 그대로. */
/**
 * 배경을 지운 뒤 남은 아주 작은 조각(넓이 minArea 픽셀 미만, 8방향 연결)을 지운다.
 * 캡처 둥근 모서리 찌꺼기처럼 비즈 한 알도 안 되는 조각이 판 구석에 외톨이로 남는 것을 막는다.
 */
export function removeSpecks(img: RgbaImage, minArea: number): RgbaImage {
  const { width: w, height: h, data } = img
  const n = w * h
  const seen = new Uint8Array(n)
  const out = new Uint8ClampedArray(data)
  const comp: number[] = []
  for (let s0 = 0; s0 < n; s0++) {
    if (seen[s0] || data[s0 * 4 + 3] < OPAQUE_ALPHA) continue
    comp.length = 0
    seen[s0] = 1
    comp.push(s0)
    for (let k = 0; k < comp.length; k++) {
      const i = comp[k], x = i % w, y = (i - x) / w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (seen[j] || data[j * 4 + 3] < OPAQUE_ALPHA) continue
        seen[j] = 1
        comp.push(j)
      }
    }
    if (comp.length < minArea) for (const i of comp) out[i * 4 + 3] = 0
  }
  return { width: w, height: h, data: out }
}

export function trimTransparent(img: RgbaImage): RgbaImage {
  const { width: w, height: h, data } = img
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[(y * w + x) * 4 + 3] >= OPAQUE_ALPHA) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (x1 < 0 || (x0 === 0 && y0 === 0 && x1 === w - 1 && y1 === h - 1)) return img
  const nw = x1 - x0 + 1, nh = y1 - y0 + 1
  const out = new Uint8ClampedArray(nw * nh * 4)
  for (let y = 0; y < nh; y++) out.set(data.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + nw) * 4), y * nw * 4)
  return { width: nw, height: nh, data: out }
}

// ───────────────────────── 칸으로 줄이기 ─────────────────────────

/**
 * 영역 평균 다운샘플. 칸마다 불투명 픽셀 평균색(0xRRGGBB)을, 불투명 픽셀이 절반 미만이면 EMPTY.
 * 칸 경계는 정수로 나눠 모든 픽셀이 정확히 한 칸에 들어간다.
 */
export function downsample(img: RgbaImage, cols: number, rows: number): Int32Array {
  const { width: w, height: h, data } = img
  const cells = new Int32Array(cols * rows).fill(EMPTY)
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * h) / rows)
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * h) / rows))
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * w) / cols)
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * w) / cols))
      let sr = 0, sg = 0, sb = 0, op = 0, total = 0
      for (let y = y0; y < y1 && y < h; y++) {
        let p = (y * w + x0) * 4
        for (let x = x0; x < x1 && x < w; x++, p += 4) {
          total++
          if (data[p + 3] < OPAQUE_ALPHA) continue
          sr += data[p]; sg += data[p + 1]; sb += data[p + 2]; op++
        }
      }
      if (total === 0 || op * 2 < total) continue
      cells[r * cols + c] = (Math.round(sr / op) << 16) | (Math.round(sg / op) << 8) | Math.round(sb / op)
    }
  }
  return cells
}

/**
 * 최다 색 다운샘플. 칸 안 불투명 픽셀을 RGB 각 5비트(32단계)로 묶어 가장 많은 묶음을 고르고, 그 묶음 픽셀의 평균색을 쓴다.
 * 그림(윤곽선이 굵은 일러스트)에서 검정+흰색이 섞여 회색 칸이 생기는 것을 막는다. 빈칸 기준은 downsample과 같다.
 */
export function downsampleDominant(
  img: RgbaImage,
  cols: number,
  rows: number,
  outlineShare: number = PIXEL_DEFAULTS.outlineShare,
  darkL: number = PIXEL_DEFAULTS.darkL,
  innerFrac: number = PIXEL_DEFAULTS.innerFrac,
): Int32Array {
  const { width: w, height: h, data } = img
  const cells = new Int32Array(cols * rows).fill(EMPTY)
  const bucketN = new Map<number, number>()
  const bucketSum = new Map<number, [number, number, number]>()
  const darkN = new Map<number, number>()
  const isDarkCache = new Map<number, boolean>()
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * h) / rows)
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * h) / rows))
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * w) / cols)
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * w) / cols))
      bucketN.clear()
      bucketSum.clear()
      darkN.clear()
      let op = 0, total = 0, dark = 0, inner = 0
      // 색은 칸 가운데 innerFrac 영역에서만 고른다(칸 가장자리를 스치는 선이 칸을 차지하지 않게 → 1칸 굵기 선)
      const ix0 = x0 + ((x1 - x0) * (1 - innerFrac)) / 2, ix1 = x1 - ((x1 - x0) * (1 - innerFrac)) / 2
      const iy0 = y0 + ((y1 - y0) * (1 - innerFrac)) / 2, iy1 = y1 - ((y1 - y0) * (1 - innerFrac)) / 2
      for (let y = y0; y < y1 && y < h; y++) {
        let p = (y * w + x0) * 4
        const rowIn = y + 0.5 >= iy0 && y + 0.5 <= iy1
        for (let x = x0; x < x1 && x < w; x++, p += 4) {
          total++
          if (data[p + 3] < OPAQUE_ALPHA) continue
          op++
          if (!rowIn || x + 0.5 < ix0 || x + 0.5 > ix1) continue
          inner++
          const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
          bucketN.set(key, (bucketN.get(key) ?? 0) + 1)
          const s = bucketSum.get(key)
          if (s) { s[0] += data[p]; s[1] += data[p + 1]; s[2] += data[p + 2] }
          else bucketSum.set(key, [data[p], data[p + 1], data[p + 2]])
          let isDark = isDarkCache.get(key)
          if (isDark === undefined) {
            isDark = rgbToLab([data[p], data[p + 1], data[p + 2]])[0] < darkL
            isDarkCache.set(key, isDark)
          }
          if (isDark) { dark++; darkN.set(key, (darkN.get(key) ?? 0) + 1) }
        }
      }
      if (total === 0 || op * 2 < total) continue
      // 윤곽선 우선: 어두운 픽셀이 칸의 outlineShare 이상이면 어두운 색 중에서 고른다(선이 끊기지 않게)
      if (inner === 0) continue
      const pool = dark > 0 && dark >= outlineShare * inner ? darkN : bucketN
      let bestKey = -1, bestN = 0
      for (const [k, n] of pool) if (n > bestN || (n === bestN && k < bestKey)) { bestN = n; bestKey = k }
      bestN = bucketN.get(bestKey)!
      const [sr, sg, sb] = bucketSum.get(bestKey)!
      cells[r * cols + c] = (Math.round(sr / bestN) << 16) | (Math.round(sg / bestN) << 8) | Math.round(sb / bestN)
    }
  }
  return cells
}

/**
 * 눈·점 고르게: 원본에서 따로 떨어진 동그란 검은 점(눈, 점)은 칸 격자에 걸친 위치에 따라 1칸이 되기도 하고
 * 2×2가 되기도 해 두 눈이 짝짝이가 된다. 점마다 지름에 맞는 정사각형(s×s칸)을 점 가운데에 다시 그리고,
 * 점이 걸쳐 칠했던 나머지 칸은 점을 뺀 색으로 되돌린다.
 */
/** 칸에 놓은 눈(점) 자리: 왼쪽 위 칸과 한 변 칸 수 */
export interface EyeBox { r0: number; c0: number; s: number }

export function normalizeDots(img: RgbaImage, cells: Int32Array, cols: number, rows: number, darkL: number = PIXEL_DEFAULTS.darkL, shineOut?: Set<number>, eyesOut?: EyeBox[]): Int32Array {
  const { width: w, height: h, data } = img
  const cw = w / cols, ch = h / rows, cell = Math.min(cw, ch)
  // 1 = 선·점(L < darkL), 2 = 그 가장자리 번짐(L < darkL + dotEdgeL)
  const dark = new Uint8Array(w * h)
  const darkCache = new Map<number, number>()
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    if (data[p + 3] < OPAQUE_ALPHA) continue
    const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
    let d = darkCache.get(key)
    if (d === undefined) {
      const l = rgbToLab([data[p], data[p + 1], data[p + 2]])[0]
      d = l < darkL ? 1 : l < darkL + PIXEL_DEFAULTS.dotEdgeL ? 2 : 0
      darkCache.set(key, d)
    }
    dark[i] = d
  }
  const mix = edgeMixMask(img, dark)

  // 이어진 검은 덩어리 찾기(4방향)
  const label = new Int32Array(w * h).fill(-1)
  const stack: number[] = []
  const dots: { x0: number; y0: number; x1: number; y1: number; area: number; sx: number; sy: number; sr: number; sg: number; sb: number; id: number; hole: number; hx: number; hy: number; hr: number; hg: number; hb: number; holes: number[]; erase?: boolean; lbl?: Int32Array }[] = []
  let id = 0
  const maxSide = PIXEL_DEFAULTS.dotMaxCells * cell
  const maxSideHole = PIXEL_DEFAULTS.dotMaxCellsHole * cell
  for (let start = 0; start < w * h; start++) {
    if (dark[start] !== 1 || label[start] >= 0) continue
    let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0, sx = 0, sy = 0, sr = 0, sg = 0, sb = 0
    label[start] = id
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w, y = (i - x) / w
      area++; sx += x; sy += y; sr += data[i * 4]; sg += data[i * 4 + 1]; sb += data[i * 4 + 2]
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (x > 0 && dark[i - 1] === 1 && label[i - 1] < 0) { label[i - 1] = id; stack.push(i - 1) }
      if (x < w - 1 && dark[i + 1] === 1 && label[i + 1] < 0) { label[i + 1] = id; stack.push(i + 1) }
      if (y > 0 && dark[i - w] === 1 && label[i - w] < 0) { label[i - w] = id; stack.push(i - w) }
      if (y < h - 1 && dark[i + w] === 1 && label[i + w] < 0) { label[i + w] = id; stack.push(i + w) }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    // 동그란 점: 칸 0.6~dotMaxCells개 크기, 가로세로 비슷, 상자를 많이 채움(원은 약 0.79)
    if (bw <= maxSideHole && bh <= maxSideHole && Math.max(bw, bh) >= PIXEL_DEFAULTS.dotPairMin * cell && Math.max(bw, bh) <= 1.6 * Math.min(bw, bh)) {
      // 눈동자 속 흰 반짝임처럼 덩어리에 둘러싸인 구멍: 상자 가장자리에서 닿지 않는 밝은 픽셀
      const inBox = new Uint8Array(bw * bh) // 1 = 바깥과 이어짐
      const q: number[] = []
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
        if (yy && yy < bh - 1 && xx && xx < bw - 1) continue
        const k = (y0 + yy) * w + x0 + xx
        if (label[k] !== id) { inBox[yy * bw + xx] = 1; q.push(yy * bw + xx) }
      }
      while (q.length) {
        const t = q.pop()!, xx = t % bw, yy = (t - xx) / bw
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = xx + dx, ny = yy + dy
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue
          const u = ny * bw + nx
          if (inBox[u] || label[(y0 + ny) * w + x0 + nx] === id) continue
          inBox[u] = 1
          q.push(u)
        }
      }
      let hole = 0, hx = 0, hy = 0, hr = 0, hg = 0, hb = 0
      const holes: number[] = []
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
        const k = (y0 + yy) * w + x0 + xx
        if (inBox[yy * bw + xx] || label[k] === id || data[k * 4 + 3] < OPAQUE_ALPHA) continue
        hole++; holes.push(k); hx += x0 + xx; hy += y0 + yy; hr += data[k * 4]; hg += data[k * 4 + 1]; hb += data[k * 4 + 2]
      }
      // 반짝임은 한 가지 색이어야 한다(안경알처럼 여러 색이 섞인 구멍은 반짝임이 아님): 가장 많은 색 묶음만 남긴다
      const bins = new Map<number, number>()
      for (const k of holes) {
        const key = ((data[k * 4] >> 3) << 10) | ((data[k * 4 + 1] >> 3) << 5) | (data[k * 4 + 2] >> 3)
        bins.set(key, (bins.get(key) ?? 0) + 1)
      }
      let mk = -1, mn = 0
      for (const [key, n] of bins) if (n > mn) { mn = n; mk = key }
      // 가장 많은 색과 가까운(ΔE76 dotShineDE 이내) 픽셀을 반짝임으로
      const ml = rgbToLab([(mk >> 10) << 3 | 4, ((mk >> 5) & 31) << 3 | 4, (mk & 31) << 3 | 4])
      const near = (k: number) => {
        const l = rgbToLab([data[k * 4], data[k * 4 + 1], data[k * 4 + 2]])
        return Math.hypot(l[0] - ml[0], l[1] - ml[1], l[2] - ml[2]) <= PIXEL_DEFAULTS.dotShineDE
      }
      const isShine = new Uint8Array(holes.length)
      let ns = 0
      // 선 가장자리 번짐(섞인 색) 픽셀은 한 가지 색인지 볼 때 빼고 센다(작은 그림은 번짐 픽셀 비율이 크다)
      let nm = 0
      holes.forEach((k, j) => { if (mix[k]) nm++; if (mk >= 0 && near(k)) { isShine[j] = 1; ns++ } })
      const clean = hole > 0 && ns >= PIXEL_DEFAULTS.dotHoleUniform * (hole - nm) && hole >= PIXEL_DEFAULTS.dotHoleShare * (area + hole)
      const shine: number[] = []
      let rr = 0, gg = 0, bb = 0
      if (clean)
        holes.forEach((k, j) => {
          if (!isShine[j]) return
          shine.push(k); rr += data[k * 4]; gg += data[k * 4 + 1]; bb += data[k * 4 + 2]
        })
      // 반짝임 있는 눈만 dotMaxCellsHole까지, 나머지는 dotMaxCells까지
      const big = bw > maxSide || bh > maxSide
      // 구멍까지 채운 넓이로 동그란지 본다(원은 상자의 약 0.79)
      if ((!big || clean) && area + hole >= 0.6 * bw * bh)
        dots.push({ x0, y0, x1, y1, area, sx, sy, sr, sg, sb, id, hole, hx, hy, hr: rr, hg: gg, hb: bb, holes: shine })
    }
    id++
  }
  // 볼 빗금: 분홍 볼 위의 짧고 가는 선(길이 칸 dotHatchCells개 이하, 굵기 반 칸 이하)은 지워 볼을 분홍으로 남긴다.
  // 선이 칸을 다 차지해 볼이 검은 칸 몇 개로 보이는 것을 막는다(입처럼 살구색·흰 바탕 위 선은 그대로).
  // 큰 칸 수에서는 빗금의 번짐 픽셀도 칸 색이 되므로 번짐까지(dark 1·2) 한 덩어리로 본다
  {
    const lbl = new Int32Array(w * h).fill(-1)
    const st: number[] = []
    let hid = 0
    const maxLen = Math.max(PIXEL_DEFAULTS.dotHatchCells * cell, PIXEL_DEFAULTS.dotHatchFrac * Math.max(w, h))
    for (let s0 = 0; s0 < w * h; s0++) {
      if (!dark[s0] || lbl[s0] >= 0) continue
      let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0, sx = 0, sy = 0
      const ids = new Set<number>()
      lbl[s0] = hid
      st.push(s0)
      while (st.length) {
        const i = st.pop()!
        const x = i % w, y = (i - x) / w
        area++; sx += x; sy += y
        if (label[i] >= 0) ids.add(label[i])
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1])
          if (j >= 0 && dark[j] && lbl[j] < 0) { lbl[j] = hid; st.push(j) }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1
      // 가는 선: 평균 굵기(넓이 ÷ 길이)가 반 칸 이하이거나, 길이의 dotHatchThin배 이하(칸이 작아도 빗금은 빗금)
      const len = Math.hypot(bw, bh)
      const thin = area <= 0.5 * Math.max(cell, 3) * len || area <= PIXEL_DEFAULTS.dotHatchThin * len * len
      if (Math.max(bw, bh) <= maxLen && thin && ids.size + area > 0) {
        const pad = Math.max(1, Math.round(0.4 * cell))
        // 둘레의 밝은 픽셀 중 분홍(밝고 붉은 기 a* ≥ dotHatchA, 노랑보다 빨강 쪽)의 비율
        let n = 0, pink = 0
        for (let y = Math.max(0, y0 - pad); y <= Math.min(h - 1, y1 + pad); y++)
          for (let x = Math.max(0, x0 - pad); x <= Math.min(w - 1, x1 + pad); x++) {
            const k = y * w + x
            if (dark[k] || data[k * 4 + 3] < OPAQUE_ALPHA) continue
            const lab = rgbToLab([data[k * 4], data[k * 4 + 1], data[k * 4 + 2]])
            n++
            if (lab[0] >= 60 && lab[1] >= PIXEL_DEFAULTS.dotHatchA && lab[1] >= lab[2]) pink++
          }
        if (n && pink >= PIXEL_DEFAULTS.dotHatchShare * n) {
          // 분홍 볼 위라면 점(눈)보다 빗금으로 본다
          for (let k = dots.length - 1; k >= 0; k--) if (!dots[k].erase && ids.has(dots[k].id)) dots.splice(k, 1)
          dots.push({ x0, y0, x1, y1, area, sx, sy, sr: 0, sg: 0, sb: 0, id: hid, hole: 0, hx: 0, hy: 0, hr: 0, hg: 0, hb: 0, holes: [], erase: true, lbl })
        }
      }
      hid++
    }
  }
  if (!dots.length) return cells
  const out = cells.slice()
  const diams = dots.map((d) => Math.sqrt((4 * (d.area + d.hole)) / Math.PI))
  for (let di = 0; di < dots.length; di++) {
    const d = dots[di]
    // 크기가 비슷한 점(두 눈처럼, 지름 차 dotSameDiam 이내)은 평균 지름으로 같은 칸 수를 쓴다
    let sum = 0, cnt = 0
    dots.forEach((e, ei) => { if (!e.erase && Math.abs(diams[ei] - diams[di]) <= PIXEL_DEFAULTS.dotSameDiam * Math.max(diams[ei], diams[di])) { sum += diams[ei]; cnt++ } })
    const diam = cnt ? sum / cnt : diams[di]
    // 칸의 dotMinCells배보다 작은 점(예: 눈 옆 작은 점)은 지운다: 1칸으로 키우면 눈과 붙어 짝짝이로 보인다
    // 작은 점이라도 크기·높이가 비슷한 짝 점이 옆에 있으면(작은 캐릭터의 두 눈) 1칸으로 남긴다
    const ex = (d.sx + d.hx) / (d.area + d.hole), ey = (d.sy + d.hy) / (d.area + d.hole)
    const twin = !d.erase && diam < PIXEL_DEFAULTS.dotMinCells * cell && dots.some((e, ei) => {
      if (ei === di || e.erase || Math.abs(diams[ei] - diams[di]) > 0.4 * Math.max(diams[ei], diams[di])) return false
      const fx = (e.sx + e.hx) / (e.area + e.hole), fy = (e.sy + e.hy) / (e.area + e.hole)
      const dx = Math.abs(fx - ex)
      return Math.abs(fy - ey) <= 0.8 * cell && dx >= 1.5 * cell && dx <= 6 * cell
    })
    const s = d.erase || (diam < PIXEL_DEFAULTS.dotMinCells * cell && !twin) ? 0 : Math.max(1, Math.round(diam / cell))
    // 4칸 이상은 네 귀퉁이를 비워 동그랗게
    const inDot = (r: number, c: number) => {
      if (r < r0 || r >= r0 + s || c < c0 || c >= c0 + s) return false
      if (s < 4) return true
      const er = r === r0 || r === r0 + s - 1, ec = c === c0 || c === c0 + s - 1
      return !(er && ec)
    }
    const cx = (d.sx + d.hx) / (d.area + d.hole) / cw
    // 두 눈(크기 비슷·높이 비슷·옆으로 떨어진 짝 점)은 두 높이의 평균에 놓아 일자로 맞춘다.
    // 반짝임 구멍 자리가 좌우 눈에서 달라 무게중심이 조금 어긋나면 칸으로 반올림할 때 한 칸 차이가 나던 문제
    let cyPx = ey
    const mate = d.erase ? -1 : dots.findIndex((e, ei) => {
      if (ei === di || e.erase || Math.abs(diams[ei] - diams[di]) > PIXEL_DEFAULTS.dotSameDiam * Math.max(diams[ei], diams[di])) return false
      const fx = (e.sx + e.hx) / (e.area + e.hole), fy = (e.sy + e.hy) / (e.area + e.hole)
      const dx = Math.abs(fx - ex)
      return Math.abs(fy - ey) <= PIXEL_DEFAULTS.eyeLevelCells * cell && dx >= 1.5 * cell && dx <= 12 * cell
    })
    if (mate >= 0) { const e = dots[mate]; cyPx = (ey + (e.sy + e.hy) / (e.area + e.hole)) / 2 }
    const cy = cyPx / ch
    let c0 = s ? Math.min(cols - s, Math.max(0, Math.round(cx - s / 2))) : -1
    let r0 = s ? Math.min(rows - s, Math.max(0, Math.round(cy - s / 2))) : -1
    // 작은 눈(3칸 이하)이 한쪽에서만 다른 선(머리카락 끝 등)에 맞닿으면 반대쪽으로 1칸 옮긴다.
    // 원본에서는 눈과 선 사이에 살이 보이는데, 칸으로 줄이면 붙어서 눈이 선에 묻히거나 위치가 틀어 보인다
    if (s > 0 && s <= 3) {
      const otherDark = (r: number, c: number) => {
        if (r < 0 || c < 0 || r >= rows || c >= cols) return false
        const v = out[r * cols + c]
        if (v === EMPTY || rgbToLab(unpackRgb(v))[0] >= darkL + PIXEL_DEFAULTS.dotEdgeL) return false
        const y0 = Math.floor(r * ch), y1 = Math.min(h, Math.floor((r + 1) * ch)), x0 = Math.floor(c * cw), x1 = Math.min(w, Math.floor((c + 1) * cw))
        let tot = 0, other = 0
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const k = y * w + x; tot++; if (dark[k] === 1 && label[k] !== d.id) other++ }
        return other >= PIXEL_DEFAULTS.dotRingShare * tot
      }
      const light = (r: number, c: number) => {
        if (r < 0 || c < 0 || r >= rows || c >= cols) return false
        const v = out[r * cols + c]
        if (v === EMPTY || rgbToLab(unpackRgb(v))[0] < darkL + PIXEL_DEFAULTS.dotEdgeL) return false
        // 원본에서도 그 칸이 점(눈) 밖의 밝은 곳이어야 옮긴다
        return true
      }
      const side = (dr: number, dc: number) => {
        for (let k = -1; k <= s; k++) if (dr ? otherDark(dr < 0 ? r0 - 1 : r0 + s, c0 + k) : otherDark(r0 + k, dc < 0 ? c0 - 1 : c0 + s)) return true
        return false
      }
      const top = side(-1, 0), bottom = side(1, 0), left = side(0, -1), right = side(0, 1)
      const tryMove = (dr: number, dc: number) => {
        // 새로 들어갈 줄과 그 너머 둘레가 밝아야 한다
        for (let k = 0; k < s; k++) {
          const [r, c] = dr ? [dr > 0 ? r0 + s : r0 - 1, c0 + k] : [r0 + k, dc > 0 ? c0 + s : c0 - 1]
          if (!light(r, c)) return false
        }
        for (let k = -1; k <= s; k++) {
          const [r, c] = dr ? [dr > 0 ? r0 + s + 1 : r0 - 2, c0 + k] : [r0 + k, dc > 0 ? c0 + s + 1 : c0 - 2]
          if (otherDark(r, c)) return false
        }
        r0 += dr; c0 += dc
        return true
      }
      if (top !== bottom) tryMove(top ? 1 : -1, 0)
      else if (left !== right) tryMove(0, left ? 1 : -1)
    }
    const color = (Math.round(d.sr / d.area) << 16) | (Math.round(d.sg / d.area) << 8) | Math.round(d.sb / d.area)
    // 점이 걸친 칸 중 새 정사각형 밖은 점을 뺀 나머지 픽셀의 최다 색으로
    const ca = Math.floor(d.x0 / cw), cb = Math.min(cols - 1, Math.floor(d.x1 / cw))
    const ra = Math.floor(d.y0 / ch), rb = Math.min(rows - 1, Math.floor(d.y1 / ch))
    for (let r = ra; r <= rb; r++)
      for (let c = ca; c <= cb; c++) {
        if (inDot(r, c)) continue
        const i = r * cols + c
        // 지우는 빗금은 가장자리 번짐 색 칸까지 되돌린다
        if (out[i] === EMPTY || rgbToLab(unpackRgb(out[i]))[0] >= (d.erase ? darkL + PIXEL_DEFAULTS.dotEdgeL : darkL)) continue
        const y0 = Math.floor(r * ch), y1 = Math.floor((r + 1) * ch), x0 = Math.floor(c * cw), x1 = Math.floor((c + 1) * cw)
        const hist = new Map<number, number>()
        let op = 0, tot = 0
        for (let y = y0; y < y1 && y < h; y++)
          for (let x = x0; x < x1 && x < w; x++) {
            const k = y * w + x
            tot++
            if (data[k * 4 + 3] < OPAQUE_ALPHA || (d.lbl ?? label)[k] === d.id) continue
            op++
            if (dark[k] === 2 || mix[k]) continue // 점 가장자리 번짐 색·선과 섞인 색은 고르지 않는다
            const v = (data[k * 4] << 16) | (data[k * 4 + 1] << 8) | data[k * 4 + 2]
            hist.set(v, (hist.get(v) ?? 0) + 1)
          }
        if (op * 4 < tot && s > 0 && s < 4) continue // 거의 점뿐인 칸은 그대로(지우는 점, 귀퉁이를 비운 4칸 이상 눈은 예외)
        let best = out[i], bn = 0
        for (const [v, n] of hist) if (n > bn) { bn = n; best = v }
        out[i] = best
      }
    for (let r = r0; r < r0 + s; r++) for (let c = c0; c < c0 + s; c++) if (inDot(r, c)) out[r * cols + c] = color
    if (s > 0) eyesOut?.push({ r0, c0, s })
    // 눈 둘레 띄우기: 눈 바로 옆 칸이 다른 선(머리카락 끝 등)으로 어두워졌어도 그 선 픽셀이 칸의 dotRingShare 미만이면
    // 바탕색으로 되돌려 눈이 선에 붙어 묻히지 않게 한다(작은 크기에서 눈이 머리 선에 붙어 사라지거나 위치가 틀어 보이던 문제)
    if (s > 0) for (let r = r0 - 1; r <= r0 + s; r++) for (let c = c0 - 1; c <= c0 + s; c++) {
      if (r < 0 || c < 0 || r >= rows || c >= cols || inDot(r, c)) continue
      const i = r * cols + c
      if (out[i] === EMPTY || rgbToLab(unpackRgb(out[i]))[0] >= darkL + PIXEL_DEFAULTS.dotEdgeL) continue
      const y0 = Math.floor(r * ch), y1 = Math.min(h, Math.floor((r + 1) * ch)), x0 = Math.floor(c * cw), x1 = Math.min(w, Math.floor((c + 1) * cw))
      const hist = new Map<number, number>()
      let tot = 0, op = 0, other = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const k = y * w + x
        tot++
        if (data[k * 4 + 3] < OPAQUE_ALPHA) continue
        op++
        if (dark[k] === 1 && label[k] !== d.id) other++
        if (dark[k]) continue
        const v = (data[k * 4] << 16) | (data[k * 4 + 1] << 8) | data[k * 4 + 2]
        hist.set(v, (hist.get(v) ?? 0) + 1)
      }
      if (op * 2 < tot || other >= PIXEL_DEFAULTS.dotRingShare * tot) continue
      let best = -1, bn = 0
      for (const [v, n] of hist) if (n > bn) { bn = n; best = v }
      if (best >= 0) out[i] = best
    }
    // 반짝임: 구멍(눈동자 속 흰 부분)이 점의 dotHoleShare 이상이면(2×2 이상일 때)
    // 구멍 픽셀이 가장 많이 든 칸, 4칸 이상이면 칸의 dotHoleCell 이상 덮인 칸까지 최대 2개를 그 색으로
    if (s >= 2 && d.holes.length) {
      const nh = d.holes.length
      const hcolor = (Math.round(d.hr / nh) << 16) | (Math.round(d.hg / nh) << 8) | Math.round(d.hb / nh)
      // 원래 점 상자를 새 정사각형에 맞춰 옮겨 칸마다 구멍 픽셀을 센다
      const bw = d.x1 - d.x0 + 1, bh = d.y1 - d.y0 + 1
      const cnt = new Map<number, number>()
      for (const k of d.holes) {
        const x = k % w, y = (k - x) / w
        const c = c0 + Math.min(s - 1, Math.floor(((x - d.x0 + 0.5) / bw) * s))
        const r = r0 + Math.min(s - 1, Math.floor(((y - d.y0 + 0.5) / bh) * s))
        if (!inDot(r, c)) continue
        cnt.set(r * cols + c, (cnt.get(r * cols + c) ?? 0) + 1)
      }
      const sub = (bw / s) * (bh / s)
      if (s === 3 || s === 4) {
        // 작은 눈은 반짝임 1칸을 정가운데가 아니라 원본 반짝임이 치우친 쪽 가장자리에(가운데면 위·왼쪽).
        // 가운데에 두면 3칸 눈은 네모 테, 4칸 눈은 가로 흰 줄처럼 보인다
        let sx = 0, sy = 0
        for (const k of d.holes) { const x = k % w; sx += x; sy += (k - x) / w }
        const ex = (d.sx + d.hx) / (d.area + d.hole), ey = (d.sy + d.hy) / (d.area + d.hole)
        const vx = (sx / nh - ex) / bw + EYE_SHINE.biasX, vy = (sy / nh - ey) / bh + EYE_SHINE.biasY
        const cand: Array<[number, number]> =
          s === 4 ? [[1, 1], [1, 2], [2, 1], [2, 2]]
            : EYE_SHINE.small3 === 'corner' ? [[0, 0], [0, 2], [2, 0], [2, 2]] : [[0, 1], [1, 0], [1, 2], [2, 1]]
        let best = cand[0], bs = -Infinity
        for (const [dr, dc] of cand) {
          const ox = dc - (s - 1) / 2, oy = dr - (s - 1) / 2
          const sc = ox * vx + oy * vy
          if (sc > bs + 1e-9) { bs = sc; best = [dr, dc] }
        }
        out[(r0 + best[0]) * cols + c0 + best[1]] = hcolor
        shineOut?.add(hcolor)
      } else {
        const ranked = [...cnt].sort((a, b) => b[1] - a[1])
        ranked.forEach(([i, n], j) => {
          if (j === 0 || (s >= 5 && j === 1 && n >= PIXEL_DEFAULTS.dotHoleCell * sub)) { out[i] = hcolor; shineOut?.add(hcolor) }
        })
      }
    }
  }
  return out
}

/**
 * 윤곽선 밝기 기준을 그림에서 찾는다: 가장 어두운 쪽 픽셀(하위 darkPercentile)의 밝기 + darkMargin.
 * 검은 선 그림은 darkLMin(짙은 회색 머리는 선이 아님), 짙은 갈색 선 그림은 그 갈색까지 선으로 본다.
 */
export function pickDarkL(img: RgbaImage): number {
  const { width: w, height: h, data } = img
  const hist = new Int32Array(101)
  const cache = new Map<number, number>()
  let n = 0
  const step = Math.max(1, Math.floor((w * h) / 200000))
  for (let i = 0; i < w * h; i += step) {
    const p = i * 4
    if (data[p + 3] < OPAQUE_ALPHA) continue
    const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
    let l = cache.get(key)
    if (l === undefined) { l = Math.round(rgbToLab([data[p], data[p + 1], data[p + 2]])[0]); cache.set(key, l) }
    hist[Math.max(0, Math.min(100, l))]++
    n++
  }
  if (!n) return PIXEL_DEFAULTS.darkL
  let acc = 0, pl = 0
  for (; pl <= 100; pl++) { acc += hist[pl]; if (acc >= n * PIXEL_DEFAULTS.darkPercentile) break }
  return Math.max(PIXEL_DEFAULTS.darkL, Math.min(PIXEL_DEFAULTS.darkLMax, pl + PIXEL_DEFAULTS.darkMargin))
}

/**
 * 선을 살리는 칸 색 정하기(기본).
 * 1) 어두운 픽셀(윤곽선)의 '가운데 줄'(거리 변환의 능선)이 지나가는 칸은 선 색으로 칠한다 → 선이 끊기지 않고 1칸 굵기.
 * 2) 칸의 thickShare 이상이 어두우면(넓은 검은 면) 어두운 색.
 * 3) 나머지 칸은 선 픽셀을 뺀 색 중 가장 많은 색(칸 가운데에 가중치) → 선 옆 면 색이 선에 먹히지 않는다.
 */
/** 어두운(선) 픽셀 표시와, 각 어두운 픽셀에서 가장 가까운 밝은 픽셀까지 거리(챔퍼 근사) */
function darkDistance(img: RgbaImage, darkL: number): { dark: Uint8Array; dist: Float32Array } {
  const { width: w, height: h, data } = img
  const n = w * h
  const dark = new Uint8Array(n)
  const cache = new Map<number, boolean>()
  for (let i = 0; i < n; i++) {
    const p = i * 4
    if (data[p + 3] < OPAQUE_ALPHA) continue
    const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
    let d = cache.get(key)
    if (d === undefined) { d = rgbToLab([data[p], data[p + 1], data[p + 2]])[0] < darkL; cache.set(key, d) }
    if (d) dark[i] = 1
  }
  const dist = new Float32Array(n)
  for (let i = 0; i < n; i++) dist[i] = dark[i] ? 1e9 : 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!dist[i]) continue
    let m = dist[i]
    m = x > 0 ? Math.min(m, dist[i - 1] + 1) : Math.min(m, 1)
    m = y > 0 ? Math.min(m, dist[i - w] + 1) : Math.min(m, 1)
    if (x > 0 && y > 0) m = Math.min(m, dist[i - w - 1] + 1.4)
    if (x < w - 1 && y > 0) m = Math.min(m, dist[i - w + 1] + 1.4)
    dist[i] = m }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!dist[i]) continue
    let m = dist[i]
    m = x < w - 1 ? Math.min(m, dist[i + 1] + 1) : Math.min(m, 1)
    m = y < h - 1 ? Math.min(m, dist[i + w] + 1) : Math.min(m, 1)
    if (x < w - 1 && y < h - 1) m = Math.min(m, dist[i + w + 1] + 1.4)
    if (x > 0 && y < h - 1) m = Math.min(m, dist[i + w - 1] + 1.4)
    dist[i] = m }
  return { dark, dist }
}

/**
 * 선 가장자리 중간색 픽셀: 어두운 선 픽셀 가까이에서 지운 바탕과 선 사이에 끼었거나, 선 색과 밝은 색이 섞인 색인 픽셀.
 * 칸의 밝은 색을 정할 때 세지 않는다(세면 선 옆·선 속·볼 빗금 자리에 회색 비즈가 생긴다). 1 = 섞인 픽셀. dark는 1이 선 픽셀.
 */
export function edgeMixMask(img: RgbaImage, dark: Uint8Array): Uint8Array {
  const { width: w, height: h, data } = img
  const mixed = new Uint8Array(w * h)
  const R = PIXEL_DEFAULTS.mixedRadius
  const lum = (p: number) => 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = i * 4
    if (dark[i] === 1 || data[p + 3] < OPAQUE_ALPHA) continue
    let lo = -1, hi = -1, clear = false
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = x + dx, yy = y + dy
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      const j = yy * w + xx
      if (data[j * 4 + 3] < OPAQUE_ALPHA) { if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) clear = true; continue }
      if (dark[j] === 1 && (lo < 0 || lum(j * 4) < lum(lo * 4))) lo = j
      if (hi < 0 || lum(j * 4) > lum(hi * 4)) hi = j
    }
    if (lo < 0) continue
    // 바깥(지운 바탕)과 선 사이에 낀 픽셀
    if (clear) { mixed[i] = 1; continue }
    // 선 색과 둘레에서 가장 밝은 색을 잇는 선 위의 색(두 색이 섞인 색)
    const a = lo * 4, b = hi * 4
    const d0 = data[b] - data[a], d1 = data[b + 1] - data[a + 1], d2 = data[b + 2] - data[a + 2]
    const len2 = d0 * d0 + d1 * d1 + d2 * d2
    if (len2 < 1) continue
    const t = ((data[p] - data[a]) * d0 + (data[p + 1] - data[a + 1]) * d1 + (data[p + 2] - data[a + 2]) * d2) / len2
    if (t >= 1 - PIXEL_DEFAULTS.mixedEnd) continue
    const e0 = data[a] + t * d0 - data[p], e1 = data[a + 1] + t * d1 - data[p + 1], e2 = data[a + 2] + t * d2 - data[p + 2]
    if (e0 * e0 + e1 * e1 + e2 * e2 <= PIXEL_DEFAULTS.mixedTol ** 2) mixed[i] = 1
  }
  return mixed
}

/**
 * 그림에 맞는 칸 수(긴 변): 윤곽선 굵기(선 가운데 줄에서 잰 굵기의 중앙값)가 비즈 한 칸이 되는 크기.
 * 이보다 작으면 선이 칸보다 가늘어져 눈·입이 뭉개지고, 크면 선이 두 칸 이상 굵어진다.
 * 선이 거의 없는 그림은 0(판단 못 함).
 */
export function suggestLongSide(img: RgbaImage, darkL: number = PIXEL_DEFAULTS.darkL, min = 29, max = 150): number {
  const { width: w, height: h } = img
  // 선 가장자리 번짐까지 선 굵기에 넣어 잰다
  const { dark, dist } = darkDistance(img, darkL + PIXEL_DEFAULTS.strokeMeasureL)
  const hist = new Int32Array(64)
  let cnt = 0
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, d = dist[i]
    if (!dark[i] || d > 31) continue
    let ok = true
    for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) if (dist[i + dy * w + dx] > d + 0.01) { ok = false; break }
    if (!ok) continue
    hist[Math.min(63, Math.round(2 * d))]++
    cnt++
  }
  if (cnt < Math.max(w, h)) return 0
  let acc = 0, med = 1
  for (let k = 0; k < 64; k++) { acc += hist[k]; if (acc * 2 >= cnt) { med = Math.max(1, k); break } }
  return Math.max(min, Math.min(max, Math.round(Math.max(w, h) / med)))
}

export function downsampleLines(
  img: RgbaImage,
  cols: number,
  rows: number,
  darkL: number = PIXEL_DEFAULTS.darkL,
  thickShare = PIXEL_DEFAULTS.lineThickShare,
  innerFrac = PIXEL_DEFAULTS.lineInnerFrac,
  rgFrac = PIXEL_DEFAULTS.lineRidgeFrac,
): Int32Array {
  const { width: w, height: h, data } = img
  const n = w * h
  const { dark, dist } = darkDistance(img, darkL)
  const cw = w / cols, ch = h / rows, cell = Math.min(cw, ch)
  // 선 가장자리 중간색 픽셀: 어두운 선 픽셀 바로 옆이면서 반대편에 더 밝은 픽셀이나 빈 곳이 있는 픽셀.
  // 선과 바탕이 섞인 색이라 칸의 밝은 색을 정할 때 세지 않는다(세면 선 옆·선 속에 회색 비즈가 생긴다)
  const mixed = edgeMixMask(img, dark)
  const ridge = new Uint8Array(n)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = dist[i]
    if (!dark[i] || d > PIXEL_DEFAULTS.lineMaxHalfWidth * cell) continue
    let ok = true
    for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue
      const xx = x + dx, yy = y + dy
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      if (dist[yy * w + xx] > d + 0.01) { ok = false; break }
    }
    if (ok) ridge[i] = 1
  }
  // 그림 전체의 대표 선 색(선 가운데 줄 픽셀의 최다 색): 갈색·검정이 섞여 얼룩지지 않게 비슷한 선 칸은 이 색으로
  const lineHist = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    if (!ridge[i]) continue
    const p = i * 4
    const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
    const s = lineHist.get(key)
    if (s) { s[0] += data[p]; s[1] += data[p + 1]; s[2] += data[p + 2]; s[3]++ } else lineHist.set(key, [data[p], data[p + 1], data[p + 2], 1])
  }
  let lineColor = -1
  let lineLab: Lab | null = null
  {
    let bn = 0
    for (const s of lineHist.values()) if (s[3] > bn) { bn = s[3]; lineColor = (Math.round(s[0] / s[3]) << 16) | (Math.round(s[1] / s[3]) << 8) | Math.round(s[2] / s[3]) }
    if (lineColor >= 0) lineLab = rgbToLab(unpackRgb(lineColor))
  }
  const out = new Int32Array(cols * rows).fill(EMPTY)
  const isLine = new Uint8Array(cols * rows)
  const darkN = new Float32Array(cols * rows)
  // 칸마다 선 가운데 줄 픽셀 수
  const rgN = new Float32Array(cols * rows)
  // 선 칸으로 정했어도 선이 아닐 때 쓸 색(어두운 픽셀을 뺀 최다 색), 없으면 EMPTY
  const lightPick = new Int32Array(cols * rows).fill(EMPTY)
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor(r * ch), y1 = Math.max(y0 + 1, Math.floor((r + 1) * ch))
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor(c * cw), x1 = Math.max(x0 + 1, Math.floor((c + 1) * cw))
      const ix0 = x0 + (x1 - x0) * (1 - innerFrac) / 2, ix1 = x1 - (x1 - x0) * (1 - innerFrac) / 2
      const iy0 = y0 + (y1 - y0) * (1 - innerFrac) / 2, iy1 = y1 - (y1 - y0) * (1 - innerFrac) / 2
      let tot = 0, op = 0, dk = 0, rg = 0
      const hist = new Map<number, number>(), sum = new Map<number, number[]>(), dh = new Map<number, number[]>()
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = y * w + x, p = i * 4
        tot++
        if (data[p + 3] < OPAQUE_ALPHA) continue
        op++
        const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
        if (dark[i]) {
          dk++
          if (ridge[i]) rg++
          const s = dh.get(key); if (s) { s[0] += data[p]; s[1] += data[p + 1]; s[2] += data[p + 2]; s[3]++ } else dh.set(key, [data[p], data[p + 1], data[p + 2], 1])
          continue
        }
        if (mixed[i]) continue
        const inner = x + 0.5 >= ix0 && x + 0.5 <= ix1 && y + 0.5 >= iy0 && y + 0.5 <= iy1
        hist.set(key, (hist.get(key) ?? 0) + (inner ? 3 : 1))
        const s = sum.get(key); if (s) { s[0] += data[p]; s[1] += data[p + 1]; s[2] += data[p + 2]; s[3]++ } else sum.set(key, [data[p], data[p + 1], data[p + 2], 1])
      }
      const ci = r * cols + c
      darkN[ci] = op ? dk / op : 0
      rgN[ci] = rg
      if (op * 2 < tot) continue
      // 선 가운데 줄이 지나가면 선(어두운 픽셀이 많아도), 아니면서 어두운 픽셀이 많으면 넓은 어두운 면
      const line = dk > 0 && rg >= Math.max(1, rgFrac * cell)
      const thick = !line && dk >= thickShare * op
      const isDark = dk > 0 && (thick || line || hist.size === 0)
      if (hist.size) {
        let bk = -1, bn = -1
        for (const [k, m] of hist) if (m > bn) { bn = m; bk = k }
        const sp = sum.get(bk)!
        lightPick[ci] = (Math.round(sp[0] / sp[3]) << 16) | (Math.round(sp[1] / sp[3]) << 8) | Math.round(sp[2] / sp[3])
      }
      let pick: number[] | undefined
      if (isDark) { let bn = -1; for (const s of dh.values()) if (s[3] > bn) { bn = s[3]; pick = s } }
      else { let bk = -1, bn = -1; for (const [k, m] of hist) if (m > bn) { bn = m; bk = k }; pick = sum.get(bk) }
      if (!pick) continue
      let v = (Math.round(pick[0] / pick[3]) << 16) | (Math.round(pick[1] / pick[3]) << 8) | Math.round(pick[2] / pick[3])
      if (isDark && !thick) {
        isLine[ci] = 1
        if (lineLab && deltaE2000(rgbToLab(unpackRgb(v)), lineLab) < PIXEL_DEFAULTS.lineSnapDE) v = lineColor
      }
      out[ci] = v
    }
  }
  // 약한 선 칸 잇기: 선 가운데 줄이 조금(lineWeakFrac) 지나가고 어두운 픽셀도 있는 칸이 선 칸 바로 옆이면 선으로.
  // 입 끝·갈고리처럼 칸 모서리를 스치며 휘는 짧은 선이 잘려 모양이 바뀌는 것을 막는다(한 번만, 바로 옆만)
  if (lineColor >= 0) {
    const add: number[] = []
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      if (isLine[i] || out[i] === EMPTY || darkN[i] >= thickShare) continue
      if (rgN[i] < Math.max(1, PIXEL_DEFAULTS.lineWeakFrac * cell) || darkN[i] < PIXEL_DEFAULTS.lineWeakDark) continue
      // 선 칸 하나에만 붙은 칸(선이 이어지는 끝)만: 눈 테두리처럼 여러 선 칸에 붙은 칸은 덩어리를 키우므로 뺀다
      let near = 0
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc
        if ((dr || dc) && rr >= 0 && cc >= 0 && rr < rows && cc < cols && isLine[rr * cols + cc]) near++
      }
      if (near === 1) add.push(i)
    }
    for (const i of add) { out[i] = lineColor; isLine[i] = 1 }
  }
  // 두 칸 굵기 선 가늘게: 2×2가 모두 선 칸인 곳에서 어두운 픽셀이 가장 적은 칸부터,
  // 빼도 주변 선이 끊기지 않으면(3×3 둘레의 선 칸이 한 덩어리) 선이 아닌 색으로 되돌린다.
  // 작은 캐릭터에서 굵은 선이 눈·입 자리까지 덮는 것을 막는다
  {
    const L = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols && isLine[r * cols + c] === 1
    const ring = [[-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1]]
    const simple = (r: number, c: number) => {
      const on = ring.map(([dr, dc]) => L(r + dr, c + dc))
      // 둘레 선 칸끼리 8방향으로 이어진 덩어리 수
      const seen = new Array(8).fill(false)
      let comps = 0, cnt = 0
      for (let k = 0; k < 8; k++) {
        if (!on[k]) continue
        cnt++
        if (seen[k]) continue
        comps++
        const st = [k]; seen[k] = true
        while (st.length) {
          const a = st.pop()!
          for (let b = 0; b < 8; b++) {
            if (!on[b] || seen[b]) continue
            if (Math.abs(ring[a][0] - ring[b][0]) <= 1 && Math.abs(ring[a][1] - ring[b][1]) <= 1) { seen[b] = true; st.push(b) }
          }
        }
      }
      return comps === 1 && cnt >= 2
    }
    for (let pass = 0; pass < 3; pass++) {
      const cand: number[] = []
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const i = r * cols + c
        if (!isLine[i] || lightPick[i] === EMPTY) continue
        let inBlock = false
        for (const [a, b] of [[-1, -1], [-1, 0], [0, -1], [0, 0]]) if (L(r + a, c + b) && L(r + a + 1, c + b) && L(r + a, c + b + 1) && L(r + a + 1, c + b + 1)) inBlock = true
        if (inBlock) cand.push(i)
      }
      if (!cand.length) break
      cand.sort((a, b) => darkN[a] - darkN[b])
      let changed = 0
      for (const i of cand) {
        const r = Math.floor(i / cols), c = i % cols
        if (darkN[i] >= PIXEL_DEFAULTS.lineThinMaxDark) continue
        let still = false
        for (const [a, b] of [[-1, -1], [-1, 0], [0, -1], [0, 0]]) if (L(r + a, c + b) && L(r + a + 1, c + b) && L(r + a, c + b + 1) && L(r + a + 1, c + b + 1)) still = true
        if (!still || !simple(r, c)) continue
        isLine[i] = 0
        out[i] = lightPick[i]
        changed++
      }
      if (!changed) break
    }
  }
  // 대각선으로만 이어진 선 칸 사이를 1칸 메운다: 비즈는 모서리끼리 닿으면 점선처럼 보이고 다려도 약하다
  if (lineColor >= 0) {
    const dark2 = (i: number) => out[i] !== EMPTY && (isLine[i] || darkN[i] >= thickShare)
    for (let r = 0; r + 1 < rows; r++)
      for (let c = 0; c < cols; c++) {
        const a = r * cols + c
        if (!isLine[a]) continue
        for (const dc of [-1, 1]) {
          const cc = c + dc
          if (cc < 0 || cc >= cols) continue
          const b = (r + 1) * cols + cc
          if (!isLine[b]) continue
          const p1 = r * cols + cc, p2 = (r + 1) * cols + c
          if (dark2(p1) || dark2(p2)) continue
          // 그림 안쪽 칸이면서 원래 어두운 픽셀이 더 많은 쪽을 메운다
          const cand = [p1, p2].filter((q) => out[q] !== EMPTY).sort((x, y) => darkN[y] - darkN[x])
          if (!cand.length) continue
          out[cand[0]] = out[a]
          isLine[cand[0]] = 1
        }
      }
  }
  return out
}

/**
 * 화면 캡처 가장자리의 얇은 테두리 선(1~3픽셀, 한 가지 색)을 잘라 낸다.
 * 바깥 줄이 거의 한 색이고 바로 안쪽 줄은 그 색이 아니면 테두리로 본다.
 */
export function stripBorderLines(img: RgbaImage, maxLines = Math.max(3, Math.round(Math.min(img.width, img.height) * 0.04))): RgbaImage {
  const { width: w, height: h, data } = img
  let top = 0, bottom = h - 1, left = 0, right = w - 1
  const px = (x: number, y: number) => (y * w + x) * 4
  const near = (a: number, b: number) =>
    Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]) <= 30 && data[a + 3] >= OPAQUE_ALPHA && data[b + 3] >= OPAQUE_ALPHA
  // 한 줄(가로 y 또는 세로 x)이 기준 픽셀 ref와 같은 색인 비율
  const rowShare = (y: number, ref: number) => { let n = 0; for (let x = left; x <= right; x++) if (near(px(x, y), ref)) n++; return n / (right - left + 1) }
  const colShare = (x: number, ref: number) => { let n = 0; for (let y = top; y <= bottom; y++) if (near(px(x, y), ref)) n++; return n / (bottom - top + 1) }
  // 바깥부터 같은 색으로 꽉 찬 줄이 maxLines줄 이하로 이어지고, 그 안쪽 줄은 다른 색이면 캡처 테두리로 보고 잘라 낸다
  // (그 안쪽이 같은 색으로 계속되면 그림의 배경이라 그대로 둔다)
  const strip = (outer: number, step: number, share: (i: number, ref: number) => number, ref: (i: number) => number) => {
    const r = ref(outer)
    let k = 0
    while (k <= maxLines && share(outer + step * k, r) >= 0.9) k++
    if (k === 0 || k > maxLines || share(outer + step * k, r) >= 0.5) return 0
    return k
  }
  top += strip(top, 1, rowShare, (y) => px((left + right) >> 1, y))
  bottom -= strip(bottom, -1, rowShare, (y) => px((left + right) >> 1, y))
  left += strip(left, 1, colShare, (x) => px(x, (top + bottom) >> 1))
  right -= strip(right, -1, colShare, (x) => px(x, (top + bottom) >> 1))
  if (top === 0 && left === 0 && bottom === h - 1 && right === w - 1) return img
  // 잘라 낸 테두리 색(둥근 모서리 찌꺼기를 지울 때 씀)
  const frameAt = top > 0 ? px((left + right) >> 1, 0) : left > 0 ? px(0, (top + bottom) >> 1) : bottom < h - 1 ? px((left + right) >> 1, h - 1) : px(w - 1, (top + bottom) >> 1)
  const fr = data[frameAt], fg = data[frameAt + 1], fb = data[frameAt + 2]
  const nw = right - left + 1, nh = bottom - top + 1
  const out = new Uint8ClampedArray(nw * nh * 4)
  for (let y = 0; y < nh; y++) out.set(data.subarray(px(left, y + top), px(left, y + top) + nw * 4), y * nw * 4)
  // 캡처 창의 둥근 모서리: 네 귀퉁이에서 테두리 색으로 이어진 픽셀을(귀퉁이 상자 안에서만) 투명하게
  const box = Math.min(nw, nh, 4 * maxLines)
  const isFrame = (i: number) => Math.abs(out[i * 4] - fr) + Math.abs(out[i * 4 + 1] - fg) + Math.abs(out[i * 4 + 2] - fb) <= 30 && out[i * 4 + 3] >= OPAQUE_ALPHA
  for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [nw - 1, 0, -1, 1], [0, nh - 1, 1, -1], [nw - 1, nh - 1, -1, -1]]) {
    const st = [[cx, cy]]
    while (st.length) {
      const [x, y] = st.pop()!
      if ((x - cx) * sx < 0 || (x - cx) * sx >= box || (y - cy) * sy < 0 || (y - cy) * sy >= box) continue
      const i = y * nw + x
      if (!isFrame(i)) continue
      out[i * 4 + 3] = 0
      st.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1])
    }
  }
  return { width: nw, height: nh, data: out }
}

/** 판 맞춤 여백(사방 빈칸 줄 수) */
export const BOARD_MARGIN = 1

/** 칸 배열의 바깥쪽 빈 줄·빈 열을 잘라 낸다. 모두 빈칸이면 그대로. */
export function trimEmptyCells(cells: Int32Array, cols: number, rows: number): { cells: Int32Array; cols: number; rows: number } {
  let c0 = cols, r0 = rows, c1 = -1, r1 = -1
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      if (cells[r * cols + c] !== EMPTY) {
        if (c < c0) c0 = c
        if (c > c1) c1 = c
        if (r < r0) r0 = r
        if (r > r1) r1 = r
      }
  if (c1 < 0) return { cells, cols, rows }
  const nc = c1 - c0 + 1, nr = r1 - r0 + 1
  const out = new Int32Array(nc * nr)
  for (let r = 0; r < nr; r++) out.set(cells.subarray((r + r0) * cols + c0, (r + r0) * cols + c0 + nc), r * nc)
  return { cells: out, cols: nc, rows: nr }
}

/** 칸 배열을 W×H 판 가운데에 놓는다(나머지는 빈칸). 남는 칸이 홀수면 왼쪽·위쪽이 1칸 적다. */
export function centerOnBoard(cells: Int32Array, cols: number, rows: number, W: number, H: number): Int32Array {
  const out = new Int32Array(W * H).fill(EMPTY)
  const ox = Math.floor((W - cols) / 2), oy = Math.floor((H - rows) / 2)
  for (let r = 0; r < rows; r++) out.set(cells.subarray(r * cols, r * cols + cols), (r + oy) * W + ox)
  return out
}

export function unpackRgb(v: number): Rgb {
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

// ───────────────────────── 색 맞추기 ─────────────────────────

/** 칸 평균색 → 팔레트 위치(EMPTY는 그대로). */
export function matchCells(cells: Int32Array, palette: readonly LabColor[]): Int16Array {
  const match = createMatcher(palette)
  const out = new Int16Array(cells.length)
  for (let i = 0; i < cells.length; i++) out[i] = cells[i] === EMPTY || palette.length === 0 ? EMPTY : match(unpackRgb(cells[i]))
  return out
}

const chroma = (l: Lab) => Math.hypot(l[1], l[2])

/**
 * 대비 지키기: 원래 뚜렷이 다른 두 큰 색(예: 검정 윤곽선과 짙은 회색 머리)이 거의 같은 비즈로 바뀌면,
 * 한쪽을 '거의 같은 거리의 다른 후보'로 바꿔 구별되게 한다. 칸 색 → 비즈 색 대응만 바꾸고 칸 모양은 그대로.
 */
export function keepContrast(
  cells: Int32Array,
  idx: Int16Array,
  palette: readonly LabColor[],
  share = PIXEL_DEFAULTS.distinctShare,
  srcDE = PIXEL_DEFAULTS.distinctSrcDE,
  tieDE = PIXEL_DEFAULTS.distinctTieDE,
): Int16Array {
  const count = new Map<number, number>()
  const assign = new Map<number, number>()
  let total = 0
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === EMPTY || idx[i] === EMPTY) continue
    count.set(cells[i], (count.get(cells[i]) ?? 0) + 1)
    assign.set(cells[i], idx[i])
    total++
  }
  const major: { v: number; lab: Lab; cands: number[] }[] = []
  for (const [v, n] of count) {
    if (n < share * total) continue
    const lab = rgbToLab(unpackRgb(v))
    const best = deltaE2000(lab, palette[assign.get(v)!].lab)
    const cands: number[] = []
    palette.forEach((c, i) => { if (deltaE2000(lab, c.lab) <= best + tieDE) cands.push(i) })
    major.push({ v, lab, cands })
  }
  if (major.length < 2) return idx
  const src = major.map((a) => major.map((b) => deltaE2000(a.lab, b.lab)))
  const de = (i: number, j: number) => deltaE2000(palette[i].lab, palette[j].lab)
  // a의 비즈를 ci로 했을 때, 원래 다른 큰 색들과의 대비가 얼마나 남는지(가장 나쁜 비율)
  const worst = (a: number, ci: number) => {
    let m = Infinity
    for (let b = 0; b < major.length; b++)
      if (b !== a && src[a][b] >= srcDE) m = Math.min(m, de(ci, assign.get(major[b].v)!) / src[a][b])
    return m
  }
  let changed = false
  // 1) 대비를 크게 잃은 두 큰 색: 한쪽을 거의 같은 거리의 다른 후보로
  for (let pass = 0; pass < 2; pass++)
    for (let a = 0; a < major.length; a++)
      for (let b = a + 1; b < major.length; b++) {
        if (src[a][b] < srcDE) continue
        // 대비를 10% 넘게 잃었고 비즈 색 차이가 작을 때만(ΔE 20 미만)
        if (de(assign.get(major[a].v)!, assign.get(major[b].v)!) >= Math.min(0.9 * src[a][b], 20)) continue
        let who = -1, pick = -1, gain = 0
        for (const m of [a, b]) {
          const cur = assign.get(major[m].v)!
          const before = worst(m, cur)
          for (const ci of major[m].cands) {
            if (ci === cur) continue
            const g = worst(m, ci) - before
            if (g > gain) { gain = g; who = m; pick = ci }
          }
        }
        if (who >= 0) { assign.set(major[who].v, pick); changed = true }
      }
  // 2) 원래 구별되는 큰 색(칸의 uniqueShare 이상)이 같은 비즈로 합쳐지면(예: 검정 선과 거의 검정인 옷),
  //    많은 색부터 비즈를 정하고, 작은 쪽은 눈으로 구별되는 가장 가까운 비즈로 옮긴다(멀어도 uniqueMaxDE까지).
  const big = major.map((_, k) => k).filter((k) => count.get(major[k].v)! >= PIXEL_DEFAULTS.uniqueShare * total)
    .sort((x, y) => count.get(major[y].v)! - count.get(major[x].v)!)
  const distinct = (x: number, y: number) => src[x][y] >= PIXEL_DEFAULTS.uniqueSrcDE && Math.abs(major[x].lab[0] - major[y].lab[0]) >= PIXEL_DEFAULTS.uniqueMinDL
  for (let n = 1; n < big.length; n++) {
    const k = big[n]
    const clash = big.slice(0, n).filter((e) => distinct(k, e) && assign.get(major[e].v) === assign.get(major[k].v))
    if (!clash.length) continue
    const taken = new Set(big.slice(0, n).filter((e) => distinct(k, e)).map((e) => assign.get(major[e].v)!))
    const partner = assign.get(major[clash[0]].v)!
    let alt = -1
    let altD = Infinity
    palette.forEach((c, i) => {
      if (taken.has(i) || chroma(c.lab) > chroma(major[k].lab) + PIXEL_DEFAULTS.uniqueMaxDC || de(i, partner) < PIXEL_DEFAULTS.uniqueSepDE) return
      const d = deltaE2000(major[k].lab, c.lab)
      if (d <= PIXEL_DEFAULTS.uniqueMaxDE && d < altD) { altD = d; alt = i }
    })
    if (alt >= 0) { assign.set(major[k].v, alt); changed = true }
  }
  if (!changed) return idx
  const out = new Int16Array(idx.length)
  for (let i = 0; i < idx.length; i++) out[i] = cells[i] === EMPTY || idx[i] === EMPTY ? idx[i] : assign.get(cells[i])!
  return out
}

/** 팔레트 위치별 개수. */
export function countColors(idx: Int16Array, paletteSize: number): Int32Array {
  const counts = new Int32Array(paletteSize)
  for (let i = 0; i < idx.length; i++) if (idx[i] !== EMPTY) counts[idx[i]]++
  return counts
}

// ───────────────────────── 색 수 줄이기 ─────────────────────────

/**
 * 쓰인 색이 maxColors를 넘으면, 가장 적게 쓰인 색을 남은 색 중 가장 가까운(CIEDE2000) 색으로 합치기를 반복.
 * minCount를 주면 그보다 적게 쓰인 색도 합친다(최대 색 수 '자동'에서 1~2알짜리 색 정리용).
 * 동점은 팔레트 뒤쪽 색을 먼저 합친다(결과가 늘 같게).
 */
export function reduceColors(idx: Int16Array, palette: readonly LabColor[], maxColors: number, minCount = 0, keep?: ReadonlySet<number>): Int16Array {
  const counts = countColors(idx, palette.length)
  const alive = new Set<number>()
  counts.forEach((n, i) => { if (n > 0) alive.add(i) })
  const remap = new Int16Array(palette.length).map((_, i) => i)

  const leastUsed = () => {
    let worst = -1
    for (const i of alive) {
      if (keep?.has(i)) continue
      if (worst < 0 || counts[i] < counts[worst] || (counts[i] === counts[worst] && i > worst)) worst = i
    }
    return worst
  }
  while (alive.size > 1) {
    const worst = leastUsed()
    if (worst < 0) break
    if (alive.size <= maxColors && counts[worst] >= minCount) break
    alive.delete(worst)
    let target = -1, best = Infinity
    for (const j of alive) {
      const d = deltaE2000(palette[worst].lab, palette[j].lab)
      if (d < best) { best = d; target = j }
    }
    counts[target] += counts[worst]
    counts[worst] = 0
    for (let k = 0; k < remap.length; k++) if (remap[k] === worst) remap[k] = target
  }
  const out = new Int16Array(idx.length)
  for (let i = 0; i < idx.length; i++) out[i] = idx[i] === EMPTY ? EMPTY : remap[idx[i]]
  return out
}

/** 작은 눈(3·4칸) 반짝임 자리: 원본 반짝임 방향 + 치우침(가운데 반짝임은 위·왼쪽으로). small3 = 3칸 눈에서 변 가운데(edge)/모서리(corner) */
export const EYE_SHINE: { small3: 'edge' | 'corner'; biasX: number; biasY: number } = { small3: 'corner', biasX: -0.05, biasY: -0.08 }

/** 픽셀 정리 설정값(시험 그림 52칸 비교로 정함, 2026-12-02) */
export const PIXEL_DEFAULTS = {
  /** 선 가장자리 중간색 픽셀을 찾는 반경(픽셀) */
  mixedRadius: 2,
  /** 선 색과 밝은 색 사이 섞인 비율이 이보다 밝은 쪽에 가까우면 밝은 색으로 본다 */
  mixedEnd: 0.12,
  /** 두 색을 잇는 선에서 이만큼(RGB 거리) 안쪽이면 섞인 색 */
  mixedTol: 28,
  /** 칸의 이 비율 이상이 어두운 픽셀이면 윤곽선 색을 고른다 */
  outlineShare: 0.3,
  /** 윤곽선으로 볼 어두운 픽셀 기준(Lab 밝기). 짙은 회색 머리(L≈25)는 윤곽선이 아니라 면으로 본다 */
  darkL: 15,
  /** 윤곽선 기준 찾기: 가장 어두운 이 비율 픽셀의 밝기를 선 색으로 본다 */
  darkPercentile: 0.01,
  /** 윤곽선 기준 찾기: 선 색 밝기에 이만큼 더한 데까지 선으로 본다(번진 가장자리 포함) */
  darkMargin: 14,
  /** 윤곽선 기준 상한 */
  darkLMax: 40,
  /** 선 살리기: 칸의 이 비율 이상이 어두우면 어두운 면으로 본다 */
  lineThickShare: 0.5,
  /** 선 살리기: 면 색은 칸 가운데 이 비율 영역에 가중치 */
  lineInnerFrac: 0.6,
  /** 선 살리기: 선 가운데 줄 픽셀이 칸 한 변의 이 배수 이상 지나가면 선 칸 */
  lineRidgeFrac: 0.3,
  /** 선 살리기: 반폭이 칸의 이 배수보다 두꺼우면 선이 아니라 면 */
  lineMaxHalfWidth: 0.75,
  /** 선 색 맞추기: 대표 선 색과 이보다 가까운(ΔE00) 선 칸은 대표 선 색으로 */
  lineSnapDE: 15,
  /** 그림에 맞는 크기를 잴 때 선으로 보는 밝기 폭(darkL 위로) */
  strokeMeasureL: 15,
  /** 굵은 선 가늘게 할 때 어두운 픽셀이 이 비율 미만인 칸만 뺀다 */
  lineThinMaxDark: 0.35,
  /** 약한 선 칸: 선 가운데 줄 픽셀이 칸 크기의 이 비율 이상이고 */
  lineWeakFrac: 0.15,
  /** 어두운 픽셀이 이 비율 이상이며 선 칸 바로 옆이면 선으로 잇는다 */
  lineWeakDark: 0.2,
  /** 칸 색은 칸 가운데 이 비율 영역에서 고른다 */
  innerFrac: 0.5,
  /** 이보다 가까운 색(ΔE00)끼리 합친다 */
  mergeDE: 6,
  /** 밝기 차이가 이 이상이면 합치지 않는다(흰색·연회색처럼 비즈로는 구별되는 색 보호) */
  mergeMaxDL: 4,
  /** 대비 지키기: 큰 색(전체 칸의 이 비율 이상)끼리만 본다 */
  distinctShare: 0.01,
  /** 대비 지키기: 원래 이만큼(ΔE00) 이상 다른 색끼리만 본다 */
  distinctSrcDE: 15,
  /** 대비 지키기: 가장 가까운 색보다 이만큼(ΔE00)까지 먼 색은 '거의 같은 후보'로 본다 */
  distinctTieDE: 2,
  /** 구별 지키기: 원래 이만큼(ΔE00) 이상 다른 큰 색끼리는 같은 비즈로 합치지 않는다 */
  /** 구별 지키기: 칸의 이 비율 이상인 큰 색만 */
  uniqueShare: 0.03,
  uniqueSrcDE: 3,
  /** 구별 지키기: 대신 고를 비즈는 원래 색과 이 거리(ΔE00) 안에서만 */
  uniqueMaxDE: 12,
  /** 구별 지키기: 새 비즈는 짝 비즈와 이만큼(ΔE00) 이상 달라야 한다 */
  uniqueSepDE: 8,
  /** 구별 지키기: 밝기가 이만큼(L) 이상 다른 색끼리만(검정의 번진 픽셀끼리는 건드리지 않음) */
  uniqueMinDL: 4,
  /** 구별 지키기: 새 비즈가 원래 색보다 이만큼 넘게 더 진한 색이면 안 된다(회색이 파랑으로 가지 않게) */
  uniqueMaxDC: 6,
  /** 눈·점 고르게: 이 칸 수보다 큰 덩어리는 점으로 보지 않는다 */
  dotMaxCells: 3.5,
  /** 한 가지 색 반짝임이 든 눈은 이 칸 수까지 점으로 */
  dotMaxCellsHole: 6,
  /** 반짝임으로 볼 구멍 속 한 색 비율 */
  dotHoleUniform: 0.5,
  /** 반짝임 색과 같은 색으로 볼 거리(ΔE76) */
  dotShineDE: 12,
  /** 두 눈 높이 차가 이 칸 수 이하면 같은 높이(일자)로 맞춘다 */
  eyeLevelCells: 0.8,
  /** 이보다 작은(칸 대비) 점은 아예 점으로 보지 않는다. 그 사이 크기는 짝 점이 있을 때만 1칸 */
  dotPairMin: 0.3,
  /** 눈·점 고르게: 지름이 칸의 이 배수보다 작은 점은 지운다 */
  dotMinCells: 0.75,
  /** 눈·점 고르게: 구멍(반짝임)이 이 비율 이상이면 반짝임 칸 1개를 남긴다 */
  dotHoleShare: 0.08,
  /** 4칸 이상 눈에서 두 번째 반짝임 칸을 둘 최소 구멍 비율(칸 넓이 대비) */
  dotHoleCell: 0.3,
  /** 눈 둘레 띄우기: 눈 옆 칸에 다른 선 픽셀이 이 비율 미만이면 바탕색으로 */
  dotRingShare: 0.4,
  /** 이 비율 안으로 지름이 비슷한 점은 같은 칸 수로 */
  dotSameDiam: 0.2,
  /** 볼 빗금으로 볼 짧은 선의 최대 길이(칸 수) */
  dotHatchCells: 2.6,
  /** 큰 칸 수로 뽑을 때도 볼 빗금으로 볼 길이(그림 긴 변 대비) */
  dotHatchFrac: 0.05,
  /** 볼 빗금: 평균 굵기가 길이의 이 배수 이하면 가는 선(칸 크기와 상관없이) */
  dotHatchThin: 0.35,
  /** 볼 빗금 주변이 이만큼 붉어야(Lab a*) 분홍 볼로 본다 */
  dotHatchA: 12,
  /** 볼 빗금 둘레에서 분홍 픽셀이 이 비율 이상이면 볼로 본다 */
  dotHatchShare: 0.35,
  /** 점 가장자리 번짐으로 보는 밝기 폭(darkL 위로) */
  dotEdgeL: 25,
  /** 다수결 정리에서 이보다 가까운 색만 바꾼다(윤곽선·눈 보호) */
  majorityDE: 20,
} as const

/** 비슷한 색 합치기: 쓰인 색끼리 ΔE00 < maxDE(밝기 차 < maxDL)이면 적게 쓰인 쪽을 많이 쓰인 쪽으로. 그러데이션 얼룩을 평평하게. */
export function mergeSimilarColors(idx: Int16Array, palette: readonly LabColor[], maxDE: number, maxDL: number): Int16Array {
  const counts = countColors(idx, palette.length)
  const used: number[] = []
  counts.forEach((n, i) => { if (n > 0) used.push(i) })
  used.sort((a, b) => counts[b] - counts[a] || a - b)
  const map = new Int16Array(palette.length).map((_, i) => i)
  const kept: number[] = []
  for (const u of used) {
    const t = kept.find(
      (k) => Math.abs(palette[u].lab[0] - palette[k].lab[0]) < maxDL && deltaE2000(palette[u].lab, palette[k].lab) < maxDE,
    )
    if (t === undefined) kept.push(u)
    else map[u] = t
  }
  const out = new Int16Array(idx.length)
  for (let i = 0; i < idx.length; i++) out[i] = idx[i] === EMPTY ? EMPTY : map[idx[i]]
  return out
}

/** 다수결 정리: 상하좌우 중 3칸 이상이 같은 다른 색이고 그 색과 ΔE00 < maxDE면 그 색으로(한 번에, 원본 기준). 들쭉날쭉한 경계를 매끈하게. */
export function smoothMajority(idx: Int16Array, cols: number, rows: number, palette: readonly LabColor[], maxDE: number): Int16Array {
  const out = new Int16Array(idx)
  const tally = new Map<number, number>()
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = idx[r * cols + c]
      if (v === EMPTY) continue
      tally.clear()
      if (r > 0) bump(tally, idx[(r - 1) * cols + c], v)
      if (r < rows - 1) bump(tally, idx[(r + 1) * cols + c], v)
      if (c > 0) bump(tally, idx[r * cols + c - 1], v)
      if (c < cols - 1) bump(tally, idx[r * cols + c + 1], v)
      for (const [k, n] of tally) if (n >= 3 && deltaE2000(palette[v].lab, palette[k].lab) < maxDE) out[r * cols + c] = k
    }
  }
  return out
}
function bump(t: Map<number, number>, nv: number, self: number) {
  if (nv !== EMPTY && nv !== self) t.set(nv, (t.get(nv) ?? 0) + 1)
}

// ───────────────────────── 외톨이 정리 ─────────────────────────

export interface LoneCell {
  row: number
  col: number
  /** 팔레트 위치 */
  color: number
}

/** 8방향 이웃 중 같은 색이 하나도 없는 칸 = 외톨이(꽂기도 어렵고, 다리면 혼자 떨어지기 쉽다). */
export function findLoneCells(idx: Int16Array, cols: number, rows: number): LoneCell[] {
  const out: LoneCell[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = idx[r * cols + c]
      if (v === EMPTY) continue
      let same = false
      for (let dr = -1; dr <= 1 && !same; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue
          const rr = r + dr, cc = c + dc
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
          if (idx[rr * cols + cc] === v) { same = true; break }
        }
      }
      if (!same) out.push({ row: r, col: c, color: v })
    }
  }
  return out
}

/**
 * 외톨이 칸을 상하좌우 이웃 중 가장 많은 색으로 바꾼다. 한 번에(원본 기준) 처리한다.
 * - 대각선 이웃에 같은 색이 있으면 외톨이가 아니다(대각선 윤곽선이 끊기지 않게).
 * - 바꿀 색과 CIEDE2000 거리가 keepContrast를 넘으면 남긴다(눈·점처럼 일부러 찍은 칸 보호). 남긴 칸은 '손볼 곳'으로 돌려준다.
 */
export function cleanLoneCells(
  idx: Int16Array,
  cols: number,
  rows: number,
  palette: readonly LabColor[],
  keepContrast: number,
): { cells: Int16Array; changed: number; kept: LoneCell[] } {
  const out = new Int16Array(idx)
  const kept: LoneCell[] = []
  let changed = 0
  for (const lone of findLoneCells(idx, cols, rows)) {
    const { row: r, col: c, color: v } = lone
    const tally = new Map<number, number>()
    const neigh: Array<[number, number]> = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]
    for (const [rr, cc] of neigh) {
      if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
      const nv = idx[rr * cols + cc]
      if (nv !== EMPTY) tally.set(nv, (tally.get(nv) ?? 0) + 1)
    }
    let target = -1, most = 0
    for (const [k, n] of tally) if (n > most || (n === most && k < target)) { most = n; target = k }
    if (target < 0 || deltaE2000(palette[v].lab, palette[target].lab) > keepContrast) {
      kept.push(lone)
      continue
    }
    out[r * cols + c] = target
    changed++
  }
  return { cells: out, changed, kept }
}

// ───────────────────────── 한 번에 ─────────────────────────

export interface PatternOptions {
  /** 긴 변 칸 수 */
  longSide: number
  /** 최대 색 수. 0 = 자동(제한 없음, autoMinCount 미만 색만 합침) */
  maxColors: number
  cleanLone: boolean
  removeBg: boolean
  /** 배경 허용 범위(CIEDE2000) */
  bgTolerance: number
  /** 흰 스티커 테두리 지우기 */
  removeRim: boolean
  /** 판 맞춤: 0이 아니면 결과를 이 칸 수의 정사각형 판으로 만들고, 그림은 가운데에 사방 BOARD_MARGIN칸 여백을 두고 넣는다 */
  boardFit?: number
  /** 판 맞춤일 때 그림 비율을 무시하고 안쪽(판 − 사방 여백)을 가로·세로 모두 꽉 채운다 */
  fillBoard?: boolean
  /** 그림에 맞춤: longSide 대신 윤곽선 굵기가 비즈 한 칸이 되는 크기(suggestLongSide)로 */
  autoFit?: boolean
  /** 칸 색 정하기: average=영역 평균(사진에 유리), dominant=최다 색(그림의 회색 번짐 방지) */
  sampling: 'average' | 'dominant'
  /** 키링 모드: 있으면 longSide는 테두리·고리까지 포함한 전체 긴 변. 판 맞춤·그림에 맞춤은 쓰지 않는다 */
  /** 스타일: 윤곽선 색 번호(null = 원본대로), 윤곽 안쪽 그림자 */
  style?: { outline: string | null; shade: boolean }
  /** 그림자 정리: 그대로 / 연하게 / 없애기(없으면 그대로) */
  shadow?: 'keep' | 'soft' | 'remove'
  keyring?: {
    /** 테두리 색 번호(없으면 테두리 없음) */
    border: string | null
    hook: boolean
    /** 고리를 자동 자리에서 좌우로 옮긴 칸 수 */
    hookShift: number
  }
}

/** 설정값 */
export const PATTERN_DEFAULTS = {
  /** '자동'일 때 이보다 적게 쓰인 색은 가까운 색으로 합친다 */
  autoMinCount: 3,
  /** 외톨이라도 주변과 이만큼 다르면(눈·점) 남긴다 */
  keepContrast: 25,
} as const

export interface PatternResult {
  cols: number
  rows: number
  /** 칸마다 팔레트 위치(EMPTY=빈칸) */
  cells: Int16Array
  /** 팔레트 위치별 개수 */
  counts: Int32Array
  total: number
  /** 외톨이 정리로 바꾼 칸 수 */
  cleaned: number
  /** 남은 외톨이(손볼 곳) */
  lone: LoneCell[]
}

/** 이미 칸 평균색으로 줄인 cells(EMPTY 포함)로 한 팔레트용 도안을 만든다. */
/**
 * protect: 지키는 칸 색(눈 반짝임). 이 색 칸은 색 수 줄이기·비슷한 색 합치기·외톨이 정리에서 빠지고 처음 맞춘 비즈를 그대로 쓴다.
 * 반짝임은 한두 알뿐이라 가장 적게 쓰인 색으로 먼저 합쳐져 얼굴색이 되기 쉽다(키링 최대 12색에서 눈 반짝임이 사라지던 원인)
 */
export function buildPattern(cells: Int32Array, cols: number, rows: number, palette: readonly LabColor[], opts: Pick<PatternOptions, 'maxColors' | 'cleanLone'>, protect?: ReadonlySet<number>): PatternResult {
  let idx = matchCells(cells, palette)
  if (opts.cleanLone) idx = keepContrast(cells, idx, palette)
  const kept: Array<[number, number]> = []
  if (protect?.size) for (let i = 0; i < cells.length; i++) if (cells[i] !== EMPTY && protect.has(cells[i])) kept.push([i, idx[i]])
  const keep = new Set(kept.map(([, v]) => v))
  if (opts.cleanLone) idx = mergeSimilarColors(idx, palette, PIXEL_DEFAULTS.mergeDE, PIXEL_DEFAULTS.mergeMaxDL)
  // 합치기로 사라진 지킬 색도 한 자리를 차지하게 최대 색 수에서 뺀다
  let lost = 0
  if (keep.size) { const c = countColors(idx, palette.length); for (const v of keep) if (!c[v]) lost++ }
  idx = opts.maxColors > 0
    ? reduceColors(idx, palette, Math.max(1, opts.maxColors - lost), 0, keep)
    : reduceColors(idx, palette, Infinity, PATTERN_DEFAULTS.autoMinCount, keep)
  let cleaned = 0
  let lone: LoneCell[]
  if (opts.cleanLone) {
    idx = smoothMajority(idx, cols, rows, palette, PIXEL_DEFAULTS.majorityDE)
    const res = cleanLoneCells(idx, cols, rows, palette, PATTERN_DEFAULTS.keepContrast)
    idx = res.cells
    cleaned = res.changed
    for (const [i, v] of kept) idx[i] = v
    lone = findLoneCells(idx, cols, rows)
  } else {
    lone = findLoneCells(idx, cols, rows)
  }
  const counts = countColors(idx, palette.length)
  let total = 0
  counts.forEach((n) => { total += n })
  return { cols, rows, cells: idx, counts, total, cleaned, lone }
}

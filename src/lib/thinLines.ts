/**
 * 짧고 가는 선(입·감은 눈·눈썹·움직임 표시)을 1칸 굵기 비즈 선으로 다시 그린다.
 *
 * 칸보다 가는 선이 칸 경계를 비스듬히 지나면 칸마다 '선이 지나감'으로 잡혀 2칸 굵기 덩어리가 된다
 * (ω 입이 T자, 감은 눈이 짝짝이, 곡선 두 줄이 2×2 덩어리). 선의 가운데 줄(뼈대)을 구해
 * 가로로 누운 곳은 칸 열마다, 세로로 선 곳은 칸 행마다 한 칸만 골라 픽셀아트처럼 그린다.
 * 큰 윤곽선(몸 테두리·머리카락)은 크기 제한으로 건드리지 않는다. 동그란 점(눈)은 normalizeDots가 맡는다.
 */
import { rgbToLab } from './color'
import { EMPTY, OPAQUE_ALPHA, PIXEL_DEFAULTS, unpackRgb, type EyeBox, type RgbaImage } from './pattern'

export const THIN_LINE = {
  /** 이 칸 수(긴 쪽)보다 긴 선은 다시 그리지 않는다(윤곽선·머리카락) */
  maxCells: 8,
  /** 이보다 짧은 선(칸 수)은 그대로 둔다 */
  minCells: 0.8,
  /** 평균 굵기가 칸의 이 배수 이하인 선만 */
  maxWidth: 1.0,
  /** 다른 어두운 픽셀이 칸의 이 비율 이상이면 그 칸은 건드리지 않는다(다른 선·눈과 겹친 칸) */
  otherShare: 0.15,
  /** 선을 가로지르는 토막이 선 굵기의 이 배수 이하일 때만 칸을 고른다(선을 따라 길게 잘린 토막은 뺀다) */
  runCut: 1.6,
  /** 이 칸 수(가로) 이하인 입만 특징을 살려 다시 그린다 */
  mouthMaxCells: 5.5,
  /** 입 윗선의 오르내림을 셀 때 이만큼(칸 높이 대비) 넘게 움직여야 꺾임으로 본다 */
  mouthTurn: 0.25,
  /** 도안 긴 변이 이 칸 수 이상이면 볼 빗금을 1칸 선으로 남긴다 */
  hatchKeep: 40,
  /** 두 볼 빗금 무리 사이가 이 칸 수 이상 떨어져야 왼쪽·오른쪽 볼로 본다 */
  cheekGap: 4,
  /** 두 볼 빗금 높이 차가 이 칸 수 이하일 때만 같게 맞춘다 */
  cheekRows: 2,
  /** 볼 자리(분홍 칸)를 빗금 둘레 이 칸 수까지 찾는다 */
  cheekReach: 4,
  /** 칸 줄이기에서 사라진 선은 이 칸 수 이상 길 때만 다시 그린다 */
  lostMin: 1.2,
  /** 볼 빗금 옆 이 칸 수 안의 선은 같은 빗금 무리 */
  hatchNear: 1.5,
  /** 그 선 길이가 빗금 길이의 이 배수 이하일 때만 */
  hatchLike: 1.5,
  /** 이 칸 수 이상 긴 선은 적어도 2칸 */
  twoCells: 1.5,
  /** 좌우 짝: 크기 차가 이 비율 이하 */
  pairSize: 0.3,
  /** 좌우 짝: 높이 차가 이 칸 수 이하 */
  pairRows: 1.5,
  /** 좌우 짝: 모양이 이만큼(겹침 비율) 같거나 거울 모양 */
  pairIoU: 0.3,
}

/**
 * protect를 주면 다시 그린 선 칸은 선 색과 거의 같은(파랑 1 차이) 표시 색으로 칠하고 그 색을 protect에 넣는다.
 * 도안 만들기에서 외톨이 정리가 모서리로만 이어진 1칸 선을 지우지 않게 지키는 용도(같은 비즈로 맞춰진다)
 */
/**
 * 입 윗선(열마다 가장 위 선 픽셀)의 오르내림으로 끝·볼록(위)과 골(아래)을 찾아
 * 위 칸 줄에 끝·볼록, 그 아래 줄에 골을 두는 ω/v 픽셀 모양을 만든다. 오르내림이 없으면(가로선) null
 */
function mouthShape(px: number[], x0: number, x1: number, w: number, cw: number, ch: number, cols: number, rows: number):
  { cells: Set<number>; valleyRow: number; turns: Array<{ x: number; col: number }> } | null {
  const n = x1 - x0 + 1
  const top = new Array<number>(n).fill(Infinity)
  for (const i of px) { const x = i % w, y = (i - x) / w; if (y < top[x - x0]) top[x - x0] = y }
  const k = Math.max(1, Math.round(Math.min(cw, ch) / 4))
  const sm = top.map((_, i) => {
    let t = 0, c = 0
    for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j++) if (top[j] < Infinity) { t += top[j]; c++ }
    return c ? t / c : Infinity
  })
  // 지그재그(문턱 이상 움직여야 꺾임)로 위(작은 y)·아래 꺾임점 찾기
  const p = THIN_LINE.mouthTurn * ch
  const ext: Array<{ i: number; up: boolean }> = []
  let mode: 0 | 1 | -1 = 0 // 1 = 위로 가는 중(작아지는 y), -1 = 아래로
  let ci = 0
  for (let i = 1; i < n; i++) {
    if (mode === 0) {
      if (sm[i] < sm[ci] - p) { ext.push({ i: ci, up: false }); mode = 1; ci = i }
      else if (sm[i] > sm[ci] + p) { ext.push({ i: ci, up: true }); mode = -1; ci = i }
      else if ((sm[0] <= sm[ci] && sm[i] < sm[ci]) || (sm[0] > sm[ci] && sm[i] > sm[ci])) { /* 아직 방향 없음 */ }
      continue
    }
    if (mode === 1) {
      if (sm[i] < sm[ci]) ci = i
      else if (sm[i] > sm[ci] + p) { ext.push({ i: ci, up: true }); mode = -1; ci = i }
    } else {
      if (sm[i] > sm[ci]) ci = i
      else if (sm[i] < sm[ci] - p) { ext.push({ i: ci, up: false }); mode = 1; ci = i }
    }
  }
  if (mode !== 0) ext.push({ i: mode === 1 ? ci : ci, up: mode === 1 })
  const ups = ext.filter((e) => e.up), downs = ext.filter((e) => !e.up)
  if (ups.length < 2 || downs.length < 1) return null
  const sw = 0.5 * Math.min(cw, ch)
  const upY = ups.reduce((t, e) => t + sm[e.i], 0) / ups.length + sw
  const peakRow = Math.min(rows - 2, Math.floor(upY / ch))
  const valleyRow = peakRow + 1
  const cells = new Set<number>()
  let prevCol = -1, prevRow = -1
  const turns: Array<{ x: number; col: number }> = []
  for (const [ei, e] of ext.entries()) {
    let c = Math.min(cols - 1, Math.floor((x0 + e.i + 0.5) / cw))
    if (c <= prevCol) c = Math.min(cols - 1, prevCol + 1)
    const r = e.up ? peakRow : valleyRow
    // 사이가 벌어지면 골 줄로 메운다(‿ 모양 바닥)
    if (prevCol >= 0) for (let cc = prevCol + 1; cc < c; cc++) cells.add(valleyRow * cols + cc)
    cells.add(r * cols + c)
    // 양끝이 아닌 꺾임(가운데 볼록·골짜기): 꼬리가 어디서 내려오는지 맞출 때 쓴다
    if (ei > 0 && ei < ext.length - 1) turns.push({ x: x0 + e.i + 0.5, col: c })
    prevCol = c
    prevRow = r
  }
  void prevRow
  return { cells, valleyRow, turns }
}

export function redrawThinLines(img: RgbaImage, cells: Int32Array, cols: number, rows: number, darkL: number, protect?: Set<number>,
  opt: { eyes?: readonly EyeBox[]; joinCorners?: boolean; redrawMouth?: boolean } = {},
): Int32Array {
  const { width: w, height: h, data } = img
  const cw = w / cols, ch = h / rows, cell = Math.min(cw, ch)
  const dark = new Uint8Array(w * h)
  const cache = new Map<number, number>()
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    if (data[p + 3] < OPAQUE_ALPHA) continue
    const key = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
    let d = cache.get(key)
    if (d === undefined) {
      const l = rgbToLab([data[p], data[p + 1], data[p + 2]])[0]
      d = l < darkL ? 1 : l < darkL + PIXEL_DEFAULTS.dotEdgeL ? 2 : 0
      cache.set(key, d)
    }
    dark[i] = d
  }
  const isDarkCell = (v: number) => v !== EMPTY && rgbToLab(unpackRgb(v))[0] < darkL + PIXEL_DEFAULTS.dotEdgeL
  const out = cells.slice()
  interface Item { cid: number; px: number[]; x0: number; y0: number; x1: number; y1: number; own: number[]; pick: Set<number>; color: number; free?: boolean; hatch?: boolean }
  const items: Item[] = []
  /** 볼 빗금 하나하나(원본 기준 가운데·길이 칸 수) */
  const marks: Array<{ cx: number; cy: number; len: number; own: number[] }> = []
  /** 볼 빗금으로 본 선(남기든 지우든)의 원본 네모 */
  const hatchBox: Array<{ x0: number; y0: number; x1: number; y1: number; len: number }> = []
  const label = new Int32Array(w * h).fill(-1)
  const st: number[] = []
  let id = 0
  // 그림 전체의 선 색(가장 많은 아주 어두운 픽셀 색): 흐리게 그려진 선을 다시 그릴 때 쓴다
  let inkColor = -1
  /** 1단계에서 너무 짧아 버린 진한 조각 */
  const tiny = new Set<number>()
  {
    const hist = new Map<number, number>()
    let bn = 0
    for (let i = 0; i < w * h; i++) if (dark[i] === 1) {
      const v = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]
      const n = (hist.get(v) ?? 0) + 1
      hist.set(v, n)
      if (n > bn) { bn = n; inkColor = v }
    }
  }
  // 1단계: 아주 어두운 픽셀(선)로 이어진 덩어리. 2단계: 선 가장자리 정도로만 어두운 픽셀만으로 된 따로 떨어진 덩어리
  // (칸보다 가늘어 흐리게 그려진 움직임 선 한 줄 등. 진한 선에 붙은 번짐은 빼고)
  for (const phase of [1, 2] as const) for (let s0 = 0; s0 < w * h; s0++) {
    if (dark[s0] !== phase || label[s0] >= 0) continue
    // 8방향으로 이어진 선 덩어리
    const px: number[] = []
    let x0 = w, y0 = h, x1 = -1, y1 = -1
    let touchInk = false
    label[s0] = id
    st.push(s0)
    while (st.length) {
      const i = st.pop()!
      px.push(i)
      const x = i % w, y = (i - x) / w
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy
        if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (phase === 1) {
          if (dark[j] === 1 && label[j] < 0) { label[j] = id; st.push(j) }
          continue
        }
        // 2단계: 너무 짧아 버린 진한 조각은 같은 흐린 선의 일부로 넣고, 그 밖의 진한 선에 닿으면 번짐으로 본다
        if (dark[j] === 1 && label[j] !== id && !tiny.has(label[j])) touchInk = true
        if ((dark[j] === 2 && label[j] < 0) || (dark[j] === 1 && tiny.has(label[j]))) { label[j] = id; st.push(j) }
      }
    }
    const cid = id++
    const faint = phase === 2
    if (faint && (touchInk || inkColor < 0)) continue
    if (faint) {
      // 흐린 선은 그림 바깥(둘레 픽셀 절반 이상이 투명)에 홀로 있는 것만: 움직임 표시 선. 그림 안의 흐린 무늬·질감은 빼고
      let tr = 0, all = 0
      for (let y = Math.max(0, y0 - 2); y <= Math.min(h - 1, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(w - 1, x1 + 2); x++) {
        const k = y * w + x
        if (label[k] === cid || dark[k]) continue
        all++
        if (data[k * 4 + 3] < OPAQUE_ALPHA) tr++
      }
      if (!all || tr * 2 < all) continue
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    const longC = Math.max(bw / cw, bh / ch)
    if (longC < THIN_LINE.minCells && !faint) tiny.add(cid)
    if (longC > THIN_LINE.maxCells || longC < THIN_LINE.minCells) continue
    // 동그랗게 꽉 찬 덩어리는 점(눈)
    // 구멍(반짝임)까지 채운 넓이로 본다: 반짝임 든 눈은 고리 모양이라 픽셀만 세면 선처럼 보인다
    if (Math.max(bw, bh) <= 1.6 * Math.min(bw, bh)) {
      const outside = new Uint8Array(bw * bh)
      const q: number[] = []
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
        if (yy && yy < bh - 1 && xx && xx < bw - 1) continue
        if (label[(y0 + yy) * w + x0 + xx] !== cid) { outside[yy * bw + xx] = 1; q.push(yy * bw + xx) }
      }
      while (q.length) {
        const t = q.pop()!, xx = t % bw, yy = (t - xx) / bw
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = xx + dx, ny = yy + dy
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue
          const u = ny * bw + nx
          if (outside[u] || label[(y0 + ny) * w + x0 + nx] === cid) continue
          outside[u] = 1
          q.push(u)
        }
      }
      let out0 = 0
      for (let k = 0; k < outside.length; k++) out0 += outside[k]
      if (bw * bh - out0 >= 0.5 * bw * bh) continue
    }
    // 분홍 볼 위 빗금
    let hatch = false
    {
      const pad = Math.max(1, Math.round(0.4 * cell))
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
        // 작은 도안에선 빗금을 지운 채 둔다. 큰 도안(긴 변 hatchKeep칸 이상)은 1칸 대각선 빗금으로 다시 그린다(손도안처럼)
        hatchBox.push({ x0, y0, x1, y1, len: longC })
        if (Math.max(cols, rows) < THIN_LINE.hatchKeep) continue
        hatch = true
        marks.push({ cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2, len: longC, own: [] })
      }
    }
    // 선 굵기: 칸 열·행 가운데 줄이 선을 가로지르는 토막 길이의 중앙값
    const runs: Array<[number, number, number]> = [] // [가운데 x, 가운데 y, 길이]
    const inComp = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === cid
    for (let c = Math.floor(x0 / cw); c * cw <= x1; c++) {
      const x = Math.floor((c + 0.5) * cw)
      if (x < x0 || x > x1) continue
      for (let y = y0; y <= y1; y++) {
        if (!inComp(x, y)) continue
        let e = y
        while (inComp(x, e + 1)) e++
        runs.push([x + 0.5, (y + e + 1) / 2, e - y + 1])
        y = e
      }
    }
    for (let r = Math.floor(y0 / ch); r * ch <= y1; r++) {
      const y = Math.floor((r + 0.5) * ch)
      if (y < y0 || y > y1) continue
      for (let x = x0; x <= x1; x++) {
        if (!inComp(x, y)) continue
        let e = x
        while (inComp(e + 1, y)) e++
        runs.push([(x + e + 1) / 2, y + 0.5, e - x + 1])
        x = e
      }
    }
    if (!runs.length) continue
    const lens = runs.map((r) => r[2]).sort((p, q) => p - q)
    const width = lens[Math.floor(lens.length / 2)]
    if (width > THIN_LINE.maxWidth * cell) continue
    // 지금 도안에서 이 선이 차지한 칸(선 픽셀이 들고, 다른 어두운 픽셀은 적은 어두운 칸)
    const ca = Math.floor(x0 / cw), cb = Math.min(cols - 1, Math.floor(x1 / cw))
    const ra = Math.floor(y0 / ch), rb = Math.min(rows - 1, Math.floor(y1 / ch))
    const own: number[] = []
    let mineCells = 0
    // 선 둘레 1칸까지: 선 가장자리 번짐 픽셀만으로 어두워진 칸도 이 선의 칸이다(남기면 선 길이가 짝짝이)
    for (let r = Math.max(0, ra - 1); r <= Math.min(rows - 1, rb + 1); r++) for (let c = Math.max(0, ca - 1); c <= Math.min(cols - 1, cb + 1); c++) {
      const ci = r * cols + c
      if (!isDarkCell(out[ci])) continue
      const yy0 = Math.floor(r * ch), yy1 = Math.min(h, Math.floor((r + 1) * ch)), xx0 = Math.floor(c * cw), xx1 = Math.min(w, Math.floor((c + 1) * cw))
      let mine = 0, other = 0, edge = 0, edgeMine = 0
      for (let y = yy0; y < yy1; y++) for (let x = xx0; x < xx1; x++) {
        const k = y * w + x
        if (dark[k] === 2) {
          edge++
          // 이 선에 바로 붙은 번짐 픽셀
          for (const j of [k - 1, k + 1, k - w, k + w]) if (j >= 0 && j < w * h && label[j] === cid) { edgeMine++; break }
          continue
        }
        if (dark[k] !== 1) continue
        if (label[k] === cid) mine++
        else other++
      }
      const area = (yy1 - yy0) * (xx1 - xx0)
      if (other >= THIN_LINE.otherShare * area) continue
      if (mine > 0) mineCells++
      if (mine > 0 || (edgeMine > 0 && edge < 0.5 * area)) own.push(ci)
    }
    // 볼 빗금처럼 이미 지워진 선은 다시 그리지 않는다
    // 칸 줄이기에서 통째로 사라진 짧은 선(나란한 움직임 선의 한 줄 등)도 칸 길이 lostMin 이상이면 다시 그린다(줄 수를 지킨다)
    const lost = (!mineCells || faint) && !hatch
    if (lost && longC < THIN_LINE.lostMin) continue
    // 선 색: 지금 이 선 칸들의 최다 색
    const ch0 = new Map<number, number>()
    for (const ci of own) ch0.set(out[ci], (ch0.get(out[ci]) ?? 0) + 1)
    let color = own.length ? out[own[0]] : EMPTY, cn = 0
    if (!own.length) {
      // 지워진 빗금: 선 픽셀 평균 색
      let r = 0, g = 0, b = 0
      for (const i of px) { r += data[i * 4]; g += data[i * 4 + 1]; b += data[i * 4 + 2] }
      color = (Math.round(r / px.length) << 16) | (Math.round(g / px.length) << 8) | Math.round(b / px.length)
    }
    for (const [v, n] of ch0) if (n > cn) { cn = n; color = v }
    if (faint) color = inkColor
    // 칸 열 가운데 세로줄과 칸 행 가운데 가로줄로 선을 잘라, 선을 가로지르는 짧은 토막(굵기의 runCut배 이하)의
    // 가운데가 든 칸을 고른다. 누운 선은 열마다, 선 선은 행마다 한 칸이라 1칸 굵기 픽셀아트 선이 된다
    const pick = new Set<number>()
    const take = (x: number, y: number) => pick.add(Math.min(rows - 1, Math.floor(y / ch)) * cols + Math.min(cols - 1, Math.floor(x / cw)))
    for (const [x, y, len] of runs) if (len <= THIN_LINE.runCut * width) take(x, y)
    if (!pick.size) take(px.reduce((s, i) => s + (i % w), 0) / px.length, px.reduce((s, i) => s + Math.floor(i / w), 0) / px.length)
    // 선 픽셀이 칸의 1/5 이상 든 칸(이을 때 지나갈 수 있는 칸)
    const cover = new Map<number, number>()
    for (const i of px) { const x = i % w, y = (i - x) / w; const k = Math.min(rows - 1, Math.floor(y / ch)) * cols + Math.min(cols - 1, Math.floor(x / cw)); cover.set(k, (cover.get(k) ?? 0) + 1) }
    const touched = new Set<number>()
    for (const [k, n] of cover) if (n >= 0.08 * cw * ch) touched.add(k)
    // 고른 칸이 끊기면 뼈대가 지나간 칸으로 잇는다(가장 짧은 길)
    const near8 = (a: number, b: number) => Math.abs(Math.floor(a / cols) - Math.floor(b / cols)) <= 1 && Math.abs((a % cols) - (b % cols)) <= 1
    for (let guard = 0; guard < 20; guard++) {
      const arr = [...pick]
      const seen = new Set<number>([arr[0]])
      const q = [arr[0]]
      while (q.length) { const a = q.pop()!; for (const b of arr) if (!seen.has(b) && near8(a, b)) { seen.add(b); q.push(b) } }
      if (seen.size === arr.length) break
      // seen 덩어리에서 다른 고른 칸까지 지나간 칸으로 BFS
      const prev = new Map<number, number>()
      const bq = [...seen]
      for (const a of bq) prev.set(a, -1)
      let hit = -1
      for (let k = 0; k < bq.length && hit < 0; k++) {
        const a = bq[k]
        for (const b of touched) {
          if (prev.has(b) || !near8(a, b)) continue
          prev.set(b, a)
          if (pick.has(b)) { hit = b; break }
          bq.push(b)
        }
      }
      if (hit < 0) break
      for (let a = prev.get(hit)!; a >= 0 && !seen.has(a); a = prev.get(a)!) pick.add(a)
      // 이어진 고른 칸은 seen에 들어가 다음 바퀴에서 다시 본다
    }
    // 1.5칸 넘게 긴 선은 적어도 2칸(짧은 눈썹이 점 1칸이 되지 않게): 선 픽셀이 가장 많이 든 옆 칸을 더한다
    if (pick.size === 1 && longC >= THIN_LINE.twoCells) {
      const a = [...pick][0]
      let best = -1, bn = 0
      for (const [k, n] of cover) if (k !== a && near8(a, k) && n > bn) { bn = n; best = k }
      if (best >= 0) pick.add(best)
    }
    items.push({ cid, px, x0, y0, x1, y1, own, pick, color, hatch, free: lost || undefined })
  }
  // 볼 빗금 무리 바로 옆의 비슷한 짧은 선은 볼 가장자리라 분홍이 덜 잡혔을 뿐 같은 빗금이다(줄 수가 빠지거나 가로로 뭉치지 않게)
  if (hatchBox.length) {
    const keep = Math.max(cols, rows) >= THIN_LINE.hatchKeep
    const maxLen = Math.max(...hatchBox.map((b) => b.len))
    for (const it of items) {
      if (it.hatch) continue
      const len = Math.max((it.x1 - it.x0 + 1) / cw, (it.y1 - it.y0 + 1) / ch)
      if (len > THIN_LINE.hatchLike * maxLen) continue
      const cx = (it.x0 + it.x1 + 1) / 2, cy = (it.y0 + it.y1 + 1) / 2
      const near = hatchBox.some((b) => cx >= b.x0 - THIN_LINE.hatchNear * cell && cx <= b.x1 + THIN_LINE.hatchNear * cell && cy >= b.y0 && cy <= b.y1)
      if (!near) continue
      it.pick = new Set()
      if (!keep) continue
      it.hatch = true
      marks.push({ cx, cy, len, own: [] })
    }
  }
  // 좌우 짝(두 감은 눈·두 눈썹처럼 크기·높이가 비슷하고 거울·같은 모양)은 칸이 더 많은 쪽 모양을 그대로(거울이면 뒤집어) 써서 길이를 맞춘다
  const shape = (t: Item, flip: boolean) => {
    const N = 6, g = new Uint8Array(N * N), bw = t.x1 - t.x0 + 1, bh = t.y1 - t.y0 + 1
    for (const i of t.px) {
      const x = i % w, y = (i - x) / w
      let gx = Math.min(N - 1, Math.floor(((x - t.x0) / bw) * N))
      if (flip) gx = N - 1 - gx
      g[Math.min(N - 1, Math.floor(((y - t.y0) / bh) * N)) * N + gx] = 1
    }
    return g
  }
  const iou = (a: Uint8Array, b: Uint8Array) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { if (a[k] && b[k]) i++; if (a[k] || b[k]) u++ } return u ? i / u : 0 }
  const pairs: Array<[number, number, number, boolean]> = []
  for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
    const A = items[a], B = items[b]
    const aw = A.x1 - A.x0 + 1, ah = A.y1 - A.y0 + 1, bw = B.x1 - B.x0 + 1, bh = B.y1 - B.y0 + 1
    // 크기 차는 비율(pairSize) 또는 반 칸까지 허용(아주 작은 눈썹은 1~2픽셀 차이도 비율로는 크다)
    if (Math.abs(aw - bw) > Math.max(THIN_LINE.pairSize * Math.max(aw, bw), 0.5 * cw) || Math.abs(ah - bh) > Math.max(THIN_LINE.pairSize * Math.max(ah, bh), 0.5 * ch)) continue
    if (Math.abs((A.y0 + A.y1) - (B.y0 + B.y1)) / 2 > THIN_LINE.pairRows * ch) continue
    if (Math.abs((A.x0 + A.x1) - (B.x0 + B.x1)) / 2 < Math.max(aw, bw)) continue
    const sa = shape(A, false), same = iou(sa, shape(B, false)), mir = iou(sa, shape(B, true))
    const best = Math.max(same, mir)
    // 2칸 안팎의 아주 짧은 선(눈썹 등)은 모양 비교가 의미 없어 크기·높이만 맞으면 짝
    const tiny = Math.max(aw, bw) <= 2 * cw && Math.max(ah, bh) <= 2 * ch
    if (best >= THIN_LINE.pairIoU || tiny) pairs.push([a, b, best, mir > same])
  }
  pairs.sort((p, q) => q[2] - p[2])
  const used = new Set<number>()
  for (const [a, b, , mirror] of pairs) {
    if (used.has(a) || used.has(b)) continue
    used.add(a); used.add(b)
    const [src, dst] = items[a].pick.size >= items[b].pick.size ? [items[a], items[b]] : [items[b], items[a]]
    if (src.pick.size === dst.pick.size) continue
    const scx = (src.x0 + src.x1 + 1) / 2 / cw, scy = (src.y0 + src.y1 + 1) / 2 / ch
    const dcx = (dst.x0 + dst.x1 + 1) / 2 / cw, dcy = (dst.y0 + dst.y1 + 1) / 2 / ch
    const np = new Set<number>()
    for (const ci of src.pick) {
      const r = Math.floor(ci / cols), c = ci % cols
      const ox = c + 0.5 - scx, oy = r + 0.5 - scy
      const nc = Math.floor(dcx + (mirror ? -ox : ox)), nr = Math.floor(dcy + oy)
      if (nr >= 0 && nc >= 0 && nr < rows && nc < cols) np.add(nr * cols + nc)
    }
    dst.pick = np
  }
  // 서로 다른 선이 칸에서 맞닿으면(예: 나란한 움직임 선 두 줄이 2×2 덩어리) 작은 쪽을 1칸 밀어 사이를 띄운다
  const touch = (a: Set<number>, b: Set<number>) => {
    for (const p of a) for (const q of b) if (Math.abs(Math.floor(p / cols) - Math.floor(q / cols)) <= 1 && Math.abs((p % cols) - (q % cols)) <= 1) return true
    return false
  }
  const shifted = new Set<number>()
  for (let a = 0; a < items.length; a++) for (let b = 0; b < items.length; b++) {
    if (a === b || shifted.has(a) || shifted.has(b)) continue
    const A = items[a], B = items[b]
    if (B.pick.size > A.pick.size || (B.pick.size === A.pick.size && b < a) || !touch(A.pick, B.pick)) continue
    // B를 A에서 먼 쪽으로(가로·세로 중 중심 차가 큰 축), 판 끝이라 못 밀면 A를 반대쪽으로
    const dx = (B.x0 + B.x1 - A.x0 - A.x1) / 2 / cw, dy = (B.y0 + B.y1 - A.y0 - A.y1) / 2 / ch
    const [sr, sc] = Math.abs(dx) >= Math.abs(dy) ? [0, Math.sign(dx) || 1] : [Math.sign(dy) || 1, 0]
    for (const [M, F, mr, mc, mi] of [[B, A, sr, sc, b], [A, B, -sr, -sc, a]] as Array<[Item, Item, number, number, number]>) {
      const moved = new Set<number>()
      let ok = true
      for (const ci of M.pick) {
        const r = Math.floor(ci / cols) + mr, c = (ci % cols) + mc
        if (r < 0 || c < 0 || r >= rows || c >= cols) { ok = false; break }
        moved.add(r * cols + c)
      }
      if (!ok || touch(F.pick, moved)) continue
      if (items.some((t, k) => k !== a && k !== b && touch(t.pick, moved))) continue
      M.pick = moved
      M.free = true
      shifted.add(mi)
      break
    }
  }
  // 키링은 모서리로만 닿은 선 칸 사이를 1칸 메운다(모서리로만 닿은 비즈는 다려도 약하다)
  if (opt.joinCorners) for (const it of items) {
    const cov = new Map<number, number>()
    for (const i of it.px) { const x = i % w, y = (i - x) / w; const k = Math.min(rows - 1, Math.floor(y / ch)) * cols + Math.min(cols - 1, Math.floor(x / cw)); cov.set(k, (cov.get(k) ?? 0) + 1) }
    const add: number[] = []
    for (const a of it.pick) {
      const r = Math.floor(a / cols), c = a % cols
      for (const dc of [-1, 1]) {
        const rr = r + 1, cc = c + dc
        if (rr >= rows || cc < 0 || cc >= cols || !it.pick.has(rr * cols + cc)) continue
        const p1 = r * cols + cc, p2 = rr * cols + c
        if (it.pick.has(p1) || it.pick.has(p2) || add.includes(p1) || add.includes(p2)) continue
        add.push((cov.get(p1) ?? 0) >= (cov.get(p2) ?? 0) ? p1 : p2)
      }
    }
    for (const k of add) it.pick.add(k)
  }
  // 볼 빗금: 손도안처럼 볼마다 원본 빗금 수만큼 세로 일자 줄(1칸 굵기, 1칸씩 띄움)로 다시 그린다.
  // 빗금 그대로 칸에 옮기면 칸 경계에 걸리는 자리가 볼마다 달라 줄이 빠지거나 두 볼이 달라진다.
  // 줄 수는 원본 볼을 가로로 훑어 센 빗금 수(두 볼이면 많은 쪽에 맞춰 같게), 자리는 분홍 볼 가운데 기준
  if (marks.length) {
    const hatchItems = items.filter((it) => it.hatch)
    const color = hatchItems.find((it) => it.pick.size)?.color ?? hatchItems[0]?.color
    if (color !== undefined) {
      const ms = [...marks].sort((a, b) => a.cx - b.cx)
      let gi = 0, gap = 0
      for (let k = 1; k < ms.length; k++) { const g = ms[k].cx - ms[k - 1].cx; if (g > gap) { gap = g; gi = k } }
      const groups = gi > 0 && gap >= THIN_LINE.cheekGap * cell ? [ms.slice(0, gi), ms.slice(gi)] : [ms]
      const labOf = (v: number) => rgbToLab([(v >> 16) & 255, (v >> 8) & 255, v & 255])
      const pinkC = (k: number) => {
        const v = out[k]
        if (v === EMPTY) return false
        const lab = labOf(v)
        return lab[0] >= 60 && lab[1] >= PIXEL_DEFAULTS.dotHatchA && lab[1] >= lab[2]
      }
      const darkC = (k: number) => out[k] !== EMPTY && labOf(out[k])[0] < darkL + PIXEL_DEFAULTS.dotEdgeL
      const eyeCell = new Set<number>()
      for (const e of opt.eyes ?? []) for (let r = e.r0; r < e.r0 + e.s; r++) for (let c = e.c0; c < e.c0 + e.s; c++) eyeCell.add(r * cols + c)
      for (const it of hatchItems) it.pick = new Set()
      const cheeks: Array<{ r0: number; r1: number; c0: number; c1: number; rc: number; tall: number; count: number; fill: number }> = []
      for (const g of groups) {
        const mean = (f: (m: (typeof g)[number]) => number) => g.reduce((t, m) => t + f(m), 0) / g.length
        const rc = mean((m) => m.cy) / ch, cc0 = mean((m) => m.cx) / cw
        // 분홍 볼 칸(빗금 칸 포함): 빗금 가운데에서 cheekReach칸 안, 눈 둘레 제외
        const R = THIN_LINE.cheekReach
        const seed = Math.min(rows - 1, Math.floor(rc)) * cols + Math.min(cols - 1, Math.floor(cc0))
        const area = [seed], seen = new Set(area)
        for (let q = 0; q < area.length; q++) {
          const k = area[q], r = Math.floor(k / cols), c = k % cols
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const rr = r + dr, cc = c + dc, j = rr * cols + cc
            if (rr < 0 || cc < 0 || rr >= rows || cc >= cols || Math.abs(rr - rc) > R || Math.abs(cc - cc0) > 2 * R || seen.has(j) || eyeCell.has(j)) continue
            if (!pinkC(j) && !(darkC(j) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => { const y = rr + a, x = cc + b; return y >= 0 && x >= 0 && y < rows && x < cols && pinkC(y * cols + x) }))) continue
            seen.add(j); area.push(j)
          }
        }
        const pinks = area.filter(pinkC)
        if (!pinks.length) continue
        const rs = pinks.map((k) => Math.floor(k / cols)), cs = pinks.map((k) => k % cols)
        const r0 = Math.min(...rs), r1 = Math.max(...rs), c0 = Math.min(...cs), c1 = Math.max(...cs)
        // 볼 분홍 색(가장 많은 색)
        const hist = new Map<number, number>()
        for (const k of pinks) hist.set(out[k], (hist.get(out[k]) ?? 0) + 1)
        let fill = out[pinks[0]], fn = 0
        for (const [v, n] of hist) if (n > fn) { fn = n; fill = v }
        // 원본 빗금 수: 볼 높이 안의 픽셀 줄마다 가로로 훑어 어두운 토막 수, 가장 많이 나온 값 중 최대
        const seenCounts = new Map<number, number>()
        const xa = Math.max(0, Math.floor((c0 - 0.5) * cw)), xb = Math.min(w - 1, Math.ceil((c1 + 1.5) * cw))
        for (let y = Math.max(0, Math.floor((rc - 1) * ch)); y <= Math.min(h - 1, Math.ceil((rc + 1) * ch)); y++) {
          let runs = 0, inRun = false
          for (let x = xa; x <= xb; x++) {
            const d = dark[y * w + x] === 1
            if (d && !inRun) runs++
            inRun = d
          }
          if (runs) seenCounts.set(runs, (seenCounts.get(runs) ?? 0) + 1)
        }
        // 가장 자주 나온 토막 수(같으면 큰 값): 비스듬한 빗금 끝이 한 줄에서 끊겨 보이는 것은 무시
        let count = 0, cn = 0
        for (const [v, m] of seenCounts) if (m > cn || (m === cn && v > count)) { cn = m; count = v }
        const tall = mean((m) => m.len) >= THIN_LINE.twoCells ? 2 : 1
        cheeks.push({ r0, r1, c0, c1, rc, tall, count: Math.max(count, g.length), fill })
        // 볼 안의 옛 빗금·찌꺼기 칸은 분홍으로
        for (const k of area) if (!pinkC(k) && Math.floor(k / cols) >= r0 && Math.floor(k / cols) <= r1 && k % cols >= c0 - 1 && k % cols <= c1 + 1) out[k] = fill
      }
      const n = Math.max(0, ...cheeks.map((c) => c.count))
      const strokes = new Set<number>()
      const filled = new Set<number>()
      for (const ck of cheeks) {
        const mid = (ck.c0 + ck.c1) / 2
        const start = Math.round(mid - (n - 1))
        const cellsAt = (top: number): number[] => {
          const got: number[] = []
          for (let k = 0; k < n; k++) {
            const c = start + 2 * k
            if (c < 0 || c >= cols) continue
            for (let r = top; r < top + ck.tall; r++) {
              const j = r * cols + c
              // 눈에 변으로 닿는 칸도 빼고 자리를 고른다(나중에 눈과 띄우느라 줄이 밀리지 않게)
              if (out[j] === EMPTY || eyeCell.has(j) || (!pinkC(j) && darkC(j))) continue
              if (eyeCell.has(j - cols) || eyeCell.has(j + cols) || (c > 0 && eyeCell.has(j - 1)) || (c < cols - 1 && eyeCell.has(j + 1))) continue
              got.push(j)
            }
          }
          return got
        }
        // 눈·선에 걸려 줄 끝이 잘리면 한 줄 위·아래로 옮긴 자리 중 다 그려지는 곳(볼 안)으로
        const t0 = Math.max(0, Math.min(rows - ck.tall, Math.round(ck.rc - ck.tall / 2)))
        let best = cellsAt(t0), bt = t0
        for (const t of [t0 + 1, t0 - 1, t0 + 2]) {
          // 볼 분홍 자리에서 한 줄까지는 벗어나도 된다(작은 볼에서 눈을 피할 자리)
          if (t < Math.max(0, ck.r0 - 1) || t + ck.tall - 1 > Math.min(rows - 1, ck.r1 + ck.tall - 1)) continue
          const got = cellsAt(t)
          if (got.length > best.length) { best = got; bt = t }
        }
        for (const j of best) strokes.add(j)
        // 줄 사이 칸은 볼 분홍으로(사진의 볼 그늘 등 다른 색이 줄 사이에 끼지 않게)
        for (let r = bt; r < bt + ck.tall; r++) for (let c = Math.max(0, start); c <= Math.min(cols - 1, start + 2 * (n - 1)); c++) {
          const j = r * cols + c
          if (strokes.has(j) || out[j] === EMPTY || eyeCell.has(j) || darkC(j)) continue
          out[j] = ck.fill
          filled.add(j)
        }
      }
      const host = hatchItems[0]
      if (host) { host.pick = strokes; host.color = color; host.own = host.own.filter((k) => strokes.has(k) || !pinkC(k)) }
      // 줄 사이를 분홍으로 채운 칸은 나중에 '안 고른 선 칸 되돌리기'가 다시 칠하지 않게
      for (const it of items) it.own = it.own.filter((k) => !filled.has(k))
    }
  }
  // 눈·코·입 나누기: 눈(점) 두 개가 있으면 그 사이 아래의 선은 입, 위의 선은 눈썹으로 본다.
  // 입·눈썹이 눈과 변으로 맞닿으면 띄운다(붙으면 눈과 입이 한 덩어리로 보인다): 먼저 눈에서 먼 쪽으로 1칸 옮기고, 안 되면 닿는 칸만 뺀다
  const eyes = opt.eyes ?? []
  if (eyes.length >= 2) {
    const eyeCells = new Set<number>()
    for (const e of eyes) for (let r = e.r0; r < e.r0 + e.s; r++) for (let c = e.c0; c < e.c0 + e.s; c++) eyeCells.add(r * cols + c)
    const nearEye = (k: number) => {
      const r = Math.floor(k / cols), c = k % cols
      // 변으로 맞닿을 때만(모서리로 스치는 정도는 떨어져 보인다)
      for (const [dr, dc] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) if (c + dc >= 0 && c + dc < cols && eyeCells.has((r + dr) * cols + c + dc)) return true
      return false
    }
    const ecx = (e: EyeBox) => e.c0 + e.s / 2, ecy = (e: EyeBox) => e.r0 + e.s / 2
    // 작은 입은 특징(위로 올라간 끝·가운데 볼록·꼬리)을 살려 픽셀아트로 다시 그린다
    // (키링처럼 작은 도안에서만. 52칸 합격본은 원래 선을 그대로 둔다)
    if (opt.redrawMouth) for (const it of items) {
      const cx = (it.x0 + it.x1 + 1) / 2 / cw, cy = (it.y0 + it.y1 + 1) / 2 / ch
      const between = eyes.some((e) => ecx(e) < cx) && eyes.some((e) => ecx(e) > cx)
      const eyeY = eyes.reduce((t, e) => t + ecy(e), 0) / eyes.length
      if (!between || cy < eyeY || (it.x1 - it.x0 + 1) / cw > THIN_LINE.mouthMaxCells) continue
      const m = mouthShape(it.px, it.x0, it.x1, w, cw, ch, cols, rows)
      if (!m) continue
      // 꼬리: 원래 고른 칸 중 ω 아래 줄보다 아래 칸
      let tail = [...it.pick].filter((k) => Math.floor(k / cols) > m.valleyRow)
      // 꼬리는 원본에서 꼬리가 내려오는 자리(가장 가까운 골짜기나 가운데 볼록) 바로 밑에 붙인다. 1칸 이내로 어긋났을 때만 옮긴다
      if (tail.length && m.turns.length) {
        const below = it.px.filter((i) => Math.floor(i / w) >= (m.valleyRow + 1) * ch)
        if (below.length) {
          const ty = Math.min(...below.map((i) => Math.floor(i / w)))
          const head = below.filter((i) => Math.floor(i / w) < ty + 0.5 * cell)
          const tx = head.reduce((t, i) => t + (i % w), 0) / head.length + 0.5
          const near = m.turns.reduce((a, b) => (Math.abs(b.x - tx) < Math.abs(a.x - tx) ? b : a))
          const topT = tail.reduce((a, b) => (Math.floor(b / cols) < Math.floor(a / cols) ? b : a))
          const sh = near.col - (topT % cols)
          if (sh !== 0 && Math.abs(sh) <= 1) tail = tail.map((k) => k + sh)
        }
      }
      const next = new Set(m.cells)
      for (const k of tail) next.add(k)
      if (tail.length) {
        // 꼬리 맨 윗칸이 ω와 떨어져 있으면 세로로 잇는다
        const topT = tail.reduce((a, b) => (Math.floor(b / cols) < Math.floor(a / cols) ? b : a))
        const tc = topT % cols
        for (let r = m.valleyRow + 1; r < Math.floor(topT / cols); r++) next.add(r * cols + tc)
        const linked = [...m.cells].some((k) => Math.abs(Math.floor(k / cols) - Math.floor(topT / cols)) <= 1 && Math.abs((k % cols) - tc) <= 1)
          || Math.floor(topT / cols) > m.valleyRow + 1
        if (!linked) next.add((m.valleyRow + 1) * cols + tc)
      }
      it.pick = next
    }
    for (const it of items) {
      if (it.hatch || ![...it.pick].some(nearEye)) continue
      const cx = (it.x0 + it.x1 + 1) / 2 / cw, cy = (it.y0 + it.y1 + 1) / 2 / ch
      // 이 선 양옆에 눈이 하나씩 있는지(얼굴 안쪽 선), 눈보다 아래(입)인지 위(눈썹)인지
      const left = eyes.filter((e) => ecx(e) < cx), right = eyes.filter((e) => ecx(e) > cx)
      const between = left.length > 0 && right.length > 0
      const eyeY = eyes.reduce((t, e) => t + ecy(e), 0) / eyes.length
      const dirs: Array<[number, number]> = between ? [[cy >= eyeY ? 1 : -1, 0]] : [[cy >= eyeY ? 1 : -1, 0], [0, left.length ? 1 : -1]]
      let done = false
      for (const [dr, dc] of dirs) {
        for (let step = 1; step <= 1 && !done; step++) {
          const moved = new Set<number>()
          let ok = true
          for (const k of it.pick) {
            const r = Math.floor(k / cols) + dr * step, c = (k % cols) + dc * step
            if (r < 0 || c < 0 || r >= rows || c >= cols || out[r * cols + c] === EMPTY) { ok = false; break }
            moved.add(r * cols + c)
          }
          if (!ok || [...moved].some(nearEye) || items.some((t) => t !== it && touch(t.pick, moved))) continue
          it.pick = moved
          done = true
        }
        if (done) break
      }
      if (!done) {
        const keep = [...it.pick].filter((k) => !nearEye(k))
        if (keep.length >= 2) it.pick = new Set(keep)
      }
    }
  }
  if ((globalThis as { DBG?: boolean }).DBG) console.log(JSON.stringify(items.map((t) => ({ x0: t.x0, y0: t.y0, color: t.color, hatch: t.hatch, own: t.own.map((i) => [Math.floor(i / cols), i % cols]), pick: [...t.pick].map((i) => [Math.floor(i / cols), i % cols]) }))), JSON.stringify(pairs))
  const ownAll = new Set<number>()
  for (const it of items) for (const k of it.own) ownAll.add(k)
  for (const it of items) for (const k of it.pick) ownAll.add(k)
  for (const it of items) {
    const { own, pick } = it
    // 원래 선 칸 중 안 고른 칸은 선이 아닌 최다 색으로, 고른 칸은 선 색으로
    for (const ci of own) {
      if (pick.has(ci)) continue
      const r = Math.floor(ci / cols), c = ci % cols
      const yy0 = Math.floor(r * ch), yy1 = Math.min(h, Math.floor((r + 1) * ch)), xx0 = Math.floor(c * cw), xx1 = Math.min(w, Math.floor((c + 1) * cw))
      const hist = new Map<number, number>()
      let op = 0, tot = 0
      for (let y = yy0; y < yy1; y++) for (let x = xx0; x < xx1; x++) {
        const k = y * w + x
        tot++
        if (data[k * 4 + 3] < OPAQUE_ALPHA) continue
        op++
        if (dark[k]) continue
        const v = (data[k * 4] << 16) | (data[k * 4 + 1] << 8) | data[k * 4 + 2]
        hist.set(v, (hist.get(v) ?? 0) + 1)
      }
      let best = EMPTY, bn = 0
      for (const [v, n] of hist) if (n > bn) { bn = n; best = v }
      // 그림 바깥(둘레 칸 대부분이 빈칸)의 선 사이 칸은 비운다: 바깥 움직임 선 두 줄 사이가 번진 회색 칸이 되지 않게
      let nbE = 0, nbN = 0
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc
        if ((!dr && !dc) || rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
        const j = rr * cols + cc
        if (ownAll.has(j)) continue
        nbN++
        if (out[j] === EMPTY) nbE++
      }
      // 투명한 칸은 비우고, 밝은 픽셀이 하나도 없는 칸(다른 어두운 면)은 그대로 둔다
      if (op * 2 < tot || (nbN >= 3 && nbE * 2 > nbN)) out[ci] = EMPTY
      else if (best !== EMPTY) out[ci] = best
    }
  }
  for (const it of items) {
    const v = protect ? it.color ^ 1 : it.color
    protect?.add(v)
    for (const ci of it.pick) if (out[ci] !== EMPTY || it.free) out[ci] = v
  }
  return out
}

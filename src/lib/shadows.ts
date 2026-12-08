/**
 * 그림자 정리: 같은 색 덩어리 안의 조금 어두운 같은 계열 칸(인형 사진의 그늘 등)을
 * '연하게'(한 단계 밝은 색) 또는 '없애기'(둘레 몸 색)로 바꾼다.
 * 검은 선·눈·입처럼 확 어두운 칸과 다른 계열 색(볼 분홍 등)은 건드리지 않는다.
 * 팔레트 위치 격자(EMPTY = 빈칸)에서 동작한다.
 */
import { deltaE2000, type Lab, type LabColor } from './color'
import { EMPTY } from './pattern'

export type ShadowMode = 'keep' | 'soft' | 'remove'

export const SHADOW = {
  /** 이 밝기(L) 미만 칸은 선·눈으로 보고 그림자로 보지 않는다 */
  minL: 45,
  /** 몸 색보다 이만큼 이상 어두워야 그림자 */
  minDL: 3,
  /** 몸 색보다 이보다 더 어두우면 그림자가 아니라 무늬·선 */
  maxDL: 22,
  /** 몸 색과 색 기운(a·b) 차이 한도: 넘으면 다른 계열 색(볼 분홍 등) */
  maxChroma: 18,
  /** 색 기운이 이보다 작으면 무채색(흰·회색) */
  neutralC: 6,
  /** 몸 색과 색상각 차이 한도(도) */
  maxHue: 15,
  /** '연하게' 색과 몸 색의 색상각 차이 한도(도) */
  softHue: 25,
  /** '연하게' 색이 목표 지점에서 이보다 멀면 몸 색으로 */
  softMaxDE: 8,
  /** 덩어리 둘레(빈칸 제외)의 이 비율 이상이 몸 색(또는 같은 몸의 그림자)이어야 */
  borderShare: 0.3,
  /** '연하게' 색은 그림자와 몸 색 사이 이 비율 지점에 가장 가까운 색 */
  softAt: 0.5,
}

const isShadowOf = (c: Lab, b: Lab): boolean => {
  const dl = b[0] - c[0]
  if (c[0] < SHADOW.minL || dl < SHADOW.minDL || dl > SHADOW.maxDL) return false
  if (Math.hypot(b[1] - c[1], b[2] - c[2]) > SHADOW.maxChroma) return false
  // 색 기운 방향(색상각)이 같아야 그림자: 연두 화관·분홍 볼처럼 다른 색은 몸 색과 가까워도 제외
  const cb = Math.hypot(b[1], b[2]), cc = Math.hypot(c[1], c[2])
  if (cb < SHADOW.neutralC) return cc < SHADOW.neutralC + 4
  if (cc < SHADOW.neutralC) return false
  return sameHue(c, b, SHADOW.maxHue)
}

/** 두 색의 색상각 차이가 limit도 이하(어느 한쪽이 무채색이면 둘 다 무채색일 때만) */
function sameHue(c: Lab, b: Lab, limit: number): boolean {
  const cb = Math.hypot(b[1], b[2]), cc = Math.hypot(c[1], c[2])
  if (cb < SHADOW.neutralC || cc < SHADOW.neutralC) return cb < SHADOW.neutralC + 4 && cc < SHADOW.neutralC + 4
  let dh = Math.abs(Math.atan2(c[2], c[1]) - Math.atan2(b[2], b[1])) * 180 / Math.PI
  if (dh > 180) dh = 360 - dh
  return dh <= limit
}

export function softenShadows(input: Int16Array, cols: number, rows: number, pal: readonly LabColor[], mode: ShadowMode, maxColors = 0): Int16Array {
  if (mode === 'keep') return input
  const n = cols * rows
  const cells = input.slice()
  const count = new Map<number, number>()
  for (const v of cells) if (v !== EMPTY) count.set(v, (count.get(v) ?? 0) + 1)

  // 같은 색 덩어리(4방향)
  const comp = new Int32Array(n).fill(-1)
  const compColor: number[] = []
  const members: number[][] = []
  for (let i = 0; i < n; i++) {
    if (cells[i] === EMPTY || comp[i] >= 0) continue
    const id = compColor.length
    const v = cells[i]
    compColor.push(v)
    const list: number[] = []
    const stack = [i]
    comp[i] = id
    while (stack.length) {
      const k = stack.pop()!
      list.push(k)
      const r = (k / cols) | 0, c = k % cols
      for (const [rr, cc] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
        const j = rr * cols + cc
        if (comp[j] < 0 && cells[j] === v) { comp[j] = id; stack.push(j) }
      }
    }
    members.push(list)
  }
  const nc = compColor.length
  // 덩어리 둘레의 이웃 덩어리별 맞닿은 칸 수
  const border: Map<number, number>[] = Array.from({ length: nc }, () => new Map())
  const borderTotal = new Int32Array(nc)
  for (let id = 0; id < nc; id++) for (const k of members[id]) {
    const r = (k / cols) | 0, c = k % cols
    for (const [rr, cc] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
      if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
      const j = rr * cols + cc
      if (cells[j] === EMPTY || comp[j] === id) continue
      border[id].set(comp[j], (border[id].get(comp[j]) ?? 0) + 1)
      borderTotal[id]++
    }
  }
  // base[id] = 이 덩어리가 그림자로 속한 몸 색(-1 = 그림자 아님). 이웃 그림자를 거쳐 이어진 것도 같은 몸으로 센다
  const base = new Int32Array(nc).fill(-1)
  for (let pass = 0; pass < 4; pass++) {
    let changed = false
    for (let id = 0; id < nc; id++) {
      if (base[id] >= 0 || !borderTotal[id]) continue
      const c = compColor[id]
      const tally = new Map<number, number>()
      for (const [nb, k] of border[id]) {
        const b = base[nb] >= 0 ? base[nb] : compColor[nb]
        if (b === c) continue
        tally.set(b, (tally.get(b) ?? 0) + k)
      }
      let best = -1, bk = 0
      for (const [b, k] of tally) {
        if ((count.get(b) ?? 0) <= (count.get(c) ?? 0)) continue
        if (!isShadowOf(pal[c].lab, pal[b].lab)) continue
        if (k > bk) { bk = k; best = b }
      }
      if (best >= 0 && bk >= SHADOW.borderShare * borderTotal[id]) { base[id] = best; changed = true }
    }
    if (!changed) break
  }

  const used = new Set(count.keys())
  const softOf = new Map<string, number>()
  const softColor = (c: number, b: number): number => {
    const key = c + ':' + b
    const got = softOf.get(key)
    if (got !== undefined) return got
    const [lc, ac, bc0] = pal[c].lab, [lb, ab, bb] = pal[b].lab
    const t = SHADOW.softAt
    const cc = Math.hypot(ac, bc0), bc = Math.hypot(ab, bb)
    const want: Lab = [lc + (lb - lc) * t, ac + (ab - ac) * t, bc0 + (bb - bc0) * t]
    // 그림자보다 밝고 몸 색보다 어두운 같은 계열 색 중 목표 지점에 가까운 것. 이미 쓰는 색을 먼저(색 수가 안 늘게),
    // 색 수 한도가 꽉 찼으면 이미 쓰는 색만, 가까운 색이 없으면 몸 색
    const full = maxColors > 0 && used.size >= maxColors
    const near = (onlyUsed: boolean): number => {
      let best = -1, bd = SHADOW.softMaxDE
      pal.forEach((p, k) => {
        if (onlyUsed && !used.has(k)) return
        if (p.lab[0] <= lc + 1 || p.lab[0] >= lb - 1) return
        if (!sameHue(p.lab, pal[b].lab, SHADOW.softHue)) return
        // 채도도 그림자와 몸 색 사이(탁한 색으로 바뀌지 않게)
        const pc = Math.hypot(p.lab[1], p.lab[2])
        if (pc < Math.min(cc, bc) - 6 || pc > Math.max(cc, bc) + 6) return
        const d = deltaE2000(p.lab, want)
        if (d < bd) { bd = d; best = k }
      })
      return best
    }
    let best = near(true)
    if (best < 0 && !full) best = near(false)
    if (best < 0) best = b
    softOf.set(key, best)
    if (!used.has(best)) used.add(best)
    return best
  }
  for (let id = 0; id < nc; id++) {
    const b = base[id]
    if (b < 0) continue
    const to = mode === 'remove' ? b : softColor(compColor[id], b)
    for (const k of members[id]) cells[k] = to
  }
  return cells
}

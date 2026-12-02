/**
 * 색 계산: sRGB → CIE Lab(D65), CIEDE2000 색차, 팔레트에서 가장 가까운 색 찾기.
 * 화면 코드와 분리된 순수 함수라 Web Worker에서도 그대로 쓴다.
 */

export type Rgb = readonly [number, number, number]
export type Lab = readonly [number, number, number]

// D65 기준 백색점 (sRGB 표준)
const XN = 0.95047
const YN = 1.0
const ZN = 1.08883

function srgbToLinear(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function labF(t: number): number {
  const d = 6 / 29
  return t > d * d * d ? Math.cbrt(t) : t / (3 * d * d) + 4 / 29
}

/** sRGB(0~255) → CIE Lab (D65). */
export function rgbToLab([r, g, b]: Rgb): Lab {
  const R = srgbToLinear(r)
  const G = srgbToLinear(g)
  const B = srgbToLinear(b)
  const x = 0.4124564 * R + 0.3575761 * G + 0.1804375 * B
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B
  const z = 0.0193339 * R + 0.119192 * G + 0.9503041 * B
  const fx = labF(x / XN)
  const fy = labF(y / YN)
  const fz = labF(z / ZN)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

const DEG = Math.PI / 180
const POW25_7 = 25 ** 7

/**
 * CIEDE2000 색차 (kL = kC = kH = 1).
 * Sharma, Wu, Dalal (2005) "The CIEDE2000 Color-Difference Formula" 의 식을 그대로 따른다.
 */
export function deltaE2000(lab1: Lab, lab2: Lab): number {
  const [L1, a1, b1] = lab1
  const [L2, a2, b2] = lab2

  const C1 = Math.hypot(a1, b1)
  const C2 = Math.hypot(a2, b2)
  const Cbar = (C1 + C2) / 2
  const Cbar7 = Cbar ** 7
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + POW25_7)))

  const a1p = (1 + G) * a1
  const a2p = (1 + G) * a2
  const C1p = Math.hypot(a1p, b1)
  const C2p = Math.hypot(a2p, b2)

  const hueAngle = (b: number, ap: number) => {
    if (b === 0 && ap === 0) return 0
    const h = Math.atan2(b, ap) / DEG
    return h < 0 ? h + 360 : h
  }
  const h1p = hueAngle(b1, a1p)
  const h2p = hueAngle(b2, a2p)

  const dLp = L2 - L1
  const dCp = C2p - C1p

  let dhp = 0
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p
    if (dhp > 180) dhp -= 360
    else if (dhp < -180) dhp += 360
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * DEG)

  const Lbarp = (L1 + L2) / 2
  const Cbarp = (C1p + C2p) / 2

  let hbarp = h1p + h2p
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2
    else hbarp = (h1p + h2p - 360) / 2
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * DEG) +
    0.24 * Math.cos(2 * hbarp * DEG) +
    0.32 * Math.cos((3 * hbarp + 6) * DEG) -
    0.2 * Math.cos((4 * hbarp - 63) * DEG)

  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2))
  const Cbarp7 = Cbarp ** 7
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + POW25_7))
  const Lm50sq = (Lbarp - 50) ** 2
  const SL = 1 + (0.015 * Lm50sq) / Math.sqrt(20 + Lm50sq)
  const SC = 1 + 0.045 * Cbarp
  const SH = 1 + 0.015 * Cbarp * T
  const RT = -Math.sin(2 * dTheta * DEG) * RC

  const tL = dLp / SL
  const tC = dCp / SC
  const tH = dHp / SH
  return Math.sqrt(tL * tL + tC * tC + tH * tH + RT * tC * tH)
}

/** 색 맞추기에 쓰는 팔레트 한 칸. code는 색번호(예: H7). */
export interface LabColor {
  code: string
  lab: Lab
}

/** 색번호·RGB 목록 → Lab을 미리 계산한 팔레트. 계열·색 수는 입력에서 그대로 받는다. */
export function toLabPalette(colors: ReadonlyArray<{ code: string; rgb: Rgb }>): LabColor[] {
  return colors.map((c) => ({ code: c.code, lab: rgbToLab(c.rgb) }))
}

/** Lab 팔레트에서 CIEDE2000 거리가 가장 짧은 색의 위치. 팔레트가 비면 -1. 동점이면 앞쪽 색. */
export function nearestIndex(lab: Lab, palette: readonly LabColor[]): number {
  let best = -1
  let bestD = Infinity
  for (let i = 0; i < palette.length; i++) {
    const d = deltaE2000(lab, palette[i].lab)
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/**
 * 같은 RGB는 한 번만 계산하는 '가장 가까운 색' 찾기.
 * 팔레트마다 하나씩 만든다(보유 색 / 전체 색).
 */
export function createMatcher(palette: readonly LabColor[]) {
  const cache = new Map<number, number>()
  return (rgb: Rgb): number => {
    const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2]
    let idx = cache.get(key)
    if (idx === undefined) {
      idx = nearestIndex(rgbToLab(rgb), palette)
      cache.set(key, idx)
    }
    return idx
  }
}

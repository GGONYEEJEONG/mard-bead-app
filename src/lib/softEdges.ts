import type { RgbaImage } from './pattern'
import { OPAQUE_ALPHA } from './pattern'

/**
 * 흐린 가장자리 정리 설정.
 * 캡처·축소·흐린 그림은 검은 선과 바탕 사이에 회색 띠(중간색)가 생긴다.
 * 칸 색을 정할 때 이 중간색이 이기면 선 옆에 회색 비즈가 생기고, 눈빛(흰 점)도 회색으로 번져 사라진다.
 */
export const SOFT_EDGE = {
  /** 둘러보는 반경(픽셀) */
  radius: 2,
  /** 주변 가장 어두운 색과 가장 밝은 색의 밝기 차가 이만큼은 돼야 '가장자리'로 본다(0~255) */
  minContrast: 70,
  /** 두 끝 색을 잇는 선에서 이만큼(RGB 거리) 안쪽이어야 두 색이 섞인 중간색으로 본다 */
  mixTol: 28,
  /** 끝 색과 이만큼 가까우면 이미 끝 색이라 건드리지 않는다(0~1, 섞인 비율) */
  endShare: 0.12,
  /**
   * 가장자리 픽셀 중 중간색 비율이 이 이상인 '흐린 그림'에만 쓴다.
   * 실측(2026-12-07): 또렷한 시험 그림 9장 0.13~0.37, 흐리게 한 그림 0.56~1.0
   */
  softMin: 0.45,
}

const lum = (d: Uint8ClampedArray, p: number) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]

/**
 * 두 색(주변 가장 어두운 색·가장 밝은 색)이 섞여 생긴 중간색 픽셀을 더 가까운 쪽 색으로 되돌린다.
 * 또렷한 그림은 중간색이 거의 없어 거의 바뀌지 않는다. 그림(최다 색) 방식에서만 쓴다(사진의 부드러운 명암은 지키기).
 */
export function snapSoftEdges(img: RgbaImage, o = SOFT_EDGE): RgbaImage {
  if (softShare(img, undefined, o) < o.softMin) return img
  // 넓게 번진 띠는 한 번에 다 안 돌아오므로 두 번 돈다
  return snapPass(snapPass(img, o), o)
}

function snapPass(img: RgbaImage, o: typeof SOFT_EDGE): RgbaImage {
  const { width: w, height: h, data } = img
  const out = new Uint8ClampedArray(data)
  const R = o.radius
  const L = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) L[i] = lum(data, i * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, p = i * 4
      if (data[p + 3] < OPAQUE_ALPHA) continue
      let lo = -1, hi = -1
      for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
          const j = yy * w + xx
          if (data[j * 4 + 3] < OPAQUE_ALPHA) continue
          if (lo < 0 || L[j] < L[lo]) lo = j
          if (hi < 0 || L[j] > L[hi]) hi = j
        }
      if (lo < 0 || L[hi] - L[lo] < o.minContrast) continue
      const a = lo * 4, b = hi * 4
      const dx = data[b] - data[a], dy = data[b + 1] - data[a + 1], dz = data[b + 2] - data[a + 2]
      const len2 = dx * dx + dy * dy + dz * dz
      const t = ((data[p] - data[a]) * dx + (data[p + 1] - data[a + 1]) * dy + (data[p + 2] - data[a + 2]) * dz) / len2
      if (t <= o.endShare || t >= 1 - o.endShare) continue
      const ex = data[a] + t * dx - data[p], ey = data[a + 1] + t * dy - data[p + 1], ez = data[a + 2] + t * dz - data[p + 2]
      if (ex * ex + ey * ey + ez * ez > o.mixTol * o.mixTol) continue
      const s = t < 0.5 ? a : b
      out[p] = data[s]
      out[p + 1] = data[s + 1]
      out[p + 2] = data[s + 2]
    }
  }
  return { width: w, height: h, data: out }
}

/** 가장자리(주변 밝기 차가 큰) 픽셀 중 두 끝 밝기 사이 중간인 픽셀의 비율: 그림이 얼마나 흐린지 */
export function softShare(img: RgbaImage, L?: Float32Array, o = SOFT_EDGE): number {
  const { width: w, height: h, data } = img
  if (!L) {
    L = new Float32Array(w * h)
    for (let i = 0; i < w * h; i++) L[i] = lum(data, i * 4)
  }
  const R = o.radius
  let edge = 0, mix = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (data[i * 4 + 3] < OPAQUE_ALPHA) continue
      let lo = Infinity, hi = -Infinity
      for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
          const j = yy * w + xx
          if (data[j * 4 + 3] < OPAQUE_ALPHA) continue
          if (L[j] < lo) lo = L[j]
          if (L[j] > hi) hi = L[j]
        }
      if (hi - lo < o.minContrast) continue
      edge++
      const t = (L[i] - lo) / (hi - lo)
      if (t > o.endShare && t < 1 - o.endShare) mix++
    }
  return edge ? mix / edge : 0
}


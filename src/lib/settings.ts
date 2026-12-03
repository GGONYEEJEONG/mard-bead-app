/** 설정값: 판·칸 크기, 용도별 크기표. 판마다 간격이 조금 달라 cm는 '약'으로만 쓴다. */
export const SETTINGS = {
  /** 판 위 1칸 간격(cm), 2.6mm 비즈 기준 근사값 */
  cellCm: 0.26,
  /** 판 칸 수 기본값(연결형 52칸 판) */
  boardCells: 52,
  boardChoices: [52, 50, 29],
  /** 한 장짜리 2.6mm 판 크기(칸). 52가 흔하고 78·104도 판다(약 20cm·27cm). 출처: mypindou.com 판 크기 계산기, 1688 판매 목록 */
  singleBoards: [52, 78, 104],
  /** 그림에 맞춤 칸 수 범위 */
  fitMin: 29,
  fitMax: 150,
  /** 사진을 줄이는 긴 변 최대 px */
  maxImageSide: 1600,
  /** 색마다 세트에 든 대략적인 알 수(색표 기준). 넘으면 경고 */
  beadsPerColor: 1000,
  /** 벽 부착 크기(긴 변 칸 수) — PROJECT_SPEC 3장 */
  wallSizes: [
    { key: 's', label: '소', cells: 40 },
    { key: 'm', label: '중', cells: 70 },
    { key: 'l', label: '대', cells: 100 },
  ],
  customMin: 10,
  customMax: 200,
  maxColorChoices: [0, 8, 12, 16, 24],
  /** 배경 허용 범위(CIEDE2000) 기본·범위. 시험 그림에서 5~30 모두 같은 결과(배경 38.1%) */
  bgTolerance: { default: 10, min: 1, max: 40 },
} as const

/** 칸 수 → '약 N cm' (소수 한 자리) */
export function approxCm(cells: number): string {
  return (cells * SETTINGS.cellCm).toFixed(1)
}

/** 그림(가로×세로 칸)이 테두리 margin칸을 두고 한 장에 들어가는 가장 작은 판(칸). 없으면 0 */
export function singleBoardFor(cols: number, rows: number, margin: number): number {
  const need = Math.max(cols, rows)
  for (const n of SETTINGS.singleBoards) if (n - 2 * margin >= need) return n
  return 0
}

/** 설정값: 판·칸 크기, 용도별 크기표. 판마다 간격이 조금 달라 cm는 '약'으로만 쓴다. */
export const SETTINGS = {
  /** 판 위 1칸 간격(cm), 2.6mm 비즈 기준 근사값 */
  cellCm: 0.26,
  /** 내 판 크기 기본값(52칸 판). 사용자가 고르면 기기에 저장한다 */
  boardCells: 52,
  /** 고를 수 있는 판 크기(칸). 2.6mm 한 장짜리 판은 52가 흔하고 78·104도 판다(약 20cm·27cm). 출처: mypindou.com 판 크기 계산기, 1688 판매 목록 */
  boardChoices: [29, 50, 52, 78, 104],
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

/** 기기에 저장한 '내 판 크기' 키 */
export const BOARD_KEY = 'mard-board-cells'

/** 저장된 판 크기 글자 → 칸 수. 고를 수 있는 값이 아니면 기본값 */
export function parseBoardCells(text: string | null): number {
  const n = Number(text)
  return (SETTINGS.boardChoices as readonly number[]).includes(n) ? n : SETTINGS.boardCells
}

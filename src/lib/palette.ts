import raw from '../data/mard-221.json'

export interface BeadColor {
  code: string
  series: string
  nameZh: string
  hex: string
  rgb: [number, number, number]
}

export interface Series {
  key: string
  label: string
  colors: BeadColor[]
}

interface PaletteFile {
  brand: string
  set: string
  series: Record<string, string>
  colors: Array<{ code: string; series: string; nameZh: string; hex: string; rgb: number[] }>
}

/** "A01" → "A1", " h07 " → "H7". 계열 문자 + 앞 0 뺀 숫자. */
export function normalizeCode(code: string): string {
  const m = code.trim().toUpperCase().match(/^([A-Z]+)0*(\d+)$/)
  return m ? `${m[1]}${m[2]}` : code.trim().toUpperCase()
}

/** 팔레트 파일을 계열별로 묶는다. 계열 순서는 파일 속 색 순서를 따른다(291색 확장 대비, 계열을 코드에 박지 않음). */
export function buildPalette(file: PaletteFile) {
  const colors: BeadColor[] = file.colors.map((c) => ({
    ...c,
    code: normalizeCode(c.code),
    rgb: [c.rgb[0], c.rgb[1], c.rgb[2]],
  }))
  const order: string[] = []
  const bySeries = new Map<string, BeadColor[]>()
  for (const c of colors) {
    if (!bySeries.has(c.series)) {
      bySeries.set(c.series, [])
      order.push(c.series)
    }
    bySeries.get(c.series)!.push(c)
  }
  const series: Series[] = order.map((key) => ({
    key,
    label: file.series[key] ?? key,
    colors: bySeries.get(key)!,
  }))
  return {
    brand: file.brand,
    set: file.set,
    /** 저장값에 쓰는 세트 이름 (예: MARD-221) */
    setId: `${file.brand}-${file.set}`,
    /** 내보내기 텍스트 코드 머리말 (예: MARD221) */
    sharePrefix: `${file.brand}${file.set}`,
    colors,
    series,
  }
}

export const palette = buildPalette(raw as PaletteFile)

/** WCAG 상대 휘도(0=검정, 1=흰색). */
export function relativeLuminance([r, g, b]: readonly number[]): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** 검정 글씨가 이 색 위에서 잘 안 읽히면 true (명암비 4.5:1 미만). */
export function needsLabelBand(rgb: readonly number[]): boolean {
  const contrastWithBlack = (relativeLuminance(rgb) + 0.05) / 0.05
  return contrastWithBlack < 4.5
}

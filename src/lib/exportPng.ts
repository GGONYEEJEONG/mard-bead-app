/** 도안 PNG 만들기: 제목 줄 + 격자(색번호·눈금·판 경계) + 범례(색 칩·번호·개수·보유 여부). */
import { MAX_CANVAS_SIDE, drawPattern, patternCanvasSize, type DrawColor } from './drawPattern'
import type { PatternSummary } from './summary'

export interface ExportInput {
  title: string
  cols: number
  rows: number
  cells: Int16Array
  colors: readonly DrawColor[]
  boardCells: number
  inset?: number
  missing?: (i: number) => boolean
  hole?: { row: number; col: number } | null
  summary: PatternSummary
}

export async function exportPatternPng(o: ExportInput): Promise<Blob> {
  // 색번호가 읽히는 칸 크기(24px)로, 캔버스 한도를 넘으면 줄인다.
  const cellPx = Math.max(10, Math.min(24, Math.floor(MAX_CANVAS_SIDE / (Math.max(o.cols, o.rows) + 2.8))))
  const [gw, gh] = patternCanvasSize({ cols: o.cols, rows: o.rows, cellPx })
  const width = Math.max(gw, 720)
  // 큰 도안은 글자·범례도 같이 키운다
  const k = Math.max(1, width / 1000)
  const pad = Math.round(24 * k)
  const headH = Math.round(76 * k)
  const itemW = Math.round(150 * k)
  const itemH = Math.round(34 * k)
  const perRow = Math.max(1, Math.floor((width - pad * 2) / itemW))
  const legendRows = Math.ceil(o.summary.used.length / perRow)
  const legendH = Math.round(40 * k) + legendRows * itemH + pad
  const height = headH + gh + legendH

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fbf8f4'
  ctx.fillRect(0, 0, width, height)

  const s = o.summary
  ctx.fillStyle = '#1c1917'
  ctx.textBaseline = 'top'
  ctx.font = `800 ${Math.round(24 * k)}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(o.title, pad, Math.round(16 * k))
  ctx.font = `500 ${Math.round(15 * k)}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillStyle = '#57534e'
  ctx.fillText(
    `${s.cols}×${s.rows}칸 · 약 ${s.widthCm}×${s.heightCm}cm · ${o.boardCells}칸 판 ${s.boards.total}장 · ${s.used.length}색 · 비즈 ${s.total.toLocaleString('ko-KR')}알`,
    pad,
    Math.round(48 * k),
  )

  drawPattern(ctx, { cols: o.cols, rows: o.rows, cells: o.cells, colors: o.colors, cellPx, boardCells: o.boardCells, inset: o.inset, missing: o.missing, hole: o.hole, showCodes: true }, Math.floor((width - gw) / 2), headH)

  let y = headH + gh + Math.round(12 * k)
  ctx.fillStyle = '#1c1917'
  ctx.font = `800 ${Math.round(17 * k)}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText('비즈 목록', pad, y)
  y += Math.round(30 * k)
  ctx.font = `600 ${Math.round(14 * k)}px ui-sans-serif, system-ui, sans-serif`
  const chip = Math.round(24 * k)
  ctx.textBaseline = 'middle'
  s.used.forEach((u, i) => {
    const x = pad + (i % perRow) * itemW
    const yy = y + Math.floor(i / perRow) * itemH
    ctx.fillStyle = o.colors[u.index].hex
    ctx.fillRect(x, yy, chip, chip)
    ctx.strokeStyle = 'rgba(0,0,0,.2)'
    ctx.lineWidth = 1
    ctx.strokeRect(x + 0.5, yy + 0.5, chip - 1, chip - 1)
    ctx.fillStyle = u.owned ? '#1c1917' : '#e11d48'
    ctx.fillText(`${u.code}  ${u.count}${u.owned ? '' : ' (없음)'}`, x + chip + 6 * k, yy + chip / 2)
  })

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG를 만들지 못했어요.'))), 'image/png'),
  )
}

/** 파일 내려받기(브라우저 안에서만, 서버로 보내지 않음). */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

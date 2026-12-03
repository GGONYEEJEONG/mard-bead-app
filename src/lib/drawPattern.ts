/** 도안 격자 그리기(화면·PNG 저장 공용). 10칸마다 굵은 선(1판 도안은 판 테두리 안쪽부터), 판 경계 점선, 칸에 색번호, 가장자리에 10칸 눈금. */
import { EMPTY } from './pattern'

export interface DrawColor {
  code: string
  hex: string
  rgb: readonly [number, number, number]
}

export interface DrawOptions {
  cols: number
  rows: number
  cells: Int16Array
  colors: readonly DrawColor[]
  cellPx: number
  boardCells: number
  /** 전체 팔레트 위치 → 표시할 '없는 색'(빨간 표시) 여부 */
  missing?: (colorIndex: number) => boolean
  showCodes: boolean
  /** 판 테두리 칸 수(1판 도안). 0보다 크면 실제 판처럼 바깥 줄을 회색으로 칠하고, 굵은 선·눈금을 그 안쪽부터 센다 */
  inset?: number
  /** 키링 고리 빈칸(빨간 동그라미로 표시) */
  hole?: { row: number; col: number } | null
}

/** 눈금 여백(칸 1.4개) */
export function marginPx(cellPx: number): number {
  return Math.round(cellPx * 2.2)
}

export function patternCanvasSize(o: Pick<DrawOptions, 'cols' | 'rows' | 'cellPx'>): [number, number] {
  const m = marginPx(o.cellPx)
  return [o.cols * o.cellPx + m * 2, o.rows * o.cellPx + m * 2]
}

/** 캔버스 한 변 최대(휴대폰 메모리 한도 안쪽) */
export const MAX_CANVAS_SIDE = 4096

/** 화면용 칸 크기: 확대해서 색번호를 읽을 수 있게 하되 캔버스 한도 안에서. */
export function pickCellPx(cols: number, rows: number, preferred = 24): number {
  const longSide = Math.max(cols, rows) + 2.8
  return Math.max(6, Math.min(preferred, Math.floor(MAX_CANVAS_SIDE / longSide)))
}

function isLight([r, g, b]: readonly number[]): boolean {
  return 0.299 * r + 0.587 * g + 0.114 * b > 150
}

export function drawPattern(ctx: CanvasRenderingContext2D, o: DrawOptions, offsetX = 0, offsetY = 0) {
  const { cols, rows, cells, colors, cellPx: s, boardCells } = o
  const m = marginPx(s)
  const ox = offsetX + m
  const oy = offsetY + m
  const W = cols * s
  const H = rows * s

  const inset = o.inset ?? 0
  ctx.save()
  // 빈칸 바탕(판 테두리 줄은 옅은 회색)
  if (inset > 0) {
    ctx.fillStyle = '#efebe5'
    ctx.fillRect(ox, oy, W, H)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(ox + inset * s, oy + inset * s, W - 2 * inset * s, H - 2 * inset * s)
  } else {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(ox, oy, W, H)
  }
  ctx.fillStyle = '#e9e4dc'
  const dot = Math.max(1, s * 0.12)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      if (cells[r * cols + c] === EMPTY) {
        ctx.beginPath()
        ctx.arc(ox + c * s + s / 2, oy + r * s + s / 2, dot, 0, Math.PI * 2)
        ctx.fill()
      }

  // 칸 색
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = cells[r * cols + c]
      if (v === EMPTY) continue
      ctx.fillStyle = colors[v].hex
      ctx.fillRect(ox + c * s, oy + r * s, s, s)
    }
  }

  // 없는 색: 오른쪽 위 빨간 삼각형
  if (o.missing) {
    ctx.fillStyle = '#e11d48'
    const t = Math.max(3, s * 0.4)
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const v = cells[r * cols + c]
        if (v === EMPTY || !o.missing(v)) continue
        const x = ox + (c + 1) * s, y = oy + r * s
        ctx.beginPath()
        ctx.moveTo(x - t, y)
        ctx.lineTo(x, y)
        ctx.lineTo(x, y + t)
        ctx.closePath()
        ctx.fill()
      }
  }

  // 키링 고리 빈칸: 빨간 동그라미(여기에 고리를 끼움)
  if (o.hole) {
    ctx.strokeStyle = '#e11d48'
    ctx.lineWidth = Math.max(1.5, s * 0.14)
    ctx.beginPath()
    ctx.arc(ox + o.hole.col * s + s / 2, oy + o.hole.row * s + s / 2, s * 0.32, 0, Math.PI * 2)
    ctx.stroke()
  }

  if (o.showCodes) drawCodes(ctx, o, offsetX, offsetY)

  // 굵은 선 자리: 판 테두리 안쪽부터 5칸마다 굵은 실선, 10칸마다 더 굵은 실선
  const iw = cols - 2 * inset, ih = rows - 2 * inset
  const isMajor = (i: number, n: number) => i >= inset && i <= n - inset && (i - inset) % 10 === 0
  const isHalf = (i: number, n: number) => i > inset && i < n - inset && (i - inset) % 10 === 5

  // 칸 선
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(0,0,0,.14)'
  ctx.beginPath()
  for (let c = 1; c < cols; c++) if (!isMajor(c, cols) && !isHalf(c, cols)) { ctx.moveTo(ox + c * s + 0.5, oy); ctx.lineTo(ox + c * s + 0.5, oy + H) }
  for (let r = 1; r < rows; r++) if (!isMajor(r, rows) && !isHalf(r, rows)) { ctx.moveTo(ox, oy + r * s + 0.5); ctx.lineTo(ox + W, oy + r * s + 0.5) }
  ctx.stroke()

  // 5칸 굵은 실선
  ctx.lineWidth = Math.max(1.5, s * 0.08)
  ctx.strokeStyle = 'rgba(0,0,0,.5)'
  ctx.beginPath()
  for (let c = 1; c < cols; c++) if (isHalf(c, cols)) { ctx.moveTo(ox + c * s, oy + inset * s); ctx.lineTo(ox + c * s, oy + H - inset * s) }
  for (let r = 1; r < rows; r++) if (isHalf(r, rows)) { ctx.moveTo(ox + inset * s, oy + r * s); ctx.lineTo(ox + W - inset * s, oy + r * s) }
  ctx.stroke()

  // 10칸 더 굵은 선
  ctx.lineWidth = Math.max(2.5, s * 0.14)
  ctx.strokeStyle = 'rgba(0,0,0,.75)'
  ctx.beginPath()
  if (inset > 0) {
    for (let c = inset; c <= cols - inset; c++) if (isMajor(c, cols)) { ctx.moveTo(ox + c * s, oy + inset * s); ctx.lineTo(ox + c * s, oy + H - inset * s) }
    for (let r = inset; r <= rows - inset; r++) if (isMajor(r, rows)) { ctx.moveTo(ox + inset * s, oy + r * s); ctx.lineTo(ox + W - inset * s, oy + r * s) }
    // 안쪽 칸 수가 10의 배수가 아니어도 안쪽 테두리는 닫는다
    ctx.rect(ox + inset * s, oy + inset * s, iw * s, ih * s)
  } else {
    for (let c = 10; c < cols; c += 10) { ctx.moveTo(ox + c * s, oy); ctx.lineTo(ox + c * s, oy + H) }
    for (let r = 10; r < rows; r += 10) { ctx.moveTo(ox, oy + r * s); ctx.lineTo(ox + W, oy + r * s) }
  }
  ctx.stroke()

  // 판 경계 점선
  if (boardCells > 0 && (cols > boardCells || rows > boardCells)) {
    ctx.lineWidth = Math.max(2, s * 0.14)
    ctx.strokeStyle = '#2563eb'
    ctx.setLineDash([s * 0.6, s * 0.4])
    ctx.beginPath()
    for (let c = boardCells; c < cols; c += boardCells) { ctx.moveTo(ox + c * s, oy - m * 0.5); ctx.lineTo(ox + c * s, oy + H + m * 0.5) }
    for (let r = boardCells; r < rows; r += boardCells) { ctx.moveTo(ox - m * 0.5, oy + r * s); ctx.lineTo(ox + W + m * 0.5, oy + r * s) }
    ctx.stroke()
    ctx.setLineDash([])
  }

  // 바깥 테두리
  ctx.lineWidth = Math.max(1.5, s * 0.08)
  ctx.strokeStyle = 'rgba(0,0,0,.75)'
  ctx.strokeRect(ox, oy, W, H)

  // 눈금(1, 5, 10, 15, …, 마지막 칸)
  ctx.fillStyle = '#57534e'
  ctx.font = `700 ${Math.max(10, Math.round(s * 0.85))}px ui-sans-serif, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // 1판 도안은 판 테두리 안쪽을 1번으로 센다(실제 판의 실선 칸과 같게)
  const ticks = patternTicks
  for (const c of ticks(cols - 2 * inset)) {
    const x = ox + (c + inset - 0.5) * s
    ctx.fillText(String(c), x, oy - m / 2)
    ctx.fillText(String(c), x, oy + H + m / 2)
  }
  for (const r of ticks(rows - 2 * inset)) {
    const y = oy + (r + inset - 0.5) * s
    ctx.fillText(String(r), ox - m / 2, y)
    ctx.fillText(String(r), ox + W + m / 2, y)
  }
  ctx.restore()
}

/** 칸마다 색번호 글자(화면에선 확대했을 때만 겹쳐 보여 준다). */
export function drawCodes(ctx: CanvasRenderingContext2D, o: DrawOptions, offsetX = 0, offsetY = 0) {
  const { cols, rows, cells, colors, cellPx: s } = o
  if (s < 14) return
  const m = marginPx(s)
  const ox = offsetX + m
  const oy = offsetY + m
  ctx.save()
  ctx.font = `700 ${Math.round(s * 0.36)}px ui-sans-serif, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = cells[r * cols + c]
      if (v === EMPTY) continue
      ctx.fillStyle = isLight(colors[v].rgb) ? 'rgba(0,0,0,.78)' : 'rgba(255,255,255,.9)'
      ctx.fillText(colors[v].code, ox + c * s + s / 2, oy + r * s + s / 2 + 0.5)
    }
  ctx.restore()
}

/** 눈금 숫자: 1, 5, 10, 15, …(5칸마다)와 마지막 칸 번호. 마지막 번호가 바로 앞 숫자와 3칸 안이면 앞 숫자를 뺀다(글자 겹침 방지). */
export function patternTicks(n: number): number[] {
  if (n < 1) return []
  const t = [1]
  for (let v = 5; v <= n; v += 5) t.push(v)
  if (t[t.length - 1] !== n) {
    if (n - t[t.length - 1] < 3 && t.length > 1) t.pop()
    t.push(n)
  }
  return t
}

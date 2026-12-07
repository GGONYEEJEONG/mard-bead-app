import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { drawCodes, drawPattern, marginPx, patternCanvasSize, pickCellPx, type DrawColor } from '../lib/drawPattern'

interface Props {
  cols: number
  rows: number
  cells: Int16Array
  colors: readonly DrawColor[]
  boardCells: number
  inset?: number
  missing?: (i: number) => boolean
  hole?: { row: number; col: number } | null
  /** 있으면 칸을 짧게 눌렀을 때(끌지 않고) 그 칸(행, 열)을 알려 준다 */
  onCellTap?: (row: number, col: number) => void
  /** 원본 비교용 사진(있으면 '원본' 상태일 때 같은 자리에 보여 줌) */
  original?: string
  showOriginal: boolean
}

interface View {
  scale: number
  tx: number
  ty: number
}

const MAX_SCALE_FACTOR = 12
/** 화면에서 한 칸이 이 크기(px) 이상일 때만 색번호를 보여 준다 */
const CODE_MIN_PX = 16
/** 이만큼(px) 안에서 떼면 '누르기'로 본다 */
const TAP_SLOP = 6

/** 도안 격자: 두 손가락 확대·한 손가락 이동, 마우스 휠 확대. 확대하면 칸의 색번호가 읽힌다. */
export function PatternGrid({ cols, rows, cells, colors, boardCells, inset = 0, missing, hole, onCellTap, original, showOriginal }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const codesRef = useRef<HTMLCanvasElement>(null)
  const cellPx = pickCellPx(cols, rows)
  const [cw, ch] = patternCanvasSize({ cols, rows, cellPx })
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 })
  const fitScale = useRef(1)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; midX: number; midY: number; view: View } | null>(null)

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    cv.width = cw
    cv.height = ch
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, cw, ch)
    drawPattern(ctx, { cols, rows, cells, colors, cellPx, boardCells, inset, missing, hole, showCodes: false })
    const cc = codesRef.current
    const cctx = cc?.getContext('2d')
    if (cc && cctx) {
      cc.width = cw
      cc.height = ch
      cctx.clearRect(0, 0, cw, ch)
      drawCodes(cctx, { cols, rows, cells, colors, cellPx, boardCells, showCodes: true })
    }
  }, [cols, rows, cells, colors, cellPx, boardCells, inset, missing, hole, cw, ch])

  const fit = useCallback(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const s = Math.min(wrap.clientWidth / cw, wrap.clientHeight / ch)
    fitScale.current = s
    setView({ scale: s, tx: (wrap.clientWidth - cw * s) / 2, ty: (wrap.clientHeight - ch * s) / 2 })
  }, [cw, ch])
  useLayoutEffect(fit, [fit])

  const clampScale = (s: number) => Math.min(fitScale.current * MAX_SCALE_FACTOR, Math.max(fitScale.current * 0.8, s))
  const zoomAt = (v: View, factor: number, px: number, py: number): View => {
    const scale = clampScale(v.scale * factor)
    const k = scale / v.scale
    return { scale, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k }
  }
  const local = (e: { clientX: number; clientY: number }) => {
    const b = wrapRef.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }

  const tap = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const onDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const p0 = local(e)
    pointers.current.set(e.pointerId, p0)
    tap.current = pointers.current.size === 1 ? { ...p0, moved: false } : null
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2, view }
    }
  }
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const cur = local(e)
    pointers.current.set(e.pointerId, cur)
    if (tap.current && Math.hypot(cur.x - tap.current.x, cur.y - tap.current.y) > TAP_SLOP) tap.current.moved = true
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const p = pinch.current
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2
      const z = zoomAt(p.view, dist / Math.max(1, p.dist), p.midX, p.midY)
      setView({ ...z, tx: z.tx + midX - p.midX, ty: z.ty + midY - p.midY })
    } else if (pointers.current.size === 1) {
      setView((v) => ({ ...v, tx: v.tx + cur.x - prev.x, ty: v.ty + cur.y - prev.y }))
    }
  }
  const onUp = (e: React.PointerEvent) => {
    const t = tap.current
    if (t && !t.moved && onCellTap && e.type === 'pointerup' && pointers.current.size === 1) {
      // 화면 좌표 → 캔버스 좌표 → 칸
      const m = marginPx(cellPx)
      const c = Math.floor(((t.x - view.tx) / view.scale - m) / cellPx)
      const r = Math.floor(((t.y - view.ty) / view.scale - m) / cellPx)
      if (r >= 0 && c >= 0 && r < rows && c < cols) onCellTap(r, c)
    }
    tap.current = null
    pointers.current.delete(e.pointerId)
    pinch.current = null
  }

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = local(e)
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * 0.0015), p.x, p.y))
    }
    wrap.addEventListener('wheel', onWheel, { passive: false })
    return () => wrap.removeEventListener('wheel', onWheel)
  })

  const zoomBtn = (factor: number) => {
    const wrap = wrapRef.current!
    setView((v) => zoomAt(v, factor, wrap.clientWidth / 2, wrap.clientHeight / 2))
  }

  return (
    <div className="pgrid">
      <div
        ref={wrapRef}
        className="pgrid-view"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={fit}
      >
        <canvas
          ref={canvasRef}
          style={{ width: cw, height: ch, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`, visibility: showOriginal ? 'hidden' : 'visible' }}
          aria-label={`도안 ${cols}×${rows}칸`}
          role="img"
        />
        <canvas
          ref={codesRef}
          aria-hidden="true"
          style={{ width: cw, height: ch, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`, visibility: !showOriginal && cellPx * view.scale >= CODE_MIN_PX ? 'visible' : 'hidden' }}
        />
        {showOriginal && original && <img className="pgrid-original" src={original} alt="원본 사진" draggable={false} />}
      </div>
      <div className="pgrid-tools">
        <button type="button" className="icon-btn" aria-label="축소" onClick={() => zoomBtn(1 / 1.5)}>−</button>
        <button type="button" className="icon-btn" aria-label="확대" onClick={() => zoomBtn(1.5)}>+</button>
        <button type="button" className="btn small" onClick={fit}>맞춤</button>
      </div>
    </div>
  )
}

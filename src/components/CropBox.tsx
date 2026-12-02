import { useRef } from 'react'
import type { CropRect } from '../lib/loadImage'

interface Props {
  src: string
  imgW: number
  imgH: number
  rect: CropRect
  onChange: (r: CropRect) => void
}

type Drag =
  | { kind: 'move'; startX: number; startY: number; orig: CropRect }
  | { kind: 'corner'; fx: number; fy: number } // 고정된 반대쪽 모서리
  | { kind: 'new'; fx: number; fy: number }

const MIN = 8 // 이미지 px
const HANDLE_HIT = 28 // 화면 px

/** 사진 위에서 자를 영역 정하기: 안쪽을 끌면 이동, 모서리를 끌면 크기, 바깥을 끌면 새로 그리기. */
export function CropBox({ src, imgW, imgH, rect, onChange }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  const toImg = (e: React.PointerEvent) => {
    const b = boxRef.current!.getBoundingClientRect()
    const k = imgW / b.width
    return { x: Math.min(imgW, Math.max(0, (e.clientX - b.left) * k)), y: Math.min(imgH, Math.max(0, (e.clientY - b.top) * k)), k }
  }
  const fromCorners = (ax: number, ay: number, bx: number, by: number): CropRect => {
    const x = Math.min(ax, bx), y = Math.min(ay, by)
    return { x, y, w: Math.max(MIN, Math.abs(bx - ax)), h: Math.max(MIN, Math.abs(by - ay)) }
  }
  const clamp = (r: CropRect): CropRect => {
    const w = Math.min(r.w, imgW), h = Math.min(r.h, imgH)
    return { x: Math.min(Math.max(0, r.x), imgW - w), y: Math.min(Math.max(0, r.y), imgH - h), w, h }
  }

  const onDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y, k } = toImg(e)
    const hit = HANDLE_HIT * k
    const corners: Array<[number, number, number, number]> = [
      [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h],
      [rect.x + rect.w, rect.y, rect.x, rect.y + rect.h],
      [rect.x, rect.y + rect.h, rect.x + rect.w, rect.y],
      [rect.x + rect.w, rect.y + rect.h, rect.x, rect.y],
    ]
    for (const [cx, cy, fx, fy] of corners) {
      if (Math.abs(x - cx) < hit && Math.abs(y - cy) < hit) {
        drag.current = { kind: 'corner', fx, fy }
        return
      }
    }
    if (x > rect.x && x < rect.x + rect.w && y > rect.y && y < rect.y + rect.h) {
      drag.current = { kind: 'move', startX: x, startY: y, orig: rect }
    } else {
      drag.current = { kind: 'new', fx: x, fy: y }
    }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const { x, y } = toImg(e)
    if (d.kind === 'move') onChange(clamp({ ...d.orig, x: d.orig.x + x - d.startX, y: d.orig.y + y - d.startY }))
    else onChange(clamp(fromCorners(d.fx, d.fy, x, y)))
  }
  const onUp = () => {
    drag.current = null
  }

  const pct = (v: number, total: number) => `${(v / total) * 100}%`
  return (
    <div
      ref={boxRef}
      className="crop"
      style={{ aspectRatio: `${imgW} / ${imgH}` }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <img src={src} alt="올린 사진" draggable={false} />
      <div
        className="crop-rect"
        style={{ left: pct(rect.x, imgW), top: pct(rect.y, imgH), width: pct(rect.w, imgW), height: pct(rect.h, imgH) }}
      >
        <i className="h tl" />
        <i className="h tr" />
        <i className="h bl" />
        <i className="h br" />
      </div>
    </div>
  )
}

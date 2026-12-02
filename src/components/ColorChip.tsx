import { memo } from 'react'
import type { BeadColor } from '../lib/palette'

interface Props {
  color: BeadColor
  owned: boolean
  onToggle: (code: string) => void
}

/** 색 칩 하나. 미보유는 색 면만 반투명, 보유는 선명 + 테두리 + 체크. 색번호는 아래쪽 흰 띠 위에 항상 선명하게. */
export const ColorChip = memo(function ColorChip({ color, owned, onToggle }: Props) {
  return (
    <li className="chip-cell">
      <button
        type="button"
        className={owned ? 'chip is-owned' : 'chip'}
        aria-pressed={owned}
        aria-label={`${color.code} ${color.nameZh} ${owned ? '보유함' : '없음'}`}
        onClick={() => onToggle(color.code)}
      >
        <span className="chip-swatch" style={{ backgroundColor: color.hex }} />
        <span className="chip-band">{color.code}</span>
        {owned && (
          <span className="chip-check" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="14" height="14">
              <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        )}
      </button>
      <span className="chip-name" lang="zh">
        {color.nameZh}
      </span>
    </li>
  )
})

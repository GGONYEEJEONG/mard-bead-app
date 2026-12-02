import type { BeadColor } from '../lib/palette'
import type { UsedColor } from '../lib/summary'

interface Props {
  items: UsedColor[]
  colors: readonly BeadColor[]
}

/** 비즈 목록: 색 칩·번호·HEX·개수·보유 여부. 없는 색은 빨갛게, 1,000알 넘는 색은 경고. */
export function BeadList({ items, colors }: Props) {
  return (
    <ul className="beads">
      {items.map((u) => {
        const c = colors[u.index]
        return (
          <li key={u.index} className={u.owned ? 'bead' : 'bead is-missing'}>
            <span className="bead-chip" style={{ backgroundColor: c.hex }} />
            <span className="bead-code">{c.code}</span>
            <span className="bead-hex">{c.hex.toUpperCase()}</span>
            <span className="bead-count">
              {u.count.toLocaleString('ko-KR')}알
              {u.overSet && <em className="bead-warn">1,000알 넘음</em>}
            </span>
            <span className={u.owned ? 'bead-badge' : 'bead-badge is-missing'}>{u.owned ? '보유' : '없음'}</span>
          </li>
        )
      })}
    </ul>
  )
}

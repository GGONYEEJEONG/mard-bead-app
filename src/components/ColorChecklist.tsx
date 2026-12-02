import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { normalizeCode, palette } from '../lib/palette'
import { useInventory } from '../store/inventory'
import { ColorChip } from './ColorChip'
import { ShareDialog } from './ShareDialog'

const ALL = '전체'
const allCodes = palette.colors.map((c) => c.code)
const UNDO_MS = 5000

interface Toast {
  message: string
  undo?: Set<string>
}

export function ColorChecklist() {
  const { owned, toggle, setMany, replace, saveError } = useInventory(allCodes, palette.setId)
  const [seriesFilter, setSeriesFilter] = useState<string>(ALL)
  const [ownedOnly, setOwnedOnly] = useState(false)
  const [query, setQuery] = useState('')
  // '가진 색만'에서 해제한 칩은 필터를 바꾸기 전까지 남겨 둔다(실수 탭 복구용).
  const [keepVisible, setKeepVisible] = useState<Set<string>>(new Set())
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialog, setDialog] = useState<'export' | 'import' | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const changeFilter = <T,>(setter: (v: T) => void) => (v: T) => {
    setKeepVisible(new Set())
    setter(v)
  }

  const showToast = useCallback((t: Toast) => {
    window.clearTimeout(toastTimer.current)
    setToast(t)
    toastTimer.current = window.setTimeout(() => setToast(null), UNDO_MS)
  }, [])
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const onToggle = useCallback(
    (code: string) => {
      if (ownedOnly) setKeepVisible((prev) => new Set(prev).add(code))
      toggle(code)
    },
    [ownedOnly, toggle],
  )

  const bulk = (codes: string[], value: boolean, label: string) => {
    const before = setMany(codes, value)
    showToast({ message: `${label} ${value ? '선택' : '해제'}했어요.`, undo: before })
  }

  const undo = () => {
    if (toast?.undo) replace(toast.undo)
    window.clearTimeout(toastTimer.current)
    setToast(null)
  }

  const onImport = (codes: string[], overwrite: boolean, unknown: string[]) => {
    const before = owned
    const next = overwrite ? new Set(codes) : new Set([...owned, ...codes])
    replace(next)
    setDialog(null)
    const skipped = unknown.length
      ? ` ${unknown.length}개는 모르는 색번호라 건너뛰었어요: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ' …' : ''}`
      : ''
    showToast({ message: `${codes.length}색을 ${overwrite ? '덮어썼어요' : '합쳤어요'}.${skipped}`, undo: before })
  }

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of palette.series) m.set(s.key, s.colors.reduce((n, c) => n + (owned.has(c.code) ? 1 : 0), 0))
    return m
  }, [owned])

  const visible = useMemo(() => {
    const q = query.trim()
    const qCode = normalizeCode(q)
    const qHex = q.replace(/^#/, '').toUpperCase()
    // '#'로 시작하거나 4자리 이상일 때만 HEX로 찾는다(A1, B12 같은 색번호와 헷갈리지 않게)
    const isHexQuery = /^[0-9A-F]+$/.test(qHex) && (q.startsWith('#') || qHex.length >= 4)
    return palette.series
      .filter((s) => seriesFilter === ALL || s.key === seriesFilter)
      .map((s) => ({
        ...s,
        shown: s.colors.filter(
          (c) =>
            (!ownedOnly || owned.has(c.code) || keepVisible.has(c.code)) &&
            (!q || c.code.startsWith(qCode) || (isHexQuery && c.hex.toUpperCase().includes(qHex))),
        ),
      }))
      .filter((s) => s.shown.length > 0)
  }, [seriesFilter, ownedOnly, query, owned, keepVisible])

  return (
    <div className="checklist">
      <header className="top">
        <div className="top-row">
          <h1>내 색</h1>
          <p className="summary">
            보유 <strong>{owned.size}</strong> / {palette.colors.length}색
          </p>
          <div className="menu-wrap">
            <button type="button" className="icon-btn" aria-label="메뉴" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
              <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                <circle cx="4" cy="10" r="1.8" fill="currentColor" />
                <circle cx="10" cy="10" r="1.8" fill="currentColor" />
                <circle cx="16" cy="10" r="1.8" fill="currentColor" />
              </svg>
            </button>
            {menuOpen && (
              <>
                <div className="menu-scrim" onClick={() => setMenuOpen(false)} />
                <ul className="menu" role="menu">
                  <MenuItem label="모두 선택" onPick={() => { setMenuOpen(false); bulk(allCodes, true, '모든 색을') }} />
                  <MenuItem label="모두 해제" onPick={() => { setMenuOpen(false); bulk(allCodes, false, '모든 색을') }} />
                  <MenuItem label="내보내기" onPick={() => { setMenuOpen(false); setDialog('export') }} />
                  <MenuItem label="가져오기" onPick={() => { setMenuOpen(false); setDialog('import') }} />
                </ul>
              </>
            )}
          </div>
        </div>
        <div className="tools">
          <input
            className="search"
            type="search"
            placeholder="색번호·HEX 찾기"
            value={query}
            onChange={(e) => changeFilter(setQuery)(e.target.value)}
            aria-label="색 찾기"
          />
          <label className="switch">
            <input type="checkbox" checked={ownedOnly} onChange={(e) => changeFilter(setOwnedOnly)(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            가진 색만
          </label>
        </div>
        <nav className="tabs" aria-label="계열">
          <button
            type="button"
            className={seriesFilter === ALL ? 'tab is-active' : 'tab'}
            aria-pressed={seriesFilter === ALL}
            onClick={() => changeFilter(setSeriesFilter)(ALL)}
          >
            전체
          </button>
          {palette.series.map((s) => (
            <button
              key={s.key}
              type="button"
              className={seriesFilter === s.key ? 'tab is-active' : 'tab'}
              aria-pressed={seriesFilter === s.key}
              aria-label={`${s.key} ${s.label} ${counts.get(s.key)}/${s.colors.length}`}
              onClick={() => changeFilter(setSeriesFilter)(s.key)}
            >
              <b>{s.key}</b>
              <span className="tab-count">
                {counts.get(s.key)}/{s.colors.length}
              </span>
            </button>
          ))}
        </nav>
      </header>

      {saveError && <p className="notice">이 브라우저에서는 저장이 안 돼요. 메뉴의 '내보내기'로 따로 보관해 주세요.</p>}

      <main>
        {visible.length === 0 && (
          <p className="empty">
            {ownedOnly && owned.size === 0 ? '아직 체크한 색이 없어요. 칩을 눌러 가진 색을 표시해 주세요.' : '조건에 맞는 색이 없어요.'}
          </p>
        )}
        {visible.map((s) => {
          const n = counts.get(s.key) ?? 0
          const codes = s.colors.map((c) => c.code)
          return (
            <section key={s.key} className="series">
              <div className="series-head">
                <h2>
                  <span className="series-key">{s.key}</span>
                  {s.label}
                  <span className="series-count">
                    {n}/{s.colors.length}
                  </span>
                </h2>
                <div className="series-actions">
                  <button type="button" onClick={() => bulk(codes, true, `${s.key}계열을`)} disabled={n === s.colors.length}>
                    전체 선택
                  </button>
                  <button type="button" onClick={() => bulk(codes, false, `${s.key}계열을`)} disabled={n === 0}>
                    해제
                  </button>
                </div>
              </div>
              <ul className="grid">
                {s.shown.map((c) => (
                  <ColorChip key={c.code} color={c} owned={owned.has(c.code)} onToggle={onToggle} />
                ))}
              </ul>
            </section>
          )
        })}
      </main>

      <footer className="credit">
        색은 화면용 근사값이라 실제 비즈와 다를 수 있습니다.
        <br />
        Color data from{' '}
        <a href="https://beiyapd.com/color-data" target="_blank" rel="noreferrer">
          beiyapd.com/color-data
        </a>{' '}
        ·{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0
        </a>{' '}
        · 값 수정 없음
      </footer>

      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.undo && (
            <button type="button" onClick={undo}>
              되돌리기
            </button>
          )}
        </div>
      )}

      <ShareDialog mode={dialog} owned={owned} onClose={() => setDialog(null)} onImport={onImport} />
    </div>
  )
}

function MenuItem({ label, onPick }: { label: string; onPick: () => void }) {
  return (
    <li role="none">
      <button type="button" role="menuitem" onClick={onPick}>
        {label}
      </button>
    </li>
  )
}

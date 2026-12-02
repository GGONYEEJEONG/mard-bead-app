import { useState } from 'react'
import { ColorChecklist } from './components/ColorChecklist'
import { PatternMaker } from './components/PatternMaker'

type Tab = 'colors' | 'pattern'
const TAB_KEY = 'beads.tab.v1'

function readTab(): Tab {
  try {
    return localStorage.getItem(TAB_KEY) === 'pattern' ? 'pattern' : 'colors'
  } catch {
    return 'colors'
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>(readTab)
  const go = (t: Tab) => {
    setTab(t)
    try {
      localStorage.setItem(TAB_KEY, t)
    } catch {
      /* 저장 안 돼도 동작 */
    }
    window.scrollTo(0, 0)
  }
  return (
    <div className="app">
      {/* 탭을 바꿔도 만든 도안이 사라지지 않게 둘 다 띄워 두고 숨긴다 */}
      <div hidden={tab !== 'colors'}>
        <ColorChecklist />
      </div>
      <div hidden={tab !== 'pattern'}>
        <PatternMaker active={tab === 'pattern'} />
      </div>
      <nav className="appnav" aria-label="화면">
        <button type="button" className={tab === 'colors' ? 'is-active' : ''} aria-current={tab === 'colors' ? 'page' : undefined} onClick={() => go('colors')}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="7" cy="7" r="3.2" fill="currentColor" /><circle cx="17" cy="7" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="7" cy="17" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="17" cy="17" r="3.2" fill="currentColor" /></svg>
          내 색
        </button>
        <button type="button" className={tab === 'pattern' ? 'is-active' : ''} aria-current={tab === 'pattern' ? 'page' : undefined} onClick={() => go('pattern')}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 3.5v17M14.5 3.5v17" stroke="currentColor" strokeWidth="1.2" /></svg>
          도안 만들기
        </button>
      </nav>
    </div>
  )
}

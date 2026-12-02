import { useEffect, useRef, useState } from 'react'
import { palette } from '../lib/palette'
import { parseImport, toExportJson, toShareCode } from '../store/inventory'

const validCodes = new Set(palette.colors.map((c) => c.code))
const order = palette.colors.map((c) => c.code)

interface Props {
  mode: 'export' | 'import' | null
  owned: ReadonlySet<string>
  onClose: () => void
  /** 가져오기 적용. 되돌리기 알림은 부모가 띄운다. */
  onImport: (codes: string[], overwrite: boolean, unknown: string[]) => void
}

export function ShareDialog({ mode, owned, onClose, onImport }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [overwrite, setOverwrite] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (mode && !d.open) d.showModal()
    if (!mode && d.open) d.close()
  }, [mode])

  const shareCode = toShareCode(owned, order, palette.sharePrefix)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareCode)
      setCopied(true)
    } catch {
      setError('복사가 막혀 있어요. 위 글을 길게 눌러 직접 복사해 주세요.')
    }
  }

  const download = () => {
    const blob = new Blob([toExportJson(owned, order, palette.setId)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const d = new Date()
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
    a.href = url
    a.download = `${palette.sharePrefix}-내색-${ymd}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const openFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 1_000_000) {
      setError('파일이 너무 커요. 내보내기로 만든 파일을 골라 주세요.')
      return
    }
    setText(await file.text())
    setError('')
  }

  const apply = () => {
    const { codes, unknown } = parseImport(text, validCodes)
    if (codes.length === 0) {
      setError(unknown.length ? `알아볼 수 있는 색번호가 없어요: ${unknown.slice(0, 5).join(', ')}` : '붙여 넣은 내용이 없어요.')
      return
    }
    onImport(codes, overwrite, unknown)
  }

  const handleClose = () => {
    setText('')
    setCopied(false)
    setError('')
    setOverwrite(false)
    onClose()
  }

  return (
    <dialog ref={ref} className="sheet" onClose={handleClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      {mode === 'export' && (
        <div className="sheet-body">
          <h2>내보내기</h2>
          <p className="sheet-help">아래 코드를 복사해 다른 기기의 '가져오기'에 붙여 넣으세요. 보유 {owned.size}색이 들어 있어요.</p>
          <textarea className="code-box" readOnly value={shareCode} rows={4} onFocus={(e) => e.currentTarget.select()} />
          <div className="sheet-actions">
            <button type="button" className="btn primary" onClick={copy}>
              {copied ? '복사했어요' : '코드 복사'}
            </button>
            <button type="button" className="btn" onClick={download}>
              파일로 저장
            </button>
          </div>
        </div>
      )}
      {mode === 'import' && (
        <div className="sheet-body">
          <h2>가져오기</h2>
          <p className="sheet-help">내보내기 코드(MARD221:A1,A3…)나 색번호 목록을 붙여 넣거나, 저장한 파일을 여세요.</p>
          <textarea
            className="code-box"
            rows={4}
            value={text}
            placeholder={`${palette.sharePrefix}:A1,A3,H7`}
            onChange={(e) => {
              setText(e.target.value)
              setError('')
            }}
          />
          <label className="btn file-btn">
            파일 열기
            <input type="file" accept=".json,.txt,application/json,text/plain" onChange={(e) => openFile(e.target.files?.[0])} />
          </label>
          <fieldset className="radio-row">
            <legend className="sr-only">가져오는 방법</legend>
            <label>
              <input type="radio" name="merge" checked={!overwrite} onChange={() => setOverwrite(false)} /> 합치기
            </label>
            <label>
              <input type="radio" name="merge" checked={overwrite} onChange={() => setOverwrite(true)} /> 덮어쓰기
            </label>
          </fieldset>
          <div className="sheet-actions">
            <button type="button" className="btn primary" onClick={apply}>
              가져오기
            </button>
          </div>
        </div>
      )}
      {error && <p className="sheet-error">{error}</p>}
      <button type="button" className="sheet-close" aria-label="닫기" onClick={() => ref.current?.close()}>
        ✕
      </button>
    </dialog>
  )
}

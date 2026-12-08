import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { exportPatternPng, downloadBlob } from '../lib/exportPng'
import { cropPixels, loadImageFile, type CropRect } from '../lib/loadImage'
import { palette } from '../lib/palette'
import { BOARD_MARGIN, gridSize, boardsNeeded, type PatternOptions } from '../lib/pattern'
import { KEYRING, pad, placeHoleAt } from '../lib/keyring'
import { rgbToLab } from '../lib/color'
import { makePattern } from '../lib/patternClient'
import type { PatternData, RunResult } from '../lib/runPattern'
import { BOARD_KEY, SETTINGS, approxCm, parseBoardCells } from '../lib/settings'
import { summarize } from '../lib/summary'
import { STORAGE_KEY, parseStored } from '../store/inventory'
import { BeadList } from './BeadList'
import { CropBox } from './CropBox'
import { PatternGrid } from './PatternGrid'

const validCodes = new Set(palette.colors.map((c) => c.code))

function readBoardCells(): number {
  try {
    return parseBoardCells(localStorage.getItem(BOARD_KEY))
  } catch {
    return SETTINGS.boardCells
  }
}

function saveBoardCells(n: number) {
  try {
    localStorage.setItem(BOARD_KEY, String(n))
  } catch {
    /* 저장이 막힌 브라우저면 이번에만 쓴다 */
  }
}

function readOwned(): Set<string> {
  try {
    return parseStored(localStorage.getItem(STORAGE_KEY), validCodes)
  } catch {
    return new Set()
  }
}

interface Source {
  canvas: HTMLCanvasElement
  url: string
  name: string
}

interface Made {
  result: RunResult
  owned: Set<string>
  boardCells: number
  /** 1판 도안이면 판 테두리 칸 수, 아니면 0 */
  inset: number
  /** 그림에 맞춤으로 만들었는지 */
  fit: boolean
  purpose: Purpose
  originalUrl: string
  /** 만들 때의 설정(바뀌었는지 비교용) */
  key: string
}

type Which = 'mine' | 'recommended'
type Purpose = 'wall' | 'keyring'
const PURPOSE_LABEL: Record<Purpose, string> = { wall: '벽 부착', keyring: '키링' }
/** 고리 고르기 화면에서 몸통 둘레에 두는 빈칸 */
const PICK_PAD = 3
/** 어두운 비즈(눈·입·윤곽선 색) */
const darkBead = palette.colors.map((c) => rgbToLab(c.rgb)[0] < 40)
const isDarkBead = (v: number) => darkBead[v]

/** 고른 자리에 구멍을 낸 키링 도안(못 붙이면 null) */
function withPick(pd: PatternData, pick: { row: number; col: number }) {
  if (!pd.body || pd.tabColor === undefined) return null
  const h = placeHoleAt(pd.body, pick.row, pick.col, pd.tabColor, isDarkBead)
  if (h.tooFar) return null
  const counts = new Int32Array(pd.counts.length)
  let total = 0
  for (const v of h.cells) if (v !== -1) { counts[v]++; total++ }
  return { data: { ...pd, cells: h.cells, cols: h.cols, rows: h.rows, hole: h.hole, counts, total } as PatternData, off: [h.offRow, h.offCol] as const, face: h.face }
}

const borderChoices = palette.colors.filter((c) => c.series === 'H' || c.code === KEYRING.borderCode)
/** 윤곽선 색 고르기: 손도안에서 자주 쓰는 짙은 색들(데이터에 있는 것만). 이름은 공식 이름이 아니라 색을 설명하는 한글 */
const outlineChoices = ([['H7', '검정'], ['H16', '아주 짙은 검정'], ['H6', '짙은 회색'], ['F11', '짙은 갈색']] as const)
  .map(([code, label]) => ({ c: palette.colors.find((x) => x.code === code), label }))
  .filter((o): o is { c: NonNullable<typeof o.c>; label: (typeof o)['label'] } => !!o.c)


/** 그림자 정리 선택지: 사진의 그늘을 그대로 / 연하게 / 없애기 */
const SHADOW_CHOICES: ReadonlyArray<[NonNullable<PatternOptions['shadow']>, string]> = [['keep', '그대로'], ['soft', '연하게'], ['remove', '없애기']]

export function PatternMaker({ active }: { active: boolean }) {
  const [owned, setOwned] = useState<Set<string>>(readOwned)
  const [source, setSource] = useState<Source | null>(null)
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 })
  const [purpose, setPurpose] = useState<Purpose>('wall')
  const [sizeKey, setSizeKey] = useState<string>('board')
  const [keySize, setKeySize] = useState<string>('m')
  const [keyCustom, setKeyCustom] = useState('35')
  const [border, setBorder] = useState(true)
  const [borderCode, setBorderCode] = useState<string>(KEYRING.borderCode)
  const [hook, setHook] = useState(true)
  /** 스타일: 윤곽선 색('' = 원본대로), 윤곽 안쪽 그림자 */
  const [outlineCode, setOutlineCode] = useState('')
  const [shade, setShade] = useState(false)
  /** 사용자가 고른 고리 자리(몸통 격자 기준), null = 자동 */
  const [pick, setPick] = useState<{ row: number; col: number } | null>(null)
  const [picking, setPicking] = useState(false)
  const [pickMsg, setPickMsg] = useState('')
  const [custom, setCustom] = useState('120')
  const [maxColors, setMaxColors] = useState<number>(0)
  const [cleanLone, setCleanLone] = useState(true)
  const [removeBg, setRemoveBg] = useState(true)
  const [removeRim, setRemoveRim] = useState(true)
  const [bgTol, setBgTol] = useState<number>(SETTINGS.bgTolerance.default)
  const [sampling, setSampling] = useState<PatternOptions['sampling']>('dominant')
  const [shadow, setShadow] = useState<NonNullable<PatternOptions['shadow']>>('remove')
  const [fillBoard, setFillBoard] = useState(false)
  const [boardCells, setBoardCells] = useState<number>(readBoardCells)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState<Made | null>(null)
  const [screen, setScreen] = useState<'setup' | 'result'>('setup')
  const [which, setWhich] = useState<Which>('mine')
  const [showOriginal, setShowOriginal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const topRef = useRef<HTMLDivElement>(null)
  const wide = useWide()

  // '내 색' 탭에서 바꾼 보유 색을 돌아올 때 다시 읽는다
  useEffect(() => {
    if (active) setOwned(readOwned())
  }, [active])

  const openFile = useCallback(async (file: Blob, name = '사진') => {
    setError('')
    try {
      const canvas = await loadImageFile(file, SETTINGS.maxImageSide)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      setSource((prev) => {
        if (prev) URL.revokeObjectURL(prev.url)
        return { canvas, url: blob ? URL.createObjectURL(blob) : '', name }
      })
      setCrop({ x: 0, y: 0, w: canvas.width, h: canvas.height })
      setMade(null)
      setScreen('setup')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  // 붙여넣기(Ctrl+V)
  useEffect(() => {
    if (!active) return
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
      if (file) {
        e.preventDefault()
        void openFile(file, '붙여넣은 사진')
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [active, openFile])

  // 화면 어디에 떨어뜨려도 브라우저가 사진을 새 창으로 열지 않고 여기로 넣는다
  useEffect(() => {
    if (!active) return
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDragOver(false)
      const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'))
      if (file) void openFile(file, file.name)
      else if (e.dataTransfer?.files.length) setError('사진(이미지) 파일만 넣을 수 있어요.')
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [active, openFile])

  const keyring = purpose === 'keyring'
  const keyLong = useMemo(() => {
    const preset = KEYRING.sizes.find((s) => s.key === keySize)
    if (preset) return preset.cells
    const n = Math.round(Number(keyCustom))
    return Number.isFinite(n) ? Math.min(KEYRING.customMax, Math.max(KEYRING.customMin, n)) : KEYRING.customMin
  }, [keySize, keyCustom])

  /** 용도 바꾸기: 키링은 배경 지우기·최대 12색이 기본 */
  const pickPurpose = (p: Purpose) => {
    if (p === purpose) return
    setPurpose(p)
    if (p === 'keyring') {
      setRemoveBg(true)
      setMaxColors(KEYRING.defaultMaxColors)
    } else {
      setMaxColors(0)
    }
  }

  const longSide = useMemo(() => {
    if (sizeKey === 'board') return boardCells
    if (sizeKey === 'fit') return boardCells - 2 * BOARD_MARGIN
    const preset = SETTINGS.wallSizes.find((s) => s.key === sizeKey)
    if (preset) return preset.cells
    const n = Math.round(Number(custom))
    return Number.isFinite(n) ? Math.min(SETTINGS.customMax, Math.max(SETTINGS.customMin, n)) : SETTINGS.customMin
  }, [sizeKey, custom, boardCells])

  const [cols, rows] = gridSize(Math.max(1, crop.w), Math.max(1, crop.h), longSide)
  const boards = boardsNeeded(cols, rows, boardCells)

  /** 도안에 영향을 주는 설정 전부. 바뀌면(이미 한 번 만든 뒤라면) 바로 다시 만든다 */
  const settingsKey = JSON.stringify([
    crop, purpose, keyring ? [keyLong, border, borderCode, hook] : [longSide, sizeKey, boardCells, fillBoard],
    maxColors, cleanLone, removeBg, removeRim, bgTol, sampling, outlineCode, shade, shadow,
  ])
  const busyRef = useRef(false)
  const againRef = useRef(false)

  const make = async (auto = false) => {
    if (!source) return
    // 만드는 중에 설정이 또 바뀌면 끝난 뒤 한 번 더 만든다
    if (busyRef.current) { againRef.current = true; return }
    busyRef.current = true
    setBusy(true)
    setError('')
    const key = settingsKey
    try {
      const pixels = cropPixels(source.canvas, crop)
      const options: PatternOptions = keyring
        ? {
            longSide: keyLong, maxColors, cleanLone, removeBg, bgTolerance: bgTol, sampling, shadow, removeRim,
            keyring: { border: border ? borderCode : null, hook, hookShift: 0 },
            style: { outline: outlineCode || null, shade },
          }
        : { longSide, maxColors, cleanLone, removeBg, bgTolerance: bgTol, sampling, shadow, removeRim, boardFit: sizeKey === 'board' ? boardCells : 0, fillBoard, autoFit: sizeKey === 'fit', style: { outline: outlineCode || null, shade } }
      const ownedNow = readOwned()
      setOwned(ownedNow)
      const result = await makePattern(pixels, options, [...ownedNow])
      // 원본 비교용: 자른 영역 이미지
      const c = document.createElement('canvas')
      c.width = pixels.width
      c.height = pixels.height
      c.getContext('2d')!.putImageData(pixels, 0, 0)
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
      setMade((prev) => {
        if (prev) URL.revokeObjectURL(prev.originalUrl)
        return {
          result,
          owned: ownedNow,
          boardCells,
          inset: !keyring && sizeKey === 'board' ? BOARD_MARGIN : 0,
          fit: !keyring && sizeKey === 'fit',
          purpose,
          originalUrl: blob ? URL.createObjectURL(blob) : '',
          key,
        }
      })
      setPick(null)
      setPicking(false)
      setPickMsg('')
      if (!result.mine) setWhich('recommended')
      else if (!auto) setWhich('mine')
      if (!auto) {
        setShowOriginal(false)
        setScreen('result')
        topRef.current?.scrollIntoView({ block: 'start' })
      }
    } catch (e) {
      setError(`도안을 만들지 못했어요. ${(e as Error).message}`)
    } finally {
      busyRef.current = false
      setBusy(false)
      if (againRef.current) {
        againRef.current = false
        setRetry((n) => n + 1)
      }
    }
  }
  const [retry, setRetry] = useState(0)
  const makeRef = useRef(make)
  useEffect(() => { makeRef.current = make })
  // 한 번 만든 뒤에는 설정을 누르면 바로 다시 만든다(끄는 슬라이더·숫자 입력은 잠깐 멈춘 뒤)
  const madeKey = made?.key
  useEffect(() => {
    if (!madeKey || madeKey === settingsKey) return
    const t = setTimeout(() => void makeRef.current(true), AUTO_DELAY_MS)
    return () => clearTimeout(t)
  }, [settingsKey, madeKey, retry])

  const rawView = made ? (which === 'mine' && made.result.mine ? made.result.mine : made.result.recommended) : null
  // 고리 자리를 직접 골랐으면 그 자리에 구멍(두 도안 모두 같은 자리)
  const picked = useMemo(() => (rawView && pick && made?.purpose === 'keyring' ? withPick(rawView, pick) : null), [rawView, pick, made])
  const view = picked ? picked.data : rawView
  /** 고르기 화면: 고리 붙이기 전 몸통(+ 고른 구멍)에 사방 빈칸 */
  const pickGrid = useMemo(() => {
    if (!picking || !rawView?.body) return null
    const base = picked ? { cells: picked.data.cells, cols: picked.data.cols, rows: picked.data.rows } : rawView.body
    const g = pad(base, PICK_PAD)
    const off = picked ? picked.off : ([0, 0] as const)
    const hole = picked?.data.hole ? { row: picked.data.hole.row + PICK_PAD, col: picked.data.hole.col + PICK_PAD } : null
    return { ...g, hole, off }
  }, [picking, rawView, picked])
  const onPickCell = (r: number, c: number) => {
    if (!pickGrid || !rawView) return
    const next = { row: r - PICK_PAD + pickGrid.off[0], col: c - PICK_PAD + pickGrid.off[1] }
    const res = withPick(rawView, next)
    if (!res) {
      setPickMsg('몸통에서 너무 멀어요. 몸통 가까이 골라 주세요.')
      return
    }
    setPick(next)
    setPickMsg(res.face ? '구멍이 표정에 닿아서 눈·입이 가려질 수 있어요.' : '')
  }
  const summary = useMemo(
    () => (made && view ? summarize(view, view.cols, view.rows, palette.colors, made.owned, made.boardCells, 6, made.inset) : null),
    [made, view],
  )
  const missingFn = useMemo(() => {
    // 보유 색이 하나도 없으면 모든 칸이 '없는 색'이라 표시하지 않는다
    if (!made || which !== 'recommended' || made.owned.size === 0) return undefined
    return (i: number) => !made.owned.has(palette.colors[i].code)
  }, [made, which])
  const ownedChanged = made && (owned.size !== made.owned.size || [...owned].some((c) => !made.owned.has(c)))

  const savePng = async () => {
    if (!made || !view || !summary) return
    setSaving(true)
    try {
      const label = which === 'mine' ? '내 색' : '추천 색'
      const blob = await exportPatternPng({
        title: `${PURPOSE_LABEL[made.purpose]} 도안 (${label})`,
        cols: view.cols,
        rows: view.rows,
        cells: view.cells,
        hole: view.hole,
        colors: palette.colors,
        boardCells: made.boardCells,
        inset: made.inset,
        missing: missingFn,
        summary,
      })
      downloadBlob(blob, `bead-${made.purpose === 'keyring' ? 'keyring' : 'pattern'}-${view.cols}x${view.rows}-${which === 'mine' ? 'mine' : 'recommended'}.png`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // ───────── 화면 ─────────

  const pickInput = (label: string, cls: string, capture?: 'environment') => (
    <label className={cls}>
      {label}
      <input type="file" accept="image/*" capture={capture} onChange={(e) => { const f = e.target.files?.[0]; if (f) void openFile(f, f.name); e.target.value = '' }} />
    </label>
  )

  const dropZone = (
    <div
      className={`drop${dragOver ? ' is-over' : ''}${source ? ' is-compact' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
      onDragLeave={() => setDragOver(false)}
    >
      <svg viewBox="0 0 24 24" width={source ? 22 : 36} height={source ? 22 : 36} aria-hidden="true">
        <path d="M12 16V4m0 0l-4.5 4.5M12 4l4.5 4.5M4 15v3.5A1.5 1.5 0 005.5 20h13a1.5 1.5 0 001.5-1.5V15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="drop-title">{source ? '다른 사진을 여기로 끌어 놓기' : '사진을 여기로 끌어 놓으세요'}</p>
      <div className="drop-actions">
        {pickInput('사진 고르기', 'btn small primary-solid file-btn')}
        {pickInput('카메라', 'btn small file-btn', 'environment')}
      </div>
      {!source && <p className="hint">붙여넣기(Ctrl+V)도 돼요. 사진은 이 기기 안에서만 처리하고 어디에도 보내지 않아요.</p>}
    </div>
  )

  const cropSection = source && (
    <section className="step">
      <div className="step-head">
        <h2>1. 자를 영역</h2>
        <button type="button" className="btn small" onClick={() => setCrop({ x: 0, y: 0, w: source.canvas.width, h: source.canvas.height })}>
          전체
        </button>
      </div>
      <CropBox src={source.url} imgW={source.canvas.width} imgH={source.canvas.height} rect={crop} onChange={setCrop} />
      <p className="hint">네모 안을 끌면 이동, 모서리를 끌면 크기 조절, 바깥을 끌면 새로 그려요.</p>
    </section>
  )

  const hasResult = !!made && !!view && !!summary
  const r = made?.result
  const upToDate = !!made && made.key === settingsKey

  const settings = source && (
    <>
        <section className="step">
          <h2>2. 용도</h2>
          <div className="choice">
            {(['wall', 'keyring'] as const).map((p) => (
              <button key={p} type="button" className={purpose === p ? 'tab is-active' : 'tab'} aria-pressed={purpose === p} onClick={() => pickPurpose(p)}>
                {PURPOSE_LABEL[p]}
              </button>
            ))}
          </div>
          {keyring && <p className="hint">배경을 지우고 바깥에 테두리를 두른 뒤, 위쪽에 고리 끼울 자리를 만들어요. 최대 {KEYRING.defaultMaxColors}색이 기본이에요.</p>}
        </section>

        {keyring ? (
        <section className="step">
          <h2>3. 크기 (긴 변 칸 수)</h2>
          <div className="choice">
            {KEYRING.sizes.map((s) => (
              <button key={s.key} type="button" className={keySize === s.key ? 'tab is-active' : 'tab'} aria-pressed={keySize === s.key} onClick={() => setKeySize(s.key)}>
                {s.label} {s.cells}칸
              </button>
            ))}
            <button type="button" className={keySize === 'custom' ? 'tab is-active' : 'tab'} aria-pressed={keySize === 'custom'} onClick={() => setKeySize('custom')}>
              직접
            </button>
          </div>
          {keySize === 'custom' && (
            <label className="field">
              긴 변
              <input type="number" inputMode="numeric" min={KEYRING.customMin} max={KEYRING.customMax} value={keyCustom} onChange={(e) => setKeyCustom(e.target.value)} />
              칸 ({KEYRING.customMin}~{KEYRING.customMax})
            </label>
          )}
          <p className="size-info">
            긴 변 <b>{keyLong}칸</b> · 약 {approxCm(keyLong)}cm · 테두리·고리까지 포함한 크기예요
          </p>
        </section>
        ) : (
        <section className="step">
          <h2>3. 크기 (긴 변 칸 수)</h2>
          <div className="choice">
            <button type="button" className={sizeKey === 'board' ? 'tab is-active' : 'tab'} aria-pressed={sizeKey === 'board'} onClick={() => setSizeKey('board')}>
              1판 {boardCells}칸
            </button>
            {SETTINGS.wallSizes.map((s) => (
              <button key={s.key} type="button" className={sizeKey === s.key ? 'tab is-active' : 'tab'} aria-pressed={sizeKey === s.key} onClick={() => setSizeKey(s.key)}>
                {s.label} {s.cells}칸
              </button>
            ))}
            <button type="button" className={sizeKey === 'fit' ? 'tab is-active' : 'tab'} aria-pressed={sizeKey === 'fit'} onClick={() => setSizeKey('fit')}>
              그림에 맞춤
            </button>
            <button type="button" className={sizeKey === 'custom' ? 'tab is-active' : 'tab'} aria-pressed={sizeKey === 'custom'} onClick={() => setSizeKey('custom')}>
              직접
            </button>
          </div>
          <div className="field-row">
            <span>내 판 크기</span>
            <div className="choice">
              {SETTINGS.boardChoices.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={boardCells === n ? 'tab is-active' : 'tab'}
                  aria-pressed={boardCells === n}
                  onClick={() => {
                    setBoardCells(n)
                    saveBoardCells(n)
                  }}
                >
                  {n}칸
                </button>
              ))}
            </div>
          </div>
          <p className="hint">가진 판 중 가장 큰 판을 골라 주세요. 판이 몇 장 필요한지 이 판 기준으로 알려 드려요(기기에 저장돼요).</p>
          {sizeKey === 'custom' && (
            <label className="field">
              긴 변
              <input type="number" inputMode="numeric" min={SETTINGS.customMin} max={SETTINGS.customMax} value={custom} onChange={(e) => setCustom(e.target.value)} />
              칸 ({SETTINGS.customMin}~{SETTINGS.customMax})
            </label>
          )}
          <p className="size-info">
            {sizeKey === 'fit' ? (
              <>
                그림의 윤곽선 굵기를 재서 <b>선 한 줄이 비즈 한 칸</b>이 되는 크기로 정해요({SETTINGS.fitMin}~{SETTINGS.fitMax}칸). 눈·입이 가장 덜 뭉개지는 크기예요.
              </>
            ) : sizeKey === 'board' ? (
              <>
                <b>{boardCells}×{boardCells}칸 판 1장</b> · 약 {approxCm(boardCells)}cm · 사방 {BOARD_MARGIN}칸 여백, 안쪽 {boardCells - 2 * BOARD_MARGIN}×{boardCells - 2 * BOARD_MARGIN}칸에 그림
              </>
            ) : (
              <>
                <b>{cols}×{rows}칸</b> · 약 {approxCm(cols)}×{approxCm(rows)}cm · {boardCells}칸 판 <b>{boards.total}장</b>
              </>
            )}
          </p>
          {sizeKey === 'board' && (
            <>
              <label className="switch">
                <input type="checkbox" checked={fillBoard} onChange={(e) => setFillBoard(e.target.checked)} />
                <span className="switch-track" aria-hidden="true" />
                {boardCells - 2 * BOARD_MARGIN}×{boardCells - 2 * BOARD_MARGIN}칸 꽉 채우기
              </label>
              <p className="hint">
                {fillBoard
                  ? '그림을 늘려서 가로·세로 모두 채워요. 여백은 사방 정확히 1칸이지만 모양이 조금 바뀔 수 있어요.'
                  : '그림 비율을 지켜요. 긴 쪽만 꽉 차고, 짧은 쪽은 그만큼 여백이 넓어져요.'}
              </p>
            </>
          )}
          {removeBg && sizeKey !== 'board' && sizeKey !== 'fit' && <p className="hint">배경을 지우면 남는 여백을 잘라 그림에 칸을 다 써요. 그래서 짧은 변 칸 수가 조금 달라질 수 있어요.</p>}
        </section>
        )}

        <section className="step">
          <h2>4. 옵션</h2>
          {keyring && (
            <>
              <div className="field-row">
                <label className="switch">
                  <input type="checkbox" checked={border} onChange={(e) => setBorder(e.target.checked)} />
                  <span className="switch-track" aria-hidden="true" />
                  테두리
                </label>
                {border && (
                  <label className="field border-pick">
                    <span className="swatch" style={{ background: palette.colors.find((c) => c.code === borderCode)?.hex }} aria-hidden="true" />
                    <select value={borderCode} onChange={(e) => setBorderCode(e.target.value)} aria-label="테두리 색">
                      {borderChoices.map((c) => (
                        <option key={c.code} value={c.code}>{c.code}{owned.has(c.code) ? '' : ' (없는 색)'}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className="field-row">
                <label className="switch">
                  <input type="checkbox" checked={hook} onChange={(e) => setHook(e.target.checked)} />
                  <span className="switch-track" aria-hidden="true" />
                  고리 자리
                </label>
              </div>
              {!hook && <p className="hint">고리 없이 자석·브로치용으로 만들어요.</p>}
            </>
          )}
          <div className="field-row">
            <label className="field border-pick">
              <span style={{ whiteSpace: 'nowrap' }}>윤곽선 색</span>
              {outlineCode && <span className="swatch" style={{ background: palette.colors.find((c) => c.code === outlineCode)?.hex }} aria-hidden="true" />}
              <select value={outlineCode} onChange={(e) => setOutlineCode(e.target.value)} aria-label="윤곽선 색">
                <option value="">원본대로</option>
                {outlineChoices.map(({ c, label }) => (
                  <option key={c.code} value={c.code}>{c.code} {label}{owned.has(c.code) ? '' : ' (없는 색)'}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="switch">
            <input type="checkbox" checked={shade} onChange={(e) => setShade(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            윤곽 안쪽 그림자
          </label>
          {shade && <p className="hint">윤곽선 바로 안쪽 한 줄을 같은 계열의 조금 진한 색으로 칠해 입체감을 내요. 색이 한두 개 늘 수 있어요.</p>}
          <label className="switch">
            <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            배경 지우기 (배경은 빈칸)
          </label>
          {removeBg && (
            <label className="field slider">
              허용 범위 <b>{bgTol}</b>
              <input type="range" min={SETTINGS.bgTolerance.min} max={SETTINGS.bgTolerance.max} value={bgTol} onChange={(e) => setBgTol(Number(e.target.value))} />
            </label>
          )}
          {removeBg && (
            <p className="hint">배경색과 얼마나 비슷한 색까지 지울지 정해요. 배경이 덜 지워지면 올리고, 그림 가장자리까지 지워지면 내려 주세요.</p>
          )}
          <label className="switch">
            <input type="checkbox" checked={removeRim} onChange={(e) => setRemoveRim(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            흰 스티커 테두리 지우기
          </label>
          <label className="switch">
            <input type="checkbox" checked={cleanLone} onChange={(e) => setCleanLone(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            픽셀 정리 (외톨이·얼룩·비슷한 색)
          </label>
          <div className="field-row">
            <span>최대 색 수</span>
            <div className="choice">
              {SETTINGS.maxColorChoices.map((n) => (
                <button key={n} type="button" className={maxColors === n ? 'tab is-active' : 'tab'} aria-pressed={maxColors === n} onClick={() => setMaxColors(n)}>
                  {n === 0 ? '자동' : n}
                </button>
              ))}
            </div>
          </div>
          <div className="field-row">
            <span>그림자</span>
            <div className="choice">
              {SHADOW_CHOICES.map(([v, label]) => (
                <button key={v} type="button" className={shadow === v ? 'tab is-active' : 'tab'} aria-pressed={shadow === v} onClick={() => setShadow(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="field-row">
            <span>칸 색 정하기</span>
            <div className="choice">
              <button type="button" className={sampling === 'dominant' ? 'tab is-active' : 'tab'} aria-pressed={sampling === 'dominant'} onClick={() => setSampling('dominant')}>
                최다 색 (그림)
              </button>
              <button type="button" className={sampling === 'average' ? 'tab is-active' : 'tab'} aria-pressed={sampling === 'average'} onClick={() => setSampling('average')}>
                평균 (사진)
              </button>
            </div>
          </div>
          <p className="hint">
            {owned.size > 0 ? `보유 ${owned.size}색으로 만든 '내 색 도안'과 221색 '추천 색 도안'을 함께 만들어요.` : "보유 색이 없어 221색 '추천 색 도안'만 만들어요."}
          </p>
        </section>

      {error && <p className="notice">{error}</p>}
      {/* 한 번 만든 뒤에는 설정을 누르면 바로 바뀌므로, 넓은 화면에선 버튼이 필요 없다 */}
      {!(wide && made) && (
        <div className="make-bar">
          {upToDate && !busy ? (
            <button type="button" className="btn primary wide" onClick={() => { setScreen('result'); topRef.current?.scrollIntoView({ block: 'start' }) }}>
              도안 보기
            </button>
          ) : (
            <button type="button" className="btn primary wide" onClick={() => make()} disabled={busy}>
              {busy ? '만드는 중…' : '도안 만들기'}
            </button>
          )}
        </div>
      )}
    </>
  )

  const intro = (
    <div className="upload">
        <p className="upload-lead">사진이나 그림을 올리면 MARD 비즈 도안으로 바꿔 드려요.</p>
        <p className="hint">다른 사람의 그림·캐릭터로 만든 도안은 개인 소장용으로만 써 주세요.</p>
        <p className="hint">올린 이미지의 저작권 책임은 이미지를 올린 사용자에게 있으며, 이 사이트 제작자는 책임지지 않습니다.</p>
        {owned.size === 0 && <p className="notice">아직 '내 색'에 체크한 색이 없어서 221색 전체로 만든 추천 색 도안만 보여 드려요.</p>}
        {error && <p className="notice">{error}</p>}
    </div>
  )

  const savePngBtn = (
    <button type="button" className="btn small primary-solid" onClick={savePng} disabled={saving}>
      {saving ? '만드는 중…' : 'PNG 저장'}
    </button>
  )

  const tabs = r && (
          <nav className="tabs seg" aria-label="도안 종류">
      <button type="button" className={which === 'mine' ? 'tab is-active' : 'tab'} aria-pressed={which === 'mine'} disabled={!r.mine} onClick={() => setWhich('mine')}>
        내 색 도안
      </button>
      <button type="button" className={which === 'recommended' ? 'tab is-active' : 'tab'} aria-pressed={which === 'recommended'} onClick={() => setWhich('recommended')}>
        추천 색 도안
      </button>
    </nav>
  )

  const resultBody = r && made && view && summary && (
    <>
          {!r.mine && <p className="notice">'내 색'에 체크한 색이 없어 추천 색 도안만 만들었어요.</p>}
          {ownedChanged && (
            <p className="notice">
              보유 색이 바뀌었어요.{' '}
              <button type="button" className="link-btn" onClick={() => make()} disabled={busy}>다시 만들기</button>
            </p>
          )}

          {made.purpose === 'keyring' && r.bigPieces !== undefined && r.bigPieces > 1 && (
            <p className="notice">그림이 여러 덩어리로 나뉘어 있어요. 키링은 자르기로 캐릭터 하나만 남기면 더 예쁘고 튼튼해요.</p>
          )}
          {made.purpose === 'keyring' && r.rectangle && (
            <p className="notice">배경이 지워지지 않았어요. 자르기로 캐릭터만 남기면 더 예뻐요.</p>
          )}
          {made.purpose === 'keyring' && hook && rawView?.body && (
            <div className="row-actions">
              <span>고리 위치 <b>{pick ? '직접 고름' : '자동'}</b></span>
              {pick && !picking && <button type="button" className="link-btn" onClick={() => { setPick(null); setPickMsg('') }}>자동으로</button>}
              <button type="button" className={picking ? 'btn small primary-solid' : 'btn small'} onClick={() => { setPicking((p) => !p); setPickMsg('') }}>
                {picking ? '완료' : '고리 자리 고르기'}
              </button>
            </div>
          )}
          {picking && <p className="notice">도안에서 고리를 달 칸을 눌러 주세요. 그림 안쪽을 누르면 그 칸에 구멍을 내고, 바깥을 누르면 고리 탭을 붙여요.</p>}
          {pickMsg && <p className="notice">{pickMsg}</p>}
          <PatternGrid
            cols={pickGrid ? pickGrid.cols : view.cols}
            rows={pickGrid ? pickGrid.rows : view.rows}
            hole={pickGrid ? pickGrid.hole : view.hole}
            cells={pickGrid ? pickGrid.cells : view.cells}
            onCellTap={pickGrid ? onPickCell : undefined}
            colors={palette.colors}
            boardCells={made.boardCells}
            inset={made.inset}
            missing={missingFn}
            original={made.originalUrl}
            showOriginal={showOriginal}
          />
          <div className="row-actions">
            <label className="switch">
              <input type="checkbox" checked={showOriginal} onChange={(e) => setShowOriginal(e.target.checked)} />
              <span className="switch-track" aria-hidden="true" />
              원본 보기
            </label>
            <span className="legend-note">
              {made.purpose === 'keyring' && view.hole && <>고리 자리는 <b className="red">빨간 동그라미</b>(빈칸), </>}
              {made.boardCells}칸 판 경계는 <b className="blue">파란 점선</b>
              {missingFn && <>, 없는 색은 <b className="red">빨간 모서리</b></>}
            </span>
          </div>

          <section className="card summary-card" aria-label="도안 결과 요약">
            <h2>도안 결과 요약</h2>
            <p>
              {PURPOSE_LABEL[made.purpose]} · <b>{summary.cols}×{summary.rows}칸</b> · 약 {summary.widthCm}×{summary.heightCm}cm · {made.boardCells}칸 판{' '}
              <b>{summary.boards.total}장</b>
              {summary.boards.total > 1 && ` (가로 ${summary.boards.across} × 세로 ${summary.boards.down})`}
            </p>
            {made.fit && <p>그림에 맞춘 크기예요. 윤곽선 한 줄이 비즈 한 칸이 되게 정했어요.</p>}
            <p>
              색 <b>{summary.used.length}개</b> · 비즈 <b>{summary.total.toLocaleString('ko-KR')}알</b>
            </p>
            <p>
              없는 색:{' '}
              {summary.missing.length ? <span className="red">{summary.missing.map((u) => u.code).join(', ')}</span> : '없음'}
            </p>
            <p>
              1,000알 넘는 색:{' '}
              {summary.overSet.length ? <span className="red">{summary.overSet.map((u) => `${u.code}(${u.count.toLocaleString('ko-KR')})`).join(', ')}</span> : '없음'}
            </p>
            {summary.boards.total > 1 && (
              <p className="muted">다림질: 판을 이어 붙인 채 다림질 종이를 덮고 한 번에 다리면 판 사이 이음새가 튼튼해요.</p>
            )}
            {made.purpose === 'keyring' && (
              <>
                <p className="muted">다림질: 중간 이하 온도로 다림질 종이를 깔고 스팀 없이 양면을 다려요. 고리 자리와 바깥 줄은 조금 더 다리고, 식을 때 무거운 것으로 눌러 두면 휘지 않아요. 너무 오래 다리면 고리 구멍이 좁아져요.</p>
                {view.hole && <p className="muted">고리: 5~6mm 고리 2개를 이어 빨간 동그라미 빈칸에 끼워요.</p>}
              </>
            )}
          </section>

          {which === 'recommended' && summary.missing.length > 0 && (
            <section className="card">
              <h2>사면 좋은 색 <span className="muted">{summary.missing.length}색</span></h2>
              <BeadList items={summary.missing} colors={palette.colors} />
            </section>
          )}

          <section className="card">
            <h2>
              비즈 목록 <span className="muted">총 {summary.total.toLocaleString('ko-KR')}알</span>
            </h2>
            <BeadList items={summary.used} colors={palette.colors} />
          </section>
          {error && <p className="notice">{error}</p>}
          <Credit />
    </>
  )

  // ── 넓은 화면(PC): 왼쪽 = 사진·자르기·크기·옵션(고정), 가운데 = 도안 미리보기 ──
  if (wide) {
    return (
      <div className="maker is-wide" ref={topRef}>
        <header className="top">
          <div className="top-row">
            <h1>도안 만들기</h1>
            <p className="summary">{PURPOSE_LABEL[purpose]}</p>
          </div>
        </header>
        <div className="maker-cols">
          <aside className="maker-left">
            {dropZone}
            {cropSection}
            {settings}
            {!source && error && <p className="notice">{error}</p>}
          </aside>
          <main className="maker-right preview">
            {hasResult ? (
              <>
                <div className="preview-bar">
                  {tabs}
                  {savePngBtn}
                </div>
                {busy && <p className="notice">새 설정으로 다시 만드는 중이에요…</p>}
                {resultBody}
              </>
            ) : (
              <div className="preview-empty">
                {source ? (
                  <p className="upload-lead">{busy ? '도안을 만드는 중이에요…' : "왼쪽에서 크기·옵션을 정하고 '도안 만들기'를 누르면 여기에 미리보기가 나와요."}</p>
                ) : (
                  intro
                )}
              </div>
            )}
          </main>
        </div>
      </div>
    )
  }

  // ── 좁은 화면(휴대폰): 사진 → 설정 → 결과를 한 화면씩 ──
  if (screen === 'result' && hasResult) {
    return (
      <div className="maker" ref={topRef}>
        <header className="top">
          <div className="top-row">
            <button type="button" className="btn small" onClick={() => setScreen('setup')}>‹ 설정</button>
            <h1>도안</h1>
            {savePngBtn}
          </div>
          {tabs}
        </header>
        <main>{resultBody}</main>
      </div>
    )
  }

  return (
    <div className="maker" ref={topRef}>
      <header className="top">
        <div className="top-row">
          <h1>도안 만들기</h1>
          {made ? (
            <button type="button" className="btn small" onClick={() => setScreen('result')}>
              도안 보기 ›
            </button>
          ) : (
            <p className="summary">{PURPOSE_LABEL[purpose]}</p>
          )}
        </div>
      </header>
      <main>
        {dropZone}
        {source ? (
          <>
            {cropSection}
            {settings}
          </>
        ) : (
          intro
        )}
      </main>
    </div>
  )
}

/** 설정을 바꾼 뒤 다시 만들기까지 기다리는 시간(슬라이더를 끄는 동안 계속 만들지 않게) */
const AUTO_DELAY_MS = 300

const WIDE_QUERY = '(min-width: 900px)'

/** PC처럼 넓은 화면인지(창 크기를 바꾸면 따라 바뀜) */
function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(WIDE_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(WIDE_QUERY)
    if (!mq) return
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return wide
}

function Credit() {
  return (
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
      <br />
      올린 이미지의 저작권 책임은 이미지를 올린 사용자에게 있으며, 이 사이트 제작자는 책임지지 않습니다.
    </footer>
  )
}

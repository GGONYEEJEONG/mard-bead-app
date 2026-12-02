import { useCallback, useRef, useState } from 'react'
import { normalizeCode } from '../lib/palette'

export const STORAGE_KEY = 'beads.inventory.v1'

export interface StoredInventory {
  set: string
  codes: string[]
  updatedAt: string
}

/** 저장값(JSON)을 읽어 보유 색번호 집합으로. 모르는 번호·깨진 값은 버린다. HEX가 아닌 색번호만 다룬다. */
export function parseStored(text: string | null, validCodes: ReadonlySet<string>): Set<string> {
  if (!text) return new Set()
  try {
    const data = JSON.parse(text) as Partial<StoredInventory> | null
    const list = data && Array.isArray(data.codes) ? data.codes : []
    const out = new Set<string>()
    for (const v of list) {
      if (typeof v !== 'string') continue
      const code = normalizeCode(v)
      if (validCodes.has(code)) out.add(code)
    }
    return out
  } catch {
    return new Set()
  }
}

/** 색 순서(팔레트 순)대로 정렬한 저장값. */
export function serializeStored(owned: ReadonlySet<string>, order: readonly string[], setId: string, now = new Date()): string {
  const value: StoredInventory = { set: setId, codes: order.filter((c) => owned.has(c)), updatedAt: now.toISOString() }
  return JSON.stringify(value)
}

/** 내보내기 텍스트 코드: "MARD221:A1,A3,H7" */
export function toShareCode(owned: ReadonlySet<string>, order: readonly string[], prefix: string): string {
  return `${prefix}:${order.filter((c) => owned.has(c)).join(',')}`
}

/** 내보내기 JSON 파일 내용. */
export function toExportJson(owned: ReadonlySet<string>, order: readonly string[], setId: string, now = new Date()): string {
  const value: StoredInventory = { set: setId, codes: order.filter((c) => owned.has(c)), updatedAt: now.toISOString() }
  return JSON.stringify(value, null, 2)
}

export interface ImportResult {
  codes: string[]
  unknown: string[]
}

/**
 * 가져오기: 텍스트 코드("MARD221:A1,H07"), 그냥 나열("A1 A3, h7"), JSON 파일({codes:[…]} 또는 […]) 모두 받는다.
 * A01 → A1 정규화, 모르는 번호는 unknown으로 돌려준다. 중복은 한 번만.
 */
export function parseImport(text: string, validCodes: ReadonlySet<string>): ImportResult {
  let tokens: string[] = []
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const data: unknown = JSON.parse(trimmed)
      const list = Array.isArray(data) ? data : (data as { codes?: unknown })?.codes
      if (Array.isArray(list)) tokens = list.filter((v): v is string => typeof v === 'string')
    } catch {
      tokens = []
    }
  } else {
    const body = trimmed.replace(/^[A-Za-z]+[-_]?\d+\s*:/, '') // "MARD221:" 같은 머리말 제거
    tokens = body.split(/[\s,;]+/).filter(Boolean)
  }
  const codes: string[] = []
  const unknown: string[] = []
  const seen = new Set<string>()
  for (const t of tokens) {
    const code = normalizeCode(t)
    if (seen.has(code)) continue
    seen.add(code)
    if (validCodes.has(code)) codes.push(code)
    else unknown.push(t.trim())
  }
  return { codes, unknown }
}

function readStorage(): { text: string | null; ok: boolean } {
  try {
    return { text: localStorage.getItem(STORAGE_KEY), ok: true }
  } catch {
    return { text: null, ok: false }
  }
}

/** 보유 색 상태. 바뀔 때마다 기기(localStorage)에 바로 저장한다. */
export function useInventory(allCodes: readonly string[], setId: string) {
  const [initial] = useState(() => readStorage())
  const [owned, setOwned] = useState<Set<string>>(() => parseStored(initial.text, new Set(allCodes)))
  const [saveError, setSaveError] = useState(!initial.ok)
  const ownedRef = useRef(owned)

  const replace = useCallback(
    (next: Set<string>) => {
      ownedRef.current = next
      setOwned(next)
      try {
        localStorage.setItem(STORAGE_KEY, serializeStored(next, allCodes, setId))
        setSaveError(false)
      } catch {
        setSaveError(true)
      }
    },
    [allCodes, setId],
  )

  const toggle = useCallback(
    (code: string) => {
      const next = new Set(ownedRef.current)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      replace(next)
    },
    [replace],
  )

  /** 여러 색을 한 번에 켜거나 끈다. 되돌리기용으로 바뀌기 전 상태를 돌려준다. */
  const setMany = useCallback(
    (codes: readonly string[], value: boolean): Set<string> => {
      const before = ownedRef.current
      const next = new Set(before)
      for (const c of codes) {
        if (value) next.add(c)
        else next.delete(c)
      }
      replace(next)
      return before
    },
    [replace],
  )

  return { owned, toggle, setMany, replace, saveError }
}

import { describe, expect, it } from 'vitest'
import { parseImport, parseStored, serializeStored, toExportJson, toShareCode } from './inventory'

const order = ['A1', 'A2', 'A3', 'H7']
const valid = new Set(order)
const at = new Date('2026-12-02T00:00:00Z')

describe('기기 저장', () => {
  it('저장한 것을 그대로 읽는다(팔레트 순서로)', () => {
    const text = serializeStored(new Set(['H7', 'A1']), order, 'MARD-221', at)
    expect(JSON.parse(text)).toEqual({ set: 'MARD-221', codes: ['A1', 'H7'], updatedAt: '2026-12-02T00:00:00.000Z' })
    expect([...parseStored(text, valid)]).toEqual(['A1', 'H7'])
  })
  it('A01 표기를 맞추고 모르는 번호·문자 아닌 값은 버린다', () => {
    expect([...parseStored('{"codes":["A01","Z9",3]}', valid)]).toEqual(['A1'])
  })
  it('깨진 값이면 빈 목록', () => {
    expect(parseStored('{oops', valid).size).toBe(0)
    expect(parseStored(null, valid).size).toBe(0)
    expect(parseStored('null', valid).size).toBe(0)
    expect(parseStored('{"codes":"A1"}', valid).size).toBe(0)
  })
})

describe('내보내기', () => {
  it('텍스트 코드', () => {
    expect(toShareCode(new Set(['H7', 'A1']), order, 'MARD221')).toBe('MARD221:A1,H7')
    expect(toShareCode(new Set(), order, 'MARD221')).toBe('MARD221:')
  })
  it('JSON 파일', () => {
    expect(JSON.parse(toExportJson(new Set(['A3']), order, 'MARD-221', at)).codes).toEqual(['A3'])
  })
})

describe('가져오기', () => {
  it('텍스트 코드를 왕복한다', () => {
    const code = toShareCode(new Set(['A1', 'H7']), order, 'MARD221')
    expect(parseImport(code, valid)).toEqual({ codes: ['A1', 'H7'], unknown: [] })
  })
  it('머리말 없이 띄어쓰기·소문자·0 붙은 표기도 받는다', () => {
    expect(parseImport(' a01  A3,h07 ', valid)).toEqual({ codes: ['A1', 'A3', 'H7'], unknown: [] })
  })
  it('모르는 번호는 따로 알려 주고 중복은 한 번만', () => {
    expect(parseImport('MARD221:A1,Z9,A1,Q', valid)).toEqual({ codes: ['A1'], unknown: ['Z9', 'Q'] })
  })
  it('JSON 파일과 배열을 받는다', () => {
    expect(parseImport('{"set":"MARD-221","codes":["A2","H07"]}', valid).codes).toEqual(['A2', 'H7'])
    expect(parseImport('["A3"]', valid).codes).toEqual(['A3'])
    expect(parseImport('{broken', valid).codes).toEqual([])
  })
})

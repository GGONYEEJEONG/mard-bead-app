/** 화면 쪽에서 도안 계산 부르기: Web Worker에서 돌리고, 워커를 못 쓰는 환경이면 화면 스레드에서 돌린다. */
import { palette } from './palette'
import type { PatternOptions } from './pattern'
import { runPattern, type RunResult } from './runPattern'
import type { WorkerRequest, WorkerResponse } from '../workers/pattern.worker'

let worker: Worker | null | undefined
let seq = 0
const pending = new Map<number, { resolve: (r: RunResult) => void; reject: (e: Error) => void }>()

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('../workers/pattern.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error))
    }
    worker.onerror = () => {
      // 워커가 뜨지 못하면 이후로는 화면 스레드에서 계산
      worker?.terminate()
      worker = null
      for (const [, p] of pending) p.reject(new Error('retry'))
      pending.clear()
    }
  } catch {
    worker = null
  }
  return worker
}

function runOnMain(img: ImageData, options: PatternOptions, owned: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(runPattern({ width: img.width, height: img.height, data: img.data }, options, palette.colors, new Set(owned)))
      } catch (e) {
        reject(e as Error)
      }
    }, 30),
  )
}

export async function makePattern(img: ImageData, options: PatternOptions, owned: string[]): Promise<RunResult> {
  const w = getWorker()
  if (!w) return runOnMain(img, options, owned)
  const id = ++seq
  // 원본은 화면에서 다시 쓰므로 복사본을 넘긴다
  const buffer = img.data.slice().buffer
  try {
    return await new Promise<RunResult>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      const msg: WorkerRequest = { id, width: img.width, height: img.height, buffer, options, owned }
      w.postMessage(msg, [buffer])
    })
  } catch (e) {
    if ((e as Error).message === 'retry') return runOnMain(img, options, owned)
    throw e
  }
}

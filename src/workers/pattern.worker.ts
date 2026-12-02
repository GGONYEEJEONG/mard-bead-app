import { palette } from '../lib/palette'
import type { PatternOptions } from '../lib/pattern'
import { runPattern, type RunResult } from '../lib/runPattern'

export interface WorkerRequest {
  id: number
  width: number
  height: number
  buffer: ArrayBuffer
  options: PatternOptions
  owned: string[]
}

const ctx = self as unknown as { postMessage(msg: unknown, transfer?: Transferable[]): void }

export type WorkerResponse = { id: number; ok: true; result: RunResult } | { id: number; ok: false; error: string }

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, width, height, buffer, options, owned } = e.data
  try {
    const result = runPattern({ width, height, data: new Uint8ClampedArray(buffer) }, options, palette.colors, new Set(owned))
    const transfer: Transferable[] = [result.recommended.cells.buffer, result.recommended.counts.buffer]
    if (result.mine) transfer.push(result.mine.cells.buffer, result.mine.counts.buffer)
    ctx.postMessage({ id, ok: true, result } satisfies WorkerResponse, transfer)
  } catch (err) {
    ctx.postMessage({ id, ok: false, error: String(err) } satisfies WorkerResponse)
  }
}

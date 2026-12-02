/** 사진 파일 → 긴 변을 maxSide 이하로 줄인 캔버스. 휴대폰 사진의 회전 정보(EXIF)를 반영한다. 사진은 기기 밖으로 보내지 않는다. */
export async function loadImageFile(file: Blob, maxSide: number): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('사진을 열 수 없어요. JPG·PNG·WEBP 사진인지 확인해 주세요.')
  }
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * scale))
  const h = Math.max(1, Math.round(bmp.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('이 브라우저에서는 사진을 처리할 수 없어요.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  return canvas
}

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

/** 자른 영역의 RGBA 픽셀. */
export function cropPixels(canvas: HTMLCanvasElement, r: CropRect): ImageData {
  const ctx = canvas.getContext('2d')!
  const x = Math.round(r.x), y = Math.round(r.y)
  const w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h))
  return ctx.getImageData(x, y, w, h)
}

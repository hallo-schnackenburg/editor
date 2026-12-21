type Canvas = OffscreenCanvas | HTMLCanvasElement

/** The sizes on the way down: halved while the target is less than half as big, the target last. */
export function steps(width: number, height: number, toWidth: number, toHeight: number): [number, number][] {
  const sizes: [number, number][] = []
  while (width > toWidth * 2 && height > toHeight * 2) {
    width = Math.ceil(width / 2)
    height = Math.ceil(height / 2)
    sizes.push([width, height])
  }
  return [...sizes, [toWidth, toHeight]]
}

/** Scales a picture down smoothly. A browser that shrinks a picture to a fifth in one go looks at a few pixels only and leaves out the rest: lines get steps. */
export function scaleDown(source: ImageBitmap | Canvas, toWidth: number, toHeight: number, make: (width: number, height: number) => Canvas = (w, h) => new OffscreenCanvas(w, h)): Canvas {
  let from = source
  for (const [width, height] of steps(source.width, source.height, toWidth, toHeight)) {
    const canvas = make(width, height)
    const context = canvas.getContext('2d') as CanvasRenderingContext2D
    context.imageSmoothingQuality = 'high'
    context.drawImage(from, 0, 0, width, height)
    from = canvas
  }
  return from as Canvas
}

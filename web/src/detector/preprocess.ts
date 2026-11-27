/** RGBA bytes of a size x size frame to the model's float32 [1,3,S,S] input: RGB planes, 0..1. */
export function rgbaToChw(rgba: Uint8ClampedArray | Uint8Array, size: number): Float32Array {
  const area = size * size
  if (rgba.length !== area * 4) throw new Error(`Expected ${area * 4} bytes for a ${size} x ${size} frame, got ${rgba.length}.`)
  const out = new Float32Array(area * 3)
  for (let i = 0, p = 0; i < area; i++, p += 4) {
    out[i] = (rgba[p] ?? 0) / 255
    out[area + i] = (rgba[p + 1] ?? 0) / 255
    out[2 * area + i] = (rgba[p + 2] ?? 0) / 255
  }
  return out
}

export interface CameraStats {
  /** Mean luma, 0..1. */
  brightness: number
  /** Variance of a 4-neighbour Laplacian over the greyscale copy (grey levels 0..255). */
  sharpness: number
}

/** Camera health figures from a small RGBA copy of the frame (64 x 64 in the app). */
export function cameraStats(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): CameraStats {
  const n = width * height
  if (n === 0 || rgba.length < n * 4) return { brightness: 0, sharpness: 0 }
  const grey = new Float32Array(n)
  let sum = 0
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const g = 0.299 * (rgba[p] ?? 0) + 0.587 * (rgba[p + 1] ?? 0) + 0.114 * (rgba[p + 2] ?? 0)
    grey[i] = g
    sum += g
  }
  let lapSum = 0
  let lapSq = 0
  let count = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const lap = (grey[i - 1] ?? 0) + (grey[i + 1] ?? 0) + (grey[i - width] ?? 0) + (grey[i + width] ?? 0) - 4 * (grey[i] ?? 0)
      lapSum += lap
      lapSq += lap * lap
      count++
    }
  }
  const mean = count ? lapSum / count : 0
  const variance = count ? lapSq / count - mean * mean : 0
  return { brightness: sum / n / 255, sharpness: Math.max(0, variance) }
}

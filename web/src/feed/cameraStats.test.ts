import { describe, expect, it } from 'vitest'
import { cameraStats } from './cameraStats'

function picture(size: number, value: (x: number, y: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = value(x, y)
      out.set([v, v, v, 255], (y * size + x) * 4)
    }
  }
  return out
}

describe('camera health figures', () => {
  it('reads a covered lens as dark and without detail', () => {
    const s = cameraStats(picture(16, () => 4), 16, 16)
    expect(s.brightness).toBeLessThan(0.05)
    expect(s.sharpness).toBe(0)
  })

  it('reads a flat grey view as bright but without detail', () => {
    const s = cameraStats(picture(16, () => 128), 16, 16)
    expect(s.brightness).toBeCloseTo(0.5, 1)
    expect(s.sharpness).toBe(0)
  })

  it('reads a textured view as sharp, and a smooth ramp as soft', () => {
    const sharp = cameraStats(picture(16, (x, y) => ((x + y) % 2 ? 200 : 60)), 16, 16)
    const soft = cameraStats(picture(16, (x) => 60 + x * 4), 16, 16)
    expect(sharp.sharpness).toBeGreaterThan(1000)
    expect(soft.sharpness).toBeLessThan(1)
  })
})

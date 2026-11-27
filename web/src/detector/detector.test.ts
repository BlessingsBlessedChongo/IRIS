import { describe, expect, it } from 'vitest'
import { createStandInDetector, labelsInView } from './mock'
import { rowsToDetections } from './postprocess'
import { rgbaToChw } from './preprocess'

describe('pre-processing', () => {
  it('turns RGBA bytes into RGB planes scaled 0..1', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 51, 102, 153, 255])
    const chw = rgbaToChw(rgba, 2)
    expect(chw).toHaveLength(12)
    expect(Array.from(chw.slice(0, 4))).toEqual([1, 0, 0, expect.closeTo(0.2, 5)])
    expect(Array.from(chw.slice(4, 8))).toEqual([0, 1, 0, expect.closeTo(0.4, 5)])
    expect(Array.from(chw.slice(8, 12))).toEqual([0, 0, 1, expect.closeTo(0.6, 5)])
  })

  it('refuses a frame of the wrong size', () => {
    expect(() => rgbaToChw(new Uint8ClampedArray(12), 2)).toThrow()
  })
})

describe('post-processing', () => {
  const classes = ['tear', 'hole', 'impact', 'joint']

  it('reads rows as fractions of the frame and drops padding rows', () => {
    const rows = new Float32Array([
      96, 48, 192, 144, 0.94, 0, // tear
      0, 0, 48, 48, 0.61, 3, // joint
      0, 0, 0, 0, 0, 0, // padding
      10, 10, 5, 20, 0.9, 1, // box with no width
      10, 10, 50, 50, 0.9, 7, // class the station does not know
    ])
    const out = rowsToDetections(rows, 192, classes)
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ cls: 'tear', box: [0.5, 0.25, 1, 0.75] })
    expect(out[0]?.score).toBeCloseTo(0.94)
    expect(out[1]).toMatchObject({ cls: 'joint', box: [0, 0, 0.25, 0.25] })
  })

  it('clamps boxes that spill over the frame', () => {
    const out = rowsToDetections(new Float32Array([-20, -5, 400, 96, 0.8, 1]), 192, classes)
    expect(out[0]?.box).toEqual([0, 0, 1, 0.5])
  })
})

describe('stand-in detector', () => {
  const labels = [
    { class: 'tear', box: [320, 100, 640, 500] as [number, number, number, number] },
    { class: 'joint', box: [0, 600, 640, 640] as [number, number, number, number] },
  ]

  it('places the labelled boxes inside the crop window', () => {
    const out = labelsInView(labels, { x: 0, y: 0, w: 640, h: 500 })
    expect(out.map((d) => d.cls)).toEqual(['tear'])
    expect(out[0]?.box).toEqual([0.5, 0.2, 1, 1])
  })

  it('answers with the truth it is given, and with nothing for a live camera', async () => {
    const detector = createStandInDetector()
    const truth = labelsInView(labels, { x: 0, y: 0, w: 640, h: 640 })
    const pixels = new Uint8ClampedArray(4)
    expect((await detector.detect({ pixels, truth })).detections).toEqual(truth)
    expect((await detector.detect({ pixels, truth: null })).detections).toEqual([])
  })
})

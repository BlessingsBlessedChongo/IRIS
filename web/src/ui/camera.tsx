import { useEffect, useRef } from 'react'
import { PRIORITY } from '../engine/engine'
import type { Detection } from '../engine/types'
import { FRAME_H, FRAME_W } from '../feed/camera'
import { cameraCanvas, onFrame } from '../feed/manager'
import { plantStore, usePlant } from '../store/plant'

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function drawBoxes(ctx: CanvasRenderingContext2D, detections: Detection[], w: number, h: number): void {
  ctx.font = '600 15px "IBM Plex Mono", monospace'
  ctx.textBaseline = 'middle'
  for (const d of detections) {
    const x = d.box[0] * w
    const y = d.box[1] * h
    const bw = (d.box[2] - d.box[0]) * w
    const bh = (d.box[3] - d.box[1]) * h
    const joint = d.cls === 'joint'
    // Alarm colours are for alarm classes only. A joint belongs on the belt: grey, dashed.
    const colour = joint ? '#c9ced3' : token(`--p${PRIORITY[d.cls as Exclude<typeof d.cls, 'joint'>]}`)
    const ink = joint ? '#16181b' : token(`--p${PRIORITY[d.cls as Exclude<typeof d.cls, 'joint'>]}-ink`)
    ctx.setLineDash([])
    ctx.lineWidth = 4
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)'
    ctx.strokeRect(x, y, bw, bh)
    ctx.setLineDash(joint ? [8, 6] : [])
    ctx.lineWidth = 2
    ctx.strokeStyle = colour
    ctx.strokeRect(x, y, bw, bh)
    ctx.setLineDash([])
    const text = d.cls.toUpperCase()
    const tw = ctx.measureText(text).width + 12
    const ty = y >= 24 ? y - 24 : y
    const tx = Math.min(Math.max(0, x - 1), w - tw)
    ctx.fillStyle = colour
    ctx.fillRect(tx, ty, tw, 24)
    ctx.fillStyle = ink
    ctx.fillText(text, tx + 6, ty + 13)
  }
}

/** The belt's camera picture with the detector's boxes. Redraws when the camera does. */
export function LiveCanvas({ beltId, label }: { beltId: string; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const ready = usePlant((s) => s.phase === 'ready')

  useEffect(() => {
    const el = ref.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx || !ready) return
    const draw = (): void => {
      const source = cameraCanvas(beltId)
      if (!source) return
      ctx.drawImage(source, 0, 0, el.width, el.height)
      drawBoxes(ctx, plantStore.get().runtime[beltId]?.detections ?? [], el.width, el.height)
    }
    draw()
    return onFrame(beltId, draw)
  }, [beltId, ready])

  return <canvas ref={ref} className="live__canvas" width={FRAME_W} height={FRAME_H} role="img" aria-label={label} />
}

export function Thumb({ beltId }: { beltId: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const ready = usePlant((s) => s.phase === 'ready')

  useEffect(() => {
    const el = ref.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx || !ready) return
    const draw = (): void => {
      const source = cameraCanvas(beltId)
      if (source) ctx.drawImage(source, 0, 0, el.width, el.height)
    }
    draw()
    return onFrame(beltId, draw)
  }, [beltId, ready])

  return <canvas ref={ref} className="thumb" width={128} height={112} aria-hidden="true" />
}

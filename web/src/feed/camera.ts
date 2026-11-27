import { labelsInView, type View } from '../detector/mock'
import type { Detection } from '../engine/types'
import type { BeltInfo, DamageKind, FeedFrame, SourceKind } from './types'

export const FRAME_W = 512
export const FRAME_H = 448
/** The camera sees this share of each picture; the window slides to read as belt travel. */
const VIEW_SHARE = 0.88
const HOLD_MS = 2500

/**
 * One belt's camera. In the demo it replays the belt's held-back pictures; it can also
 * show this device's camera or a video file. It only draws: it knows nothing about alarms.
 */
export class BeltCamera {
  readonly canvas: HTMLCanvasElement
  source: SourceKind = 'demo'
  covered = false
  frozen = false
  eventStartedMs: number | null = null
  eventFrames = 0

  private readonly ctx: CanvasRenderingContext2D
  private readonly images = new Map<string, HTMLImageElement>()
  private readonly normal: FeedFrame[]
  private readonly damaged: FeedFrame[]
  private normalIndex = 0
  private damagedIndex = 0
  private current: FeedFrame | null
  private pictureStartMs = 0
  private view: View | null = null
  private drawn = false
  private video: HTMLVideoElement | null = null
  private stream: MediaStream | null = null
  private objectUrl: string | null = null

  constructor(
    readonly belt: BeltInfo,
    private readonly baseUrl: string,
  ) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = FRAME_W
    this.canvas.height = FRAME_H
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas is not available.')
    this.ctx = ctx
    this.normal = belt.frames.filter((f) => !f.damaged)
    this.damaged = belt.frames.filter((f) => f.damaged)
    this.current = this.normal[0] ?? belt.frames[0] ?? null
    if (this.current) this.load(this.current)
  }

  get inEvent(): boolean {
    return this.eventStartedMs !== null
  }

  private load(frame: FeedFrame): HTMLImageElement {
    let img = this.images.get(frame.file)
    if (!img) {
      img = new Image()
      img.decoding = 'async'
      img.src = new URL(`feed/${frame.file}`, this.baseUrl).href
      this.images.set(frame.file, img)
    }
    return img
  }

  /** Show a damaged picture until endEvent(). Returns false if this belt has none. */
  startEvent(kind: DamageKind, nowMs: number): boolean {
    if (this.source !== 'demo' || this.damaged.length === 0) return false
    const wants = (f: FeedFrame): boolean => {
      const tear = f.labels.some((l) => l.class === 'tear')
      return kind === 'any' || (kind === 'tear' ? tear : !tear)
    }
    let pick = this.damagedIndex % this.damaged.length
    for (let i = 0; i < this.damaged.length; i++) {
      const at = (this.damagedIndex + i) % this.damaged.length
      const frame = this.damaged[at]
      if (frame && wants(frame)) {
        pick = at
        break
      }
    }
    this.damagedIndex = pick + 1
    this.current = this.damaged[pick] ?? null
    if (this.current) this.load(this.current)
    this.pictureStartMs = nowMs
    this.eventStartedMs = nowMs
    this.eventFrames = 0
    return true
  }

  endEvent(nowMs: number): void {
    this.eventStartedMs = null
    this.eventFrames = 0
    this.advance(nowMs)
  }

  private advance(nowMs: number): void {
    if (this.normal.length === 0) return
    this.normalIndex = (this.normalIndex + 1) % this.normal.length
    this.current = this.normal[this.normalIndex] ?? null
    this.pictureStartMs = nowMs
    const next = this.normal[(this.normalIndex + 1) % this.normal.length]
    if (next) this.load(next)
  }

  async useWebcam(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser gives no access to a camera.')
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    this.releaseVideo()
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()
    this.stream = stream
    this.video = video
    this.source = 'webcam'
    this.eventStartedMs = null
    this.drawn = false
  }

  async useFile(file: File): Promise<void> {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.muted = true
    video.loop = true
    video.playsInline = true
    video.src = url
    try {
      await video.play()
    } catch {
      URL.revokeObjectURL(url)
      throw new Error('This file could not be played as video.')
    }
    this.releaseVideo()
    this.objectUrl = url
    this.video = video
    this.source = 'file'
    this.eventStartedMs = null
    this.drawn = false
  }

  useDemo(nowMs: number): void {
    this.releaseVideo()
    this.source = 'demo'
    this.pictureStartMs = nowMs
    this.drawn = false
  }

  private releaseVideo(): void {
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.video) {
      this.video.pause()
      this.video.srcObject = null
      this.video.removeAttribute('src')
    }
    this.video = null
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
    this.objectUrl = null
  }

  /** Draw the camera's picture for this moment. False means no picture arrived. */
  render(nowMs: number): boolean {
    // A tripped belt is standing still: the camera keeps showing the same stretch of belt.
    if (this.frozen && this.drawn) {
      if (this.covered) this.blackOut()
      return true
    }
    const ok = this.source === 'demo' ? this.renderDemo(nowMs) : this.renderVideo()
    if (ok) this.drawn = true
    if (ok && this.covered) this.blackOut()
    return ok
  }

  private blackOut(): void {
    this.ctx.fillStyle = '#060606'
    this.ctx.fillRect(0, 0, FRAME_W, FRAME_H)
  }

  private renderDemo(nowMs: number): boolean {
    if (!this.inEvent && nowMs - this.pictureStartMs >= HOLD_MS) this.advance(nowMs)
    const frame = this.current
    if (!frame) return false
    const img = this.load(frame)
    if (!img.complete || img.naturalWidth === 0) return false
    const travel = Math.min(1, Math.max(0, (nowMs - this.pictureStartMs) / HOLD_MS))
    const h = frame.height * VIEW_SHARE
    this.view = { x: 0, y: (frame.height - h) * travel, w: frame.width, h }
    this.ctx.drawImage(img, this.view.x, this.view.y, this.view.w, this.view.h, 0, 0, FRAME_W, FRAME_H)
    return true
  }

  private renderVideo(): boolean {
    const video = this.video
    if (!video || video.readyState < 2 || video.videoWidth === 0) return false
    if (this.stream && !this.stream.getVideoTracks().some((t) => t.readyState === 'live')) return false
    // Fill the frame, cropping the longer side, so the picture is not distorted on screen.
    const want = FRAME_W / FRAME_H
    const have = video.videoWidth / video.videoHeight
    const sw = have > want ? video.videoHeight * want : video.videoWidth
    const sh = have > want ? video.videoHeight : video.videoWidth / want
    this.ctx.drawImage(video, (video.videoWidth - sw) / 2, (video.videoHeight - sh) / 2, sw, sh, 0, 0, FRAME_W, FRAME_H)
    return true
  }

  /** Labelled boxes for what is in view, for the stand-in detector. Null on a live source. */
  truth(): Detection[] | null {
    if (this.source !== 'demo' || !this.current || !this.view) return null
    if (this.covered) return []
    return labelsInView(this.current.labels, this.view)
  }

  dispose(): void {
    this.releaseVideo()
  }
}

import type { Label } from '../detector/mock'

export interface FeedFrame {
  file: string
  width: number
  height: number
  damaged: boolean
  labels: Label[]
}

export interface BeltInfo {
  id: string
  name: string
  source: string
  lengthM: number
  speedMs: number
  widthMm: number
  frames: FeedFrame[]
}

export interface FeedSource {
  url: string
  about: string
  licence: string
}

export interface FeedFile {
  note?: string
  sources: Record<string, FeedSource>
  belts: BeltInfo[]
}

export type SourceKind = 'demo' | 'webcam' | 'file'
export type DamageKind = 'any' | 'tear' | 'other'

export async function loadFeed(baseUrl: string): Promise<FeedFile> {
  const response = await fetch(new URL('feed/feed.json', baseUrl), { cache: 'no-cache' })
  if (!response.ok) throw new Error(`feed.json: HTTP ${response.status}`)
  const json = (await response.json()) as FeedFile
  if (!Array.isArray(json.belts) || json.belts.length === 0) throw new Error('feed.json has no belts.')
  return { note: json.note, sources: json.sources ?? {}, belts: json.belts }
}

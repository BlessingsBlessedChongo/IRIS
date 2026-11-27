import { useSyncExternalStore } from 'react'

export type Route =
  | { name: 'overview' }
  | { name: 'belt'; beltId: string }
  | { name: 'alarms'; alarmId: string | null }
  | { name: 'history' }
  | { name: 'test' }
  | { name: 'system' }
  | { name: 'about' }

function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

function hash(): string {
  return window.location.hash
}

export function parseRoute(raw: string): Route {
  const parts = raw.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  const [first, second] = parts
  if (first === 'belt' && second) return { name: 'belt', beltId: second }
  if (first === 'alarms') return { name: 'alarms', alarmId: second ?? null }
  if (first === 'history' || first === 'test' || first === 'system' || first === 'about') return { name: first }
  return { name: 'overview' }
}

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, hash, hash))
}

export function navigate(path: string): void {
  window.location.hash = path
}

export const href = {
  overview: '#/',
  belt: (id: string) => `#/belt/${encodeURIComponent(id)}`,
  alarms: '#/alarms',
  alarm: (id: string) => `#/alarms/${encodeURIComponent(id)}`,
  history: '#/history',
  test: '#/test',
  system: '#/system',
  about: '#/about',
}

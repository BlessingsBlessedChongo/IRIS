import { createStore } from './createStore'

export type Role = 'Operator' | 'Supervisor'
export type Shift = 'A' | 'B' | 'C'
export type ThemeChoice = 'auto' | 'light' | 'dark'

export interface Session {
  name: string
  role: Role
  shift: Shift
  startedMs: number
}

export interface Settings {
  theme: ThemeChoice
  autoEvents: boolean
  /** The Try it guide on the Overview: hidden by the visitor, and whether a camera has been covered. */
  guideHidden: boolean
  guideCovered: boolean
}

const SESSION_KEY = 'iris.session'
const SETTINGS_KEY = 'iris.settings'

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Private windows may refuse storage; the station still works for this visit.
  }
}

export const sessionStore = createStore<Session | null>(read<Session>(SESSION_KEY))
export const settingsStore = createStore<Settings>({ theme: 'auto', autoEvents: true, guideHidden: false, guideCovered: false, ...read<Partial<Settings>>(SETTINGS_KEY) })

export function startShift(name: string, role: Role, shift: Shift): void {
  const session: Session = { name: name.trim(), role, shift, startedMs: Date.now() }
  write(SESSION_KEY, session)
  sessionStore.set(session)
}

export function endShift(): void {
  write(SESSION_KEY, null)
  sessionStore.set(null)
}

export function operatorName(): string {
  return sessionStore.get()?.name ?? 'Unknown'
}

export function updateSettings(patch: Partial<Settings>): void {
  const next = { ...settingsStore.get(), ...patch }
  write(SETTINGS_KEY, next)
  settingsStore.set(next)
  applyTheme(next.theme)
}

export function applyTheme(theme: ThemeChoice): void {
  const root = document.documentElement
  if (theme === 'auto') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
}

/** The theme in effect, with "auto" resolved against the OS setting. */
export function effectiveTheme(theme: ThemeChoice): 'light' | 'dark' {
  if (theme !== 'auto') return theme
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export interface Persist {
  kind: 'indexeddb' | 'memory'
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  clear(): Promise<void>
}

const DB_NAME = 'iris-station'
const STORE = 'kv'

function memory(): Persist {
  const map = new Map<string, unknown>()
  return {
    kind: 'memory',
    get: <T>(key: string) => Promise.resolve(map.get(key) as T | undefined),
    set: (key, value) => {
      map.set(key, value)
      return Promise.resolve()
    },
    clear: () => {
      map.clear()
      return Promise.resolve()
    },
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'))
  })
}

/** IndexedDB when the browser allows it; otherwise the shift lives in memory for this visit. */
export async function openPersist(): Promise<Persist> {
  try {
    if (typeof indexedDB === 'undefined') return memory()
    const open = indexedDB.open(DB_NAME, 1)
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE)
    }
    const db = await request(open)
    const store = (mode: IDBTransactionMode): IDBObjectStore => db.transaction(STORE, mode).objectStore(STORE)
    return {
      kind: 'indexeddb',
      get: async <T>(key: string) => (await request(store('readonly').get(key))) as T | undefined,
      set: async (key, value) => {
        await request(store('readwrite').put(value, key))
      },
      clear: async () => {
        await request(store('readwrite').clear())
      },
    }
  } catch {
    return memory()
  }
}

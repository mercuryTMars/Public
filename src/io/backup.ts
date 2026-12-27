/**
 * 復旧用の自動退避（IndexedDB）。使えない環境では何もしない。
 * タブごとに別の名前で保存し、開いている間は Web Locks で印を付けて、他のタブに消されないようにする。
 */
export interface Backup { name: string; text: string; time: number }

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('jdoc-backup', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('backup')
      open.onerror = () => resolve(undefined)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('backup', mode)
        const req = fn(tx.objectStore('backup'))
        tx.oncomplete = () => { db.close(); resolve(req.result) }
        tx.onabort = () => { db.close(); resolve(undefined) }
      }
    } catch {
      resolve(undefined)
    }
  })
}

const locks = navigator.locks as LockManager | undefined
const OWN = locks ? `tab-${crypto.randomUUID()}` : 'current'
const claims = new Map<string, Promise<boolean>>()

/** 退避データをこのタブのものにする。他の開いているタブが使用中なら false。印はタブを閉じると外れる */
export function claimBackup(key: string): Promise<boolean> {
  if (!locks) return Promise.resolve(true)
  let claim = claims.get(key)
  if (!claim) {
    claim = new Promise((resolve) => {
      locks.request(`jdoc-backup:${key}`, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        return lock ? new Promise<void>(() => {}) : undefined
      }).catch(() => resolve(false))
    })
    claims.set(key, claim)
  }
  return claim
}

export async function writeBackup(b: Backup) {
  await claimBackup(OWN)
  await run('readwrite', (s) => s.put(b, OWN))
}
export const clearBackup = (key = OWN) => run('readwrite', (s) => s.delete(key))

/** 残っている退避データを新しい順に返す */
export async function listBackups(): Promise<(Backup & { key: string })[]> {
  const keys = (await run('readonly', (s) => s.getAllKeys())) ?? []
  const found = await Promise.all(keys.map(async (k) => {
    const b = await run<Backup | undefined>('readonly', (s) => s.get(k))
    return b ? [{ ...b, key: String(k) }] : []
  }))
  return found.flat().sort((a, b) => b.time - a.time)
}

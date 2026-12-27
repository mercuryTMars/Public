/** 復旧用の自動退避（IndexedDB）。使えない環境では何もしない */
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

export const writeBackup = (b: Backup) => run('readwrite', (s) => s.put(b, 'current'))
export const readBackup = () => run<Backup | undefined>('readonly', (s) => s.get('current'))
export const clearBackup = () => run('readwrite', (s) => s.delete('current'))

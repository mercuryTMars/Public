/** File System Access API は TypeScript の標準型に一部しか無いため、使う分だけ宣言する */
interface PickerWindow {
  showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]>
  showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle>
}
type PermHandle = FileSystemFileHandle & {
  queryPermission?: (o: object) => Promise<PermissionState>
  requestPermission?: (o: object) => Promise<PermissionState>
}
const w = window as unknown as PickerWindow
const TYPES = [{ description: '文書ファイル', accept: { 'application/json': ['.jdoc'] } }]

export interface OpenedFile { name: string; text: string; handle: FileSystemFileHandle | null }
export interface SavedFile { name: string; handle: FileSystemFileHandle | null; downloaded: boolean }

const isCancel = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

function pickWithInput(): Promise<OpenedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    // 拡張子で選べなくなる端末があるため accept は付けず、内容で検証する
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return resolve(null)
      file.text().then((text) => resolve({ name: file.name, text, handle: null }), reject)
    }
    input.oncancel = () => resolve(null)
    input.click()
  })
}

/** 取り消したときは null */
export async function openFile(): Promise<OpenedFile | null> {
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: TYPES })
      const file = await handle.getFile()
      return { name: file.name, text: await file.text(), handle }
    } catch (e) {
      if (isCancel(e)) return null
    }
  }
  return pickWithInput()
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

async function write(handle: PermHandle, text: string) {
  const opts = { mode: 'readwrite' }
  if (handle.queryPermission && (await handle.queryPermission(opts)) !== 'granted') {
    if ((await handle.requestPermission?.(opts)) !== 'granted') throw new Error('permission')
  }
  const stream = await handle.createWritable()
  await stream.write(text)
  await stream.close()
}

/** 上書き保存。ハンドルが無ければ保存先を尋ね、使えない環境ではダウンロードする。取り消しは null */
export async function saveFile(name: string, text: string, handle: FileSystemFileHandle | null): Promise<SavedFile | null> {
  if (w.showSaveFilePicker) {
    try {
      const target = handle ?? (await w.showSaveFilePicker({ suggestedName: name, types: TYPES }))
      await write(target, text)
      return { name: target.name, handle: target, downloaded: false }
    } catch (e) {
      if (isCancel(e)) return null
    }
  }
  download(name, text)
  return { name, handle: null, downloaded: true }
}

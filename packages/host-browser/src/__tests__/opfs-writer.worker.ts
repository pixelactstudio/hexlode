/// <reference lib="webworker" />
/**
 * Writes a file into the step cache folder from a worker, where OPFS writes go through
 * synchronous access handles. The part at `failAt` is replaced with a value the handle cannot
 * write, so the write stops partway, as when storage fills up.
 */
import { appDirectory, directoryAt, writeFile } from '#/features/engine/opfs/files'
import { STEP_CACHE_PATH } from '#/features/engine/opfs/step-cache'

const scope = self as unknown as DedicatedWorkerGlobalScope

interface WriteRequest {
  name: string
  parts: Uint8Array[]
  failAt?: number
}

scope.onmessage = async (event: MessageEvent<WriteRequest>) => {
  const { name, parts, failAt } = event.data
  const written = parts.map((part, index) => (index === failAt ? ({} as Uint8Array) : part))
  try {
    const root = await appDirectory()
    const directory = (await directoryAt(root, STEP_CACHE_PATH)) as FileSystemDirectoryHandle
    const bytes = await writeFile(directory, name, written)
    scope.postMessage({ ok: true, bytes })
  } catch (reason) {
    scope.postMessage({ ok: false, message: String(reason) })
  }
}

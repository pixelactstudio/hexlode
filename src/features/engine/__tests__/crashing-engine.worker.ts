/// <reference lib="webworker" />
/**
 * An engine worker that crashes on any source item named `crash.*`, as a worker does when a codec
 * aborts or memory runs out. Every other message reaches the real engine worker.
 */
import '#/features/engine/engine.worker'

const scope = self as unknown as DedicatedWorkerGlobalScope
const engine = scope.onmessage

scope.onmessage = (event: MessageEvent) => {
  const { data } = event
  if (data?.type === 'source' && String(data.source?.meta?.name).startsWith('crash.')) {
    throw new Error('The worker ran out of memory.')
  }
  engine?.call(scope, event)
}

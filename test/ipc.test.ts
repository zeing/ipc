import { sleepSync } from 'bun'
import { expect, test } from 'bun:test'
import { IpcClient, IpcServer } from '../src/index.ts'

test('IPC Client and Server', async () => {
  const server = new IpcServer(8002)

  server.register('hello', (data) => {
    return `Hello ${data.text}`
  })

  server.start()

  const TIMES = 10_000
  const BATCH_SIZE = 1000

  const clientIPC = new IpcClient(8002)
  await clientIPC.connect()
  console.log(`[IPC] Attempting to send and receive ${TIMES} messages...`)
  const before = Date.now()

  let resolved = 0
  let failed = 0

  for (let i = 0; i < TIMES; i += BATCH_SIZE) {
    const batch = Array.from({ length: BATCH_SIZE }, (_, j) =>
      clientIPC
        .call('hello', { text: `Test ${i + j}` })
        .then(() => resolved++)
        .catch(() => failed++)
    )

    await Promise.all(batch)
    sleepSync(1) // optional throttle
  }

  const after = Date.now()
  console.log('[TEST] Took:', after - before, 'ms')
  console.log('[TEST] Resolved:', resolved, 'Failed:', failed)

  expect(resolved).toBe(TIMES)
  expect(failed).toBe(0)
})

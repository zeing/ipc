import type { TCPSocket } from 'bun'

import { pack, unpack } from 'msgpackr'

type Message = {
  id: string
  type: 'request' | 'response'
  method?: string
  data?: any
}

type PendingRequest = {
  resolve: (value: any) => void
  timestamp: number
  timeout: Timer
}

export class IpcClient {
  private socket!: TCPSocket
  private buffer = new Uint8Array(0)
  private pending = new Map<string, PendingRequest>()
  private cleanupInterval?: Timer
  private isConnected = false

  constructor(private port: number) {
    // Cleanup stale requests every minute
    this.cleanupInterval = setInterval(() => {
      const now = Date.now()
      const staleThreshold = 2 * 60 * 1000 // Reduce to 2 minutes

      for (const [id, req] of this.pending.entries()) {
        if (now - req.timestamp > staleThreshold) {
          console.warn(`[IPC] Cleaning up stale request: ${id}`)
          clearTimeout(req.timeout)
          req.resolve({ error: 'Request timeout (stale)' })
          this.pending.delete(id)
        }
      }
    }, 30 * 1000)
  }

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      Bun.connect({
        hostname: '127.0.0.1',
        port: this.port,
        socket: {
          open: (socket) => {
            this.socket = socket
            this.isConnected = true
            console.info('[IPC] Client connected')
            resolve()
          },
          data: (_socket, data) => {
            const combined = new Uint8Array(this.buffer.length + data.length)
            combined.set(this.buffer)
            combined.set(data, this.buffer.length)
            this.buffer = combined

            while (this.buffer.length >= 4) {
              const len = new DataView(this.buffer.buffer).getUint32(0)
              if (this.buffer.length < 4 + len) break

              const payload = this.buffer.slice(4, 4 + len)
              this.buffer = this.buffer.slice(4 + len)

              let msg: Message
              try {
                msg = unpack(payload) as Message
              } catch (err) {
                console.error('[IPC] Failed to unpack', err)
                continue
              }

              if (msg.type === 'response' && msg.id && this.pending.has(msg.id)) {
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
                const req = this.pending.get(msg.id)!
                clearTimeout(req.timeout)
                req.resolve(msg.data)
                this.pending.delete(msg.id)
              }
            }
          },
          close: () => {
            console.info('[IPC] Disconnected')
            this.isConnected = false
            this.cleanupAllPending(new Error('IPC connection closed'))
          },
          error: (_socket, err) => {
            console.error('[IPC] Client error:', err)
            this.isConnected = false
            this.cleanupAllPending(err)
            reject(err)
          },
        },
      })
    })
  }

  async call<T = any>(method: string, data?: any, timeoutMs = 30000): Promise<T> {
    if (!this.isConnected) {
      throw new Error('[IPC] Not connected')
    }

    const id = crypto.randomUUID()
    const message: Message = { id, type: 'request', method, data }

    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`[IPC] Request timeout: ${method} (${timeoutMs}ms)`))
        }
      }, timeoutMs)

      this.pending.set(id, {
        resolve(responseData: any) {
          if (responseData && responseData.error) {
            // oxlint-disable-next-line typescript/no-unsafe-argument
            reject(new Error(responseData.error))
          } else {
            resolve((responseData as { result: T }).result)
          }
        },
        timestamp: Date.now(),
        timeout,
      })

      try {
        this.socket.write(this.pack(message))
      } catch (err) {
        clearTimeout(timeout)
        this.pending.delete(id)
        reject(err)
      }
    })
  }

  private pack(msg: Message): Uint8Array {
    const encoded = pack(msg)
    const buffer = new Uint8Array(4 + encoded.length)
    new DataView(buffer.buffer).setUint32(0, encoded.length)
    buffer.set(encoded, 4)
    return buffer
  }

  private cleanupAllPending(error: Error) {
    console.warn(`[IPC] Cleaning up ${this.pending.size} pending requests`)
    for (const [_id, req] of this.pending.entries()) {
      clearTimeout(req.timeout)
      req.resolve({ error: error.message })
    }
    this.pending.clear()
  }

  disconnect() {
    console.info('[IPC] Disconnecting...')
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval)
    }
    this.cleanupAllPending(new Error('Client disconnected'))
    if (this.socket) {
      this.socket.end()
    }
    this.isConnected = false
  }

  // Monitoring helper
  getPendingCount(): number {
    return this.pending.size
  }
}

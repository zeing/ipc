import type { TCPSocket } from 'bun'

import { pack, unpack } from 'msgpackr'

type Message = {
  id: string
  type: 'request' | 'response'
  method?: string
  data?: any
}

type Handler = (data: any) => any | Promise<any>

type Client = {
  socket: TCPSocket
  buffer: Uint8Array
}

export class IpcServer {
  private clients = new Set<Client>()
  private handlers = new Map<string, Handler>()

  constructor(private port: number) {}

  register(method: string, handler: Handler) {
    this.handlers.set(method, handler)
  }

  start() {
    Bun.listen({
      hostname: '127.0.0.1',
      port: this.port,
      socket: {
        open: (socket) => {
          this.clients.add({ socket, buffer: new Uint8Array(0) })
          console.info('Client connected')
        },
        data: (socket, data) => {
          const client = [...this.clients].find((c) => c.socket === socket)
          if (!client) return

          const combined = new Uint8Array(client.buffer.length + data.length)
          combined.set(client.buffer)
          combined.set(data, client.buffer.length)
          client.buffer = combined

          while (client.buffer.length >= 4) {
            const len = new DataView(client.buffer.buffer).getUint32(0)
            if (client.buffer.length < 4 + len) break

            const payload = client.buffer.slice(4, 4 + len)
            client.buffer = client.buffer.slice(4 + len)

            let msg: Message
            try {
              msg = unpack(payload)
            } catch (err) {
              console.error('Failed to unpack', err)
              continue
            }

            this.handleMessage(socket, msg)
          }
        },
        close: (socket) => {
          this.clients.forEach((c) => {
            if (c.socket === socket) this.clients.delete(c)
          })
          console.info('Client disconnected')
        },
        error(_socket, err) {
          console.error('Socket error:', err)
        },
      },
    })

    console.info(`IpcServer listening on port ${this.port}`)
  }

  private async handleMessage(socket: TCPSocket, msg: Message) {
    if (msg.type !== 'request' || !msg.method) return

    const handler = this.handlers.get(msg.method)
    const response: Message = {
      id: msg.id,
      type: 'response',
    }

    try {
      if (!handler) {
        response.data = { result: null, error: 'Method not found' }
      } else {
        const result = await handler(msg.data)
        response.data = { result, error: null }
      }
    } catch (err: unknown) {
      response.data = { result: null, error: err instanceof Error ? err.message : JSON.stringify(err) }
    }

    socket.write(this.pack(response))
  }

  private pack(msg: Message): Uint8Array {
    const encoded = pack(msg)
    const buffer = new Uint8Array(4 + encoded.length)
    new DataView(buffer.buffer).setUint32(0, encoded.length)
    buffer.set(encoded, 4)
    return buffer
  }
}

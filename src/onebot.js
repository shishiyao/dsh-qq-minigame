// 极简 OneBot 11 正向 WebSocket 客户端：只做小游戏要用的几件事
// —— 收 message 事件、按 echo 收回调、发群/私聊消息、断线自动重连
import WebSocket from 'ws'

export function createOneBot({ url, token, logger, onMessage, onReady }) {
  let ws = null
  let closing = false
  let retry = 0
  let reconnectTimer = null
  let echo = 0
  const pending = new Map()
  let selfId = ''

  const authHeaders = () => (token ? { Authorization: `Bearer ${token}`, 'X-Self-ID': selfId } : undefined)

  const log = (level, msg) => {
    try {
      logger?.[level]?.(msg)
    } catch {}
  }

  const settle = (id, ok, payload) => {
    const p = pending.get(id)
    if (!p) return
    pending.delete(id)
    if (ok) p.resolve(payload)
    else p.reject(new Error(payload))
  }

  const scheduleReconnect = () => {
    if (closing || reconnectTimer) return
    retry = Math.min(retry + 1, 6)
    const wait = Math.min(30000, 800 * 2 ** retry)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connect()
    }, wait)
    if (reconnectTimer.unref) reconnectTimer.unref()
    log('warn', `OneBot 断了，${Math.round(wait / 1000)} 秒后重连`)
  }

  const connect = () => {
    if (closing) return
    let socket
    try {
      socket = new WebSocket(url, { headers: authHeaders() })
    } catch (e) {
      log('warn', `连 OneBot 失败：${e?.message || e}`)
      scheduleReconnect()
      return
    }
    ws = socket

    socket.on('open', () => {
      retry = 0
      log('info', `已连上 OneBot：${url}`)
      onReady?.()
    })

    socket.on('message', (raw) => {
      let evt
      try {
        evt = JSON.parse(String(raw))
      } catch {
        return
      }
      // 这是某个 action 的回包
      if (evt && evt.echo !== undefined && evt.echo !== null) {
        const ok = evt.status === 'ok' || evt.retcode === 0
        settle(String(evt.echo), ok, ok ? evt.data : `retcode=${evt.retcode} ${evt.wording || evt.message || ''}`.trim())
        return
      }
      if (evt?.post_type === 'meta_event' && evt.meta_event_type === 'lifecycle') {
        if (evt.self_id) selfId = String(evt.self_id)
        return
      }
      if (evt?.post_type === 'message') {
        try {
          onMessage?.(evt)
        } catch (e) {
          log('warn', `处理消息出错：${e?.stack || e?.message || e}`)
        }
      }
    })

    socket.on('close', () => {
      if (ws === socket) ws = null
      for (const [id, p] of pending) {
        pending.delete(id)
        p.reject(new Error('连接已断开'))
      }
      scheduleReconnect()
    })

    socket.on('error', (e) => {
      log('warn', `OneBot 连接出错：${e?.message || e}`)
    })
  }

  const call = (action, params = {}, timeout = 15000) =>
    new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error('OneBot 还没连上'))
        return
      }
      echo += 1
      const id = String(echo)
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`${action} 超时`))
      }, timeout)
      if (timer.unref) timer.unref()
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      try {
        ws.send(JSON.stringify({ action, params, echo: id }))
      } catch (e) {
        pending.delete(id)
        clearTimeout(timer)
        reject(e)
      }
    })

  const escapeCQ = (s) => String(s).replace(/&/g, '&amp;').replace(/\[/g, '&#91;').replace(/\]/g, '&#93;')

  const asFileUrl = (p) => `[CQ:image,file=file:///${String(p).replace(/\\/g, '/')}]`

  const api = {
    start() {
      connect()
    },
    stop() {
      closing = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      try {
        ws?.close()
      } catch {}
    },
    get selfId() {
      return selfId
    },
    get online() {
      return !!ws && ws.readyState === WebSocket.OPEN
    },
    call,
    escapeCQ,
    asFileUrl,
    async sendGroup(groupId, message) {
      return call('send_group_msg', { group_id: Number(groupId), message })
    },
    async sendPrivate(userId, message) {
      return call('send_private_msg', { user_id: Number(userId), message })
    },
    async sendImage(target, filePath, caption = '') {
      const cq = asFileUrl(filePath)
      const text = caption ? `${cq}\n${caption}` : cq
      if (target.groupId) return api.sendGroup(target.groupId, text)
      return api.sendPrivate(target.userId, text)
    },
    async groupMemberList(groupId) {
      const data = await call('get_group_member_list', { group_id: Number(groupId) })
      return Array.isArray(data) ? data : []
    },
  }

  return api
}

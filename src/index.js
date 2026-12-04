// dsh-qq-minigame —— 给 dsh 的 QQ 群里小游戏
// 自己做一层极薄的 OneBot 适配，把 auraml 里 group-game 模块的玩法原样跑起来：
// 抽卡 / 卡包 / 喂饭 / 好感度 / 摸头 / 本鱼币 / 假股票 / 排行榜
import Schema from 'schemastery'
import { mkdirSync, existsSync, copyFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createOneBot } from './onebot.js'
import game from './game.js'

export const name = 'dsh-qq-minigame'
export const inject = []

export const Config = Schema.object({
  onebotWs: Schema.string()
    .default('ws://127.0.0.1:3000')
    .description('OneBot 11 正向 WebSocket 地址（NapCat / LLOneBot / Lagrange 都行）'),
  onebotToken: Schema.string().default('').description('OneBot 的 access token，没设就留空'),
  dataDir: Schema.string().default('').description('数据目录，留空用 DSH_HOME/plugins-data/qq-minigame'),
  dailyLimit: Schema.natural().default(5).description('每人每天能抽几次'),
  maxOnce: Schema.natural().default(5).description('一次最多连抽几张'),
  coolSeconds: Schema.natural().default(3).description('同一个人连点的冷却秒数'),
  groups: Schema.array(Schema.string()).default([]).description('只在列出的群里玩（群号），留空=所有群'),
  unlimitedIds: Schema.array(Schema.string()).default([]).description('不限抽卡次数的 QQ 号（测试用）'),
})

const isDir = (p) => {
  try {
    return existsSync(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}

// 数据目录：优先配置，其次 DSH_HOME；顺手把 auraml 版的老数据搬过来（有就搬，不覆盖）
function resolveDataDir(config, logger) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const dir = config.dataDir || join(home, 'plugins-data', 'qq-minigame')
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    logger?.warn?.(`数据目录建不起来：${e?.message || e}`)
  }
  // 从 auraml 模块的数据目录继承：抽卡数据、卡图、说明图
  const legacy = join(home, 'plugins-data', 'aurabot', 'modules-data', 'group-game')
  if (legacy !== dir && isDir(legacy)) {
    try {
      const pairs = ['draws.json', 'help.jpg']
      for (const f of pairs) {
        const from = join(legacy, f)
        const to = join(dir, f)
        if (existsSync(from) && !existsSync(to)) copyFileSync(from, to)
      }
      const legacyCards = join(legacy, 'cards')
      const myCards = join(dir, 'cards')
      if (isDir(legacyCards)) {
        mkdirSync(myCards, { recursive: true })
        for (const f of readdirSync(legacyCards)) {
          const to = join(myCards, f)
          if (!existsSync(to)) copyFileSync(join(legacyCards, f), to)
        }
      }
    } catch (e) {
      logger?.warn?.(`搬老数据时出错，不影响新用：${e?.message || e}`)
    }
  }
  mkdirSync(join(dir, 'cards'), { recursive: true })
  return dir
}

export function apply(ctx, config = {}) {
  const logger = ctx?.logger || console
  const dataDir = resolveDataDir(config, logger)
  const coolSeconds = Math.max(0, Number(config.coolSeconds ?? 3))
  const allowGroups = new Set((config.groups || []).map(String).filter(Boolean))

  // —— 收集 game.js 想要的 api ——
  const handlers = []
  const commands = new Map()
  const timers = new Set()

  const bot = createOneBot({
    url: config.onebotWs || 'ws://127.0.0.1:3000',
    token: config.onebotToken || '',
    logger,
    onMessage: (evt) => {
      const msg = toMsg(evt, bot)
      if (!msg) return
      if (msg.groupId && allowGroups.size && !allowGroups.has(msg.groupId)) return
      logger?.info?.(`收到 ${msg.chatId} ${msg.nickname}(${msg.userId})：${String(msg.text).slice(0, 30)}`)
      for (const h of handlers) {
        try {
          h(msg)
        } catch (e) {
          logger?.warn?.(`小游戏处理消息出错：${e?.stack || e?.message || e}`)
        }
      }
    },
  })

  const sendToChat = async (chatId, text) => {
    const id = String(chatId || '')
    if (id.startsWith('group:')) return bot.sendGroup(id.slice('group:'.length), text)
    return bot.sendPrivate(id.replace(/^private:/, ''), text)
  }

  const api = {
    on: (type, handler) => {
      if (type === 'message' && typeof handler === 'function') handlers.push(handler)
    },
    reply: async (msg, text) => sendToChat(msg.chatId, text),
    sendText: async (chatId, text) => sendToChat(chatId, text),
    sendImage: async (chatId, filePath) => sendToChat(chatId, bot.asFileUrl(filePath)),
    dataDir: () => dataDir,
    every: (ms, fn, label) => {
      const t = setInterval(() => {
        Promise.resolve()
          .then(fn)
          .catch((e) => logger?.warn?.(`${label || '定时任务'}出错：${e?.message || e}`))
      }, ms)
      if (t.unref) t.unref()
      timers.add(t)
      return t
    },
    log: {
      info: (s) => logger?.info?.(s),
      warn: (s) => logger?.warn?.(s),
      debug: (s) => logger?.debug?.(s),
    },
    settings: () => ({
      dailyLimit: config.dailyLimit ?? 5,
      maxOnce: config.maxOnce ?? 5,
      unlimitedIds: (config.unlimitedIds || []).join(','),
      onebotHttp: '',
      onebotToken: config.onebotToken || '',
    }),
    onebot: (action, params) => bot.call(action, params || {}),
    command: (def) => {
      if (def?.name) commands.set(def.name, def)
    },
  }

  // 把游戏逻辑挂上去：它在 setup 里注册消息处理和定时任务
  try {
    game.setup(api)
  } catch (e) {
    logger?.error?.(`小游戏初始化失败：${e?.stack || e?.message || e}`)
  }

  const hour = game.version || '0.1.0'
  logger?.info?.(`群里小游戏已就绪（v${hour}），数据在 ${dataDir}，OneBot ${config.onebotWs || 'ws://127.0.0.1:3000'}`)
  bot.start()

  const cleanup = () => {
    bot.stop()
    for (const t of timers) clearInterval(t)
    timers.clear()
    handlers.length = 0
  }
  if (typeof ctx?.on === 'function') {
    // 插件卸载 / 热重载时把 ws 和定时器一起收掉
    Promise.resolve(ctx.on('dispose', cleanup)).catch(() => {})
  }

  return { dataDir, commands, stop: cleanup }
}

// OneBot 的 message 可能是 string（CQ 码）也可能是 array（消息段数组），两种都认
function rawTextOf(evt) {
  if (typeof evt.raw_message === 'string' && evt.raw_message) return evt.raw_message
  const segs = Array.isArray(evt.message) ? evt.message : []
  return segs
    .map((s) => {
      if (!s || typeof s !== 'object') return ''
      if (s.type === 'text') return String(s.data?.text ?? '')
      if (s.type === 'at') return `[CQ:at,qq=${s.data?.qq}]`
      if (s.type === 'image') return '[CQ:image]'
      return ''
    })
    .join('')
}

// OneBot 事件 → game.js 认得的那套 msg 结构
function toMsg(evt, bot) {
  if (!evt || evt.post_type !== 'message') return null
  const isGroup = evt.message_type === 'group'
  if (!isGroup && evt.message_type !== 'private') return null
  const raw = rawTextOf(evt)
  const selfId = String(evt.self_id || bot.selfId || '')
  const segs = Array.isArray(evt.message) ? evt.message : []
  const mentioned = selfId
    ? raw.includes(`[CQ:at,qq=${selfId}]`) || segs.some((s) => s?.type === 'at' && String(s?.data?.qq) === selfId)
    : false
  const text = raw
    .replace(/\[CQ:[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return null
  const sender = evt.sender || {}
  return {
    chatId: isGroup ? `group:${evt.group_id}` : `private:${evt.user_id}`,
    groupId: isGroup ? String(evt.group_id) : '',
    userId: String(evt.user_id || ''),
    nickname: String(sender.card || sender.nickname || evt.user_id || ''),
    text,
    raw,
    mentioned,
    messageId: evt.message_id,
  }
}

export default { name, inject, Config, apply }

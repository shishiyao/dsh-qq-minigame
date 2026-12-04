// 群里小游戏（业务逻辑，从 auraml 的 group-game 模块搬过来，api 由 adapter 提供）：发「抽卡 / 抽3次」抽卡，抽到的进卡包；发「喂大肥鱼 卡名」投喂，加好感度。
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RARITIES = [
  { id: 'SSR', p: 3, tag: '★★★★★', line: '掀开锅盖那一刻，尾巴都甩直了' },
  { id: 'SR', p: 12, tag: '★★★★', line: '这个不错，收进尾巴里' },
  { id: 'R', p: 30, tag: '★★★', line: '还行吧，勉强配一碗饭' },
  { id: 'N', p: 55, tag: '★★', line: '啧，就这？' },
]

const CARDS = {
  SSR: ['一整锅白米饭', '深海鲸鱼尾', '妈妈亲手盛的饭', '会自己续饭的锅'],
  SR: ['荷包蛋', '鲸鱼耳朵', '一撮呆毛', '围裙上的小鲸鱼', '第二碗米饭', '热腾腾的饭勺'],
  R: ['一撮咸菜', '半碗米饭', '小虾米两条', '海带结', '一小碟酱油', '萝卜干'],
  N: ['一颗米粒', '一片菜叶', '半根葱', '凉白开', '一根鱼刺'],
}

// 喂食给的好感度：稀有度基础分 + 米饭类额外加成（本鱼就好这一口）
const FAVOR = { SSR: 20, SR: 10, R: 5, N: 1 }
const BONUS = {
  一整锅白米饭: 12,
  妈妈亲手盛的饭: 15,
  第二碗米饭: 8,
  半碗米饭: 4,
  热腾腾的饭勺: 3,
  会自己续饭的锅: 8,
}

const SINGLE_WORDS = new Set(['抽卡', '来一发', '抽一次', '再来一次', '再抽一次', '继续抽', '接着抽', '再抽', '抽一下', '抽一发', '抽一把', '抽一手', '来一张', '抽张卡'])
const CN_NUM = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const CN_MULTI = { 十一: 11, 十二: 12, 十五: 15, 二十: 20 }

// 认得出「抽卡 / 抽卡5张 / 抽5次 / 5连 / 来三张 / 抽三把 / 十连」这些说法，认不出就返回 null
function parseDraw(raw) {
  const t = String(raw || '').replace(/\s+/g, '')
  if (!t || t.length > 14) return null
  if (SINGLE_WORDS.has(t)) return 1
  // 一次最多 5 连：喊「十连」也只按上限来
  if (/^(?:抽|来)?十连(?:抽)?$/.test(t)) return 5
  let m = t.match(/^(?:抽卡|抽|来)?(\d+)(?:张|次|把|个|连|连抽)$/)
  if (m) return Number(m[1])
  m = t.match(/^(?:抽卡|抽|来)(\d+)$/)
  if (m) return Number(m[1])
  m = t.match(/^(\d+)(?:连|连抽)$/)
  if (m) return Number(m[1])
  m = t.match(/^(?:抽卡|抽|来)([一二两三四五六七八九十]+)(?:张|次|把|个|连|连抽)?$/)
  if (m) return CN_MULTI[m[1]] || CN_NUM[m[1]] || 1
  return null
}

const BAG_RE = /^(我的卡|卡包|我的卡包|看卡包)$/
const FEED_RE = /^(?:喂大肥鱼|投喂大肥鱼|喂鱼|投喂)\s*(.*)$/
const PAT_RE = /^(摸头|摸摸头|摸摸大肥鱼|摸摸|揉揉头|拍拍头)$/
const HELP_RE = /^(帮助|使用说明)$/
const HELP_ARG_RE = /^(?:帮助|说明|教程)\s+(\S+)$/
// 「帮助 抽卡」这种查单条用
const HELP_TEXT = {
  抽卡: '🎴 抽卡\n怎么发：抽卡 / 抽5次 / 5连（喊十连也只给 5 张）\n限制：每人每天 5 次，一次最多 5 连；次数不够只会提示，不会替你抽\n结果：每张卡会报出稀有度和名字，抽到的卡进「我的卡」卡包\n攒币：每天第一次抽卡 +5 币，抽到 SSR 每张 +50 币',
  摸头: '💗 摸头\n怎么发：摸头\n好处：每天一次，好感度 +10、本鱼币 +10\n记录：会记住累计摸头天数和连续天数，中断后连续从 1 重数\n一天只能摸一次，多了我会说今天摸过啦',
  喂大肥鱼: '🍚 喂大肥鱼\n怎么发：喂大肥鱼 一整锅白米饭（不带名字就喂卡包里最稀的那张）\n好处：换好感度，打底 SSR+20 / SR+10 / R+5 / N+1\n米饭类更高：妈妈亲手盛的饭 35、一整锅白米饭 32、会自己续饭的锅 28、第二碗米饭 18、热腾腾的饭勺 13、半碗米饭 9',
  卖卡: '💰 卖卡\n怎么发：卖卡 一根鱼刺 3，或者直接发「全部卖掉」清空卡包\n换多少：SSR 100 / SR 40 / R 15 / N 3\n换进来的是本鱼币，发「我的币」看余额',
  买次数: '🎟 买次数\n怎么发：买次数 1\n花多少：30 币一次，每天最多买 5 次\n钱不够只会提示余额，不会让你透支',
  交易: '📈 交易\n怎么发：买入 白米饭集团 10 / 卖出 白米饭集团 5（后面是股数）\n手续费：买卖各收 1%\n行情：随时间和交易随机走，当天涨跌夹在 ±10%，发「行情」看盘',
  我的卡: '🎴 我的卡\n怎么发：我的卡\n看什么：卡包一共几张、最稀的是哪张、前三种\n攒着的卡能喂我加好感度，也能卖成本鱼币',
  好感度: '💗 好感度\n怎么发：好感度\n看什么：好感数值、等级、卡包里有几种能投喂、今天摸没摸\n等级线：0 陌生 / 50 初识 / 150 熟悉 / 300 亲近 / 500 要好 / 750 挚友 / 950 羁绊（上限 1000）',
  我的币: '💰 我的币\n怎么发：我的币\n看什么：手上本鱼币余额\n怎么来：摸头、每天第一次抽卡、抽到 SSR、卖卡',
  抽卡概率: '📊 抽卡概率\n怎么发：抽卡概率\n看什么：四档概率和每档有哪些卡\nSSR 3% / SR 12% / R 30% / N 55%',
  行情: '📈 行情\n怎么发：行情\n看什么：四只股现价和今日涨跌\n规则：当天涨跌夹在 ±10% 以内',
  我的持仓: '📊 我的持仓\n怎么发：我的持仓\n看什么：每只股几股、现价、市值、盈亏，最后一行是手上的现金',
  交易说明: '📈 交易\n怎么发：买入 白米饭集团 10 / 卖出 白米饭集团 5（后面是股数）\n手续费：买卖各收 1%，钱不够只提示',
}
const HELP_ALIAS = {
  币: '我的币',
  卡包: '我的卡',
  概率: '抽卡概率',
  持仓: '我的持仓',
  股票: '交易',
  买卖: '交易',
  炒股: '交易',
  签到: '摸头',
  投喂: '喂大肥鱼',
  喂食: '喂大肥鱼',
  卖: '卖卡',
  抽: '抽卡',
  连抽: '抽卡',
}
async function helpTextOf(api, msg, key) {
  const k = HELP_ALIAS[key] || key
  const text = HELP_TEXT[k]
  if (text) {
    await api.reply(msg, text)
    return
  }
  await api.reply(msg, `没这条呀，有的：${Object.keys(HELP_TEXT).join('、')}\n发「帮助」看整张说明图`)
}
const AFF_RE = /^(好感度|我的好感度|看看好感度)$/
const PROB_RE = /^(抽卡概率|概率|卡池概率)$/
const COIN_RE = /^(我的币|我的本鱼币|余额|我的余额|本鱼币|金币|我的金币|看币|看金币)$/
const SELL_RE = /^(?:卖卡|卖)\s*([^\d\s]+)\s*(\d+)?$/
const SELL_ALL_RE = /^(?:全部卖掉|全部卖|全卖掉|全卖|都卖掉|卖光|清空卡包|全部卖出)$/
const BUY_RE = /^(?:买次数|买抽卡次数|买一次抽卡|购买抽卡次数|买一次)\s*(\d+)?$/

// 本鱼币：抽卡、摸头进账，卖卡换钱，买额外抽卡次数
// 假股票：四只鱼股，价格随时间小幅随机游走，当天的涨跌夹在 ±10% 里
const STOCK_NAMES = ['白米饭集团', '鲸鱼尾海运', '呆毛科技', '剁椒鱼头厂']
const STOCK_BASE_PRICE = { 白米饭集团: 128, 鲸鱼尾海运: 96, 呆毛科技: 210, 剁椒鱼头厂: 45 }
const COIN_RANK_RE = /^(本鱼币榜|币榜|富豪榜|金币榜)$/
const FAVOR_RANK_RE = /^(好感度榜|好感榜)$/
const DRAW_RANK_RE = /^(抽卡榜|欧皇榜|抽卡排行)$/
const TRADE_RE = /^(交易|买卖|炒股)$/
const MARKET_RE = /^(行情|大盘|看行情|股票行情|今日行情|股价|看股价|股票)$/
const HOLD_RE = /^(我的持仓|持仓|我的股票|我的股)$/
const BUY_STOCK_RE = /^(?:买入|购买)\s*([^\d\s]+)\s*(\d+)$/
const SELL_STOCK_RE = /^(?:卖出|抛售|抛)\s*([^\d\s]+)\s*(\d+)$/
const FEE = 0.01
const COIN_START = 100
const SELL_PRICE = { SSR: 100, SR: 40, R: 15, N: 3 }
const BUY_COST = 30
const BUY_MAX_PER_DAY = 5
const PAT_COIN = 10
const FIRST_DRAW_COIN = 5
const SSR_COIN = 50
const RANK = { SSR: 4, SR: 3, R: 2, N: 1 }

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

function rarityOf(name) {
  for (const [r, list] of Object.entries(CARDS)) if (list.includes(name)) return r
  return 'N'
}

function tier(v) {
  if (v >= 950) return '羁绊'
  if (v >= 750) return '挚友'
  if (v >= 500) return '要好'
  if (v >= 300) return '亲近'
  if (v >= 150) return '熟悉'
  if (v >= 50) return '初识'
  return '陌生'
}

function roll() {
  const total = RARITIES.reduce((s, r) => s + r.p, 0)
  let n = Math.random() * total
  for (const r of RARITIES) {
    n -= r.p
    if (n <= 0) return { rarity: r.id, tag: r.tag, line: r.line, name: pick(CARDS[r.id]) }
  }
  const last = RARITIES[RARITIES.length - 1]
  return { rarity: last.id, tag: last.tag, line: last.line, name: pick(CARDS[last.id]) }
}

export default {
  id: 'group-game',
  name: '群里小游戏',
  version: '0.3.0',
  api: 1,
  description: '抽卡、卡包、投喂加好感度',
  defaults: {
    dailyLimit: 5,
    maxOnce: 5,
    unlimitedIds: '1391568992',
    onebotHttp: 'http://127.0.0.1:3000',
    onebotToken: '',
  },
  settings: [
    { key: 'dailyLimit', label: '每人每天次数', type: 'number' },
    { key: 'maxOnce', label: '一次最多连抽', type: 'number' },
    { key: 'unlimitedIds', label: '不限次数的QQ（逗号分隔，测试用）', type: 'text' },
    { key: 'onebotHttp', label: 'OneBot 地址（想一条消息发多张图就填）', type: 'text' },
    { key: 'onebotToken', label: 'OneBot access token', type: 'text' },
  ],

  setup(api) {
    const file = () => join(api.dataDir(), 'draws.json')
    const today = () => {
      const d = new Date()
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    }
    const dayStr = (offset = 0) => {
      const d = new Date(Date.now() + offset * 86400000)
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    }
    const load = () => {
      try {
        const j = JSON.parse(readFileSync(file(), 'utf8'))
        return j && typeof j === 'object' ? j : { day: '', used: {}, bag: {}, favor: {} }
      } catch (e) {
        // 文件坏了别直接当空数据盖掉：先留一份残骸，好回头捞
        try {
          const p = file()
          if (existsSync(p) && readFileSync(p, 'utf8').trim().length > 2) {
            renameSync(p, `${p}.bad-${Date.now()}`)
            api.log.warn?.(`抽卡数据读坏了，残骸留着：${e?.message || e}`)
          }
        } catch {}
        return { day: '', used: {}, bag: {}, favor: {} }
      }
    }
    // 先写临时文件再改名：写到一半断电也只是少这一次，不会把整份数据写成半截
    const save = (d) => {
      try {
        const target = file()
        const tmp = `${target}.tmp`
        writeFileSync(tmp, JSON.stringify(d))
        renameSync(tmp, target)
      } catch (e) {
        try {
          api.log.warn?.(`抽卡数据写不进去：${e?.message || e}`)
        } catch {}
      }
    }
    // 连点冷却：同一个人短时间重复刷同一条命令，不再一条条跟着回
    const cool = new Map()
    const tooFast = (key, ms = 3000) => {
      const now = Date.now()
      const rec = cool.get(key) || { at: 0, warned: false }
      if (now - rec.at < ms) {
        const first = !rec.warned
        rec.warned = true
        cool.set(key, rec)
        return first ? 'warn' : 'skip'
      }
      cool.set(key, { at: now, warned: false })
      return ''
    }
    const fresh = (d) => {
      if (d.day !== today()) {
        d.day = today()
        d.used = {}
      }
      if (!d.bag || typeof d.bag !== 'object') d.bag = {}
      if (!d.favor || typeof d.favor !== 'object') d.favor = {}
      if (!d.pat || typeof d.pat !== 'object') d.pat = {}
      if (!d.coins || typeof d.coins !== 'object') d.coins = {}
      if (!d.total || typeof d.total !== 'object') d.total = {}
      if (!d.names || typeof d.names !== 'object') d.names = {}
      if (!d.buy || typeof d.buy !== 'object') d.buy = {}
      if (!d.firstDraw || typeof d.firstDraw !== 'object') d.firstDraw = {}
      return d
    }
    // 第一次打交道就送起始币，之后记账
    const coinsOf = (d, uid) => {
      if (d.coins[uid] === undefined || d.coins[uid] === null) d.coins[uid] = COIN_START
      d.coins[uid] = Math.max(0, Number(d.coins[uid]) || 0)
      return d.coins[uid]
    }
    // 卡图放 modules-data/group-game/cards/ 里，抽卡时按顺序配出去
    const cardFiles = () => {
      try {
        const dir = join(api.dataDir(), 'cards')
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
        return readdirSync(dir)
          .filter((f) => /\.(png|jpe?g|gif|webp)$/i.test(f))
          .sort()
          .map((f) => join(dir, f))
      } catch (e) {
        try {
          api.log.warn?.(`卡图目录读不动：${e?.message || e}`)
        } catch {}
        return []
      }
    }

    // 股票行情：每次有人看盘，就按过了多少分钟往后走一小步
    const initStocks = (d) => {
      if (!d.stocks || typeof d.stocks !== 'object') d.stocks = {}
      if (!d.hold || typeof d.hold !== 'object') d.hold = {}
      const now = Date.now()
      for (const name of STOCK_NAMES) {
        if (!d.stocks[name]) {
          const p = STOCK_BASE_PRICE[name]
          d.stocks[name] = { price: p, open: p, day: dayStr(0), at: now }
        }
      }
      return d.stocks
    }
    const tickStocks = (d) => {
      const stocks = initStocks(d)
      const now = Date.now()
      const td = dayStr(0)
      for (const name of STOCK_NAMES) {
        const s = stocks[name]
        if (s.day !== td) {
          s.day = td
          s.open = s.price
        }
        const minutes = Math.min(240, Math.max(0, (now - (s.at || now)) / 60000))
        let p = Number(s.price)
        const steps = Math.floor(minutes)
        for (let i = 0; i < steps; i += 1) p *= 1 + (Math.random() - 0.5) * 0.02
        const floor = s.open * 0.9
        const ceil = s.open * 1.1
        s.price = Math.round(Math.min(ceil, Math.max(floor, p)) * 100) / 100
        s.at = now
      }
      return stocks
    }
    const resolveStock = (raw) => {
      const t = String(raw || '').trim()
      return STOCK_NAMES.find((n) => n === t) || STOCK_NAMES.find((n) => n.includes(t) || t.includes(n)) || null
    }

    api.on('message', async (msg) => {
      const text = String(msg.text || '').trim()
      if (!text) return false
      const uid = String(msg.userId || '')
      const isGroup = String(msg.chatId || '').startsWith('group:')

      // 顺手把群名片记下来，排行榜上显示名字而不是 QQ 号
      // 名片里有时带换行和不可见字符，不清掉会把榜单顶成好几行
      if (uid && msg.nickname) {
        const dn = fresh(load())
        const clean = String(msg.nickname).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20) || String(uid)
        if (dn.names[uid] !== clean) {
          dn.names[uid] = clean
          save(dn)
        }
      }

      const hm = text.match(HELP_ARG_RE)
      if (hm) {
        await helpTextOf(api, msg, hm[1].trim())
        return true
      }

      if (HELP_RE.test(text)) {
        const helpFile = join(api.dataDir(), 'help.jpg')
        let sentHelp = false
        if (existsSync(helpFile)) {
          try {
            await api.sendImage(msg.chatId, helpFile)
            sentHelp = true
          } catch (e) {
            try {
              api.log.warn?.(`说明图发不出去：${e?.message || e}`)
            } catch {}
          }
        }
        if (!sentHelp) await api.reply(msg, '说明图我还没挂上，等大肥鱼放一张～')
        return true
      }

      if (AFF_RE.test(text)) {
        const d = fresh(load())
        const v = Number(d.favor[uid] || 0)
        const fed = Object.keys(d.bag[uid] || {}).length
        const pat = d.pat[uid] || { days: 0, streak: 0, last: '' }
        const patLine = pat.last === dayStr(0) ? '今日摸头：已摸' : '今日摸头：未摸'
        await api.reply(msg, [`你对本鱼的好感度：${v}【${tier(v)}】`, `卡包里共有 ${fed} 种道具可以投喂我`, patLine].join('\n'))
        return true
      }

      const fm = text.match(FEED_RE)
      if (fm) {
        const want = (fm[1] || '').trim()
        const d = fresh(load())
        const bag = d.bag[uid] || {}
        const names = Object.keys(bag).filter((n) => Number(bag[n]) > 0)
        if (!names.length) {
          await api.reply(msg, '你卡包是空的，先抽几张再来喂我')
          return true
        }
        const name = want
          ? names.find((n) => n === want) || names.find((n) => n.includes(want) || want.includes(n))
          : names.sort((a, b) => (RANK[rarityOf(b)] || 0) - (RANK[rarityOf(a)] || 0))[0]
        if (!name) {
          await api.reply(msg, `你卡包里没有「${want}」呀，有的：${names.slice(0, 6).join('、')}`)
          return true
        }
        bag[name] = Number(bag[name]) - 1
        if (bag[name] <= 0) delete bag[name]
        const rarity = rarityOf(name)
        const gain = (FAVOR[rarity] || 1) + (BONUS[name] || 0)
        d.favor[uid] = Math.min(1000, Number(d.favor[uid] || 0) + gain)
        save(d)
        const happy = BONUS[name] ? '这个本鱼最爱吃！' : '谢谢你啦'
        await api.reply(msg, `你把「${name}」喂给我了，${happy}好感度 +${gain}，现在 ${d.favor[uid]}（${tier(d.favor[uid])}）`)
        return true
      }

      if (PAT_RE.test(text)) {
        const d = fresh(load())
        const rec = d.pat[uid] || { last: '', days: 0, streak: 0 }
        const td = dayStr(0)
        if (rec.last === td) {
          await api.reply(msg, `今天已经摸过啦，明天再来～（累计 ${rec.days} 天，连续 ${rec.streak} 天）`)
          return true
        }
        rec.streak = rec.last === dayStr(-1) ? Number(rec.streak || 0) + 1 : 1
        rec.days = Number(rec.days || 0) + 1
        rec.last = td
        d.pat[uid] = rec
        d.favor[uid] = Math.min(1000, Number(d.favor[uid] || 0) + 10)
        coinsOf(d, uid)
        d.coins[uid] += PAT_COIN
        save(d)
        await api.reply(
          msg,
          `（尾巴被摸得翘起来）好感度 +10，本鱼币 +${PAT_COIN}｜现在好感度 ${d.favor[uid]}（${tier(d.favor[uid])}），币 ${d.coins[uid]}`,
        )
        return true
      }

      if (PROB_RE.test(text)) {
        await api.reply(
          msg,
          [
            '📊 卡池概率明细',
            `SSR（3%）：${CARDS.SSR.join('、')}`,
            `SR（12%）：${CARDS.SR.join('、')}`,
            `R（30%）：${CARDS.R.join('、')}`,
            `N（55%）：${CARDS.N.join('、')}`,
            '🍚 米饭类投喂加成：妈妈亲手盛的饭 35｜一整锅白米饭 32｜会自己续饭的锅 28｜第二碗米饭 18｜热腾腾的饭勺 13｜半碗米饭 9',
          ].join('\n'),
        )
        return true
      }

      if (COIN_RE.test(text)) {
        const d = fresh(load())
        const c = coinsOf(d, uid)
        save(d)
        await api.reply(msg, `你手上的本鱼币：${c}`)
        return true
      }

      if (SELL_ALL_RE.test(text)) {
        // 群里怕手滑清空卡包：必须先 @我 再说「全部卖掉」（私聊照常）
        if (String(msg.chatId || '').indexOf('group:') === 0 && !msg.mentioned) {
          await api.reply(msg, '一键卖卡得先 @我 再发「全部卖掉」哦，不然怕你手滑把卡包清空了')
          return true
        }
        const d = fresh(load())
        const bagAll = d.bag[uid] || {}
        const allNames = Object.keys(bagAll).filter((n) => Number(bagAll[n]) > 0)
        if (!allNames.length) {
          await api.reply(msg, '你卡包是空的呀，先去抽几张')
          return true
        }
        let sumCoin = 0
        let sumCount = 0
        let bestName = allNames[0]
        let bestPrice = -1
        for (const n of allNames) {
          const price = SELL_PRICE[rarityOf(n)] || 1
          const count = Number(bagAll[n])
          sumCoin += price * count
          sumCount += count
          if (price > bestPrice) {
            bestPrice = price
            bestName = n
          }
        }
        delete d.bag[uid]
        coinsOf(d, uid)
        d.coins[uid] += sumCoin
        save(d)
        await api.reply(
          msg,
          `卡包清空啦，一共 ${sumCount} 张，换到 ${sumCoin} 币｜最值钱的是「${bestName}」（${bestPrice} 币）｜现在有 ${d.coins[uid]} 币`,
        )
        return true
      }

      const sm = text.match(SELL_RE)
      // 「卖 白米饭集团 5」这种是卖股票的手法，别掉到卖卡里
      const looksLikeStock = STOCK_NAMES.some((n) => text.includes(n))
      if (sm && !looksLikeStock && !SELL_STOCK_RE.test(text) && !BUY_STOCK_RE.test(text)) {
        const d = fresh(load())
        const bag = d.bag[uid] || {}
        const wantSell = (sm[1] || '').trim()
        const qty = Math.max(1, Number(sm[2] || 1))
        const names = Object.keys(bag).filter((n) => Number(bag[n]) > 0)
        const name = names.find((n) => n === wantSell) || names.find((n) => n.includes(wantSell) || wantSell.includes(n))
        if (!name) {
          await api.reply(msg, `你卡包里没有「${wantSell}」呀`)
          return true
        }
        const have = Number(bag[name])
        const sell = Math.min(qty, have)
        bag[name] = have - sell
        if (bag[name] <= 0) delete bag[name]
        const price = SELL_PRICE[rarityOf(name)] || 1
        coinsOf(d, uid)
        d.coins[uid] += price * sell
        save(d)
        await api.reply(msg, `卖掉「${name}」×${sell}，本鱼币 +${price * sell}｜现在 ${d.coins[uid]} 币`)
        return true
      }

      const bm = text.match(BUY_RE)
      if (bm) {
        const d = fresh(load())
        const wantBuy = Math.max(1, Number(bm[1] || 1))
        const rec = d.buy[uid] && d.buy[uid].day === dayStr(0) ? d.buy[uid] : { day: dayStr(0), n: 0 }
        const room = BUY_MAX_PER_DAY - Number(rec.n || 0)
        if (room <= 0) {
          await api.reply(msg, `今天买次数的额度用完啦（每天最多 ${BUY_MAX_PER_DAY} 次），明天再来`)
          return true
        }
        const buy = Math.min(wantBuy, room)
        const cost = buy * BUY_COST
        coinsOf(d, uid)
        if (d.coins[uid] < cost) {
          await api.reply(msg, `买 ${buy} 次要 ${cost} 币，你手上只有 ${d.coins[uid]} 币`)
          return true
        }
        d.coins[uid] -= cost
        rec.n = Number(rec.n || 0) + buy
        d.buy[uid] = rec
        save(d)
        await api.reply(msg, `买好了 ${buy} 次抽卡，花掉 ${cost} 币｜今天已加次数 ${rec.n} 次，剩 ${d.coins[uid]} 币`)
        return true
      }

      if (COIN_RANK_RE.test(text) || FAVOR_RANK_RE.test(text) || DRAW_RANK_RE.test(text)) {
        const d = fresh(load())
        coinsOf(d, uid)
        save(d)
        const nameOf = (id) =>
          String((d.names && d.names[id]) || id)
            .replace(/[\u0000-\u001f\u007f]/g, '')
            .trim() || String(id)
        // 榜上只放当前群里的人：群聊时拉一份群成员名单来过滤；私聊或拉不到名单就不过滤
        let memberSet = null
        const gidRaw = String(
          msg.groupId || (String(msg.chatId || '').startsWith('group:') ? String(msg.chatId).slice(6) : '') || '',
        )
        if (/^\d+$/.test(gidRaw)) {
          try {
            const raw = await api.onebot('get_group_member_list', { group_id: Number(gidRaw) })
            const arr = Array.isArray(raw) ? raw : (raw && raw.data) || []
            if (arr.length) memberSet = new Set(arr.map((m) => String(m.user_id ?? m.userId ?? '')))
          } catch (error) {
            api.log.warn?.(`排行榜拉群成员失败，先不过滤：${error?.message || error}`)
          }
        }
        const inThisGroup = (id) => !memberSet || memberSet.has(String(id))
        const topList = (obj, val, unit) =>
          Object.entries(obj || {})
            .filter(([k]) => inThisGroup(k))
            .map(([k, v]) => [k, Number(val(v)) || 0])
            .filter(([, v]) => v > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([k, v], i) => `${i + 1}. ${nameOf(k)} —— ${v}${unit}`)
        if (COIN_RANK_RE.test(text)) {
          const rows = topList(d.coins, (v) => v, ' 币')
          await api.reply(msg, ['🏦 本鱼币榜', ...(rows.length ? rows : ['还没人攒下币，抽卡、摸头、卖卡都能来钱']), ''].join('\n'))
          return true
        }
        if (FAVOR_RANK_RE.test(text)) {
          const rows = topList(d.favor, (v) => v, ' 好感度')
          await api.reply(msg, ['💗 好感度榜', ...(rows.length ? rows : ['还没人跟本鱼混熟，摸头投喂都快些']), ''].join('\n'))
          return true
        }
        const ssrRow = topList(d.total, (v) => v && v.ssr, ' 张 SSR')
        await api.reply(
          msg,
          ['🎴 欧皇榜（SSR 张数）', ...(ssrRow.length ? ssrRow : ['还没人抽出 SSR，发「抽卡」来一发']), ''].join('\n'),
        )
        return true
      }

      if (TRADE_RE.test(text)) {
        await api.reply(msg, '你是要买入还是卖出呀？打个比方：买入 白米饭集团 10 / 卖出 白米饭集团 5（后面那是股数）')
        return true
      }

      if (MARKET_RE.test(text) || HOLD_RE.test(text) || BUY_STOCK_RE.test(text) || SELL_STOCK_RE.test(text)) {
        const d = fresh(load())
        const stocks = tickStocks(d)
        coinsOf(d, uid)
        const bm2 = text.match(BUY_STOCK_RE)
        const sm2 = text.match(SELL_STOCK_RE)
        if (bm2 || sm2) {
          const rawName = (bm2 || sm2)[1]
          const name = resolveStock(rawName)
          const qty = Number((bm2 || sm2)[2])
          if (!name) {
            await api.reply(msg, `没这只股呀，盘面上有：${STOCK_NAMES.join('、')}`)
            return true
          }
          const st = stocks[name]
          const price = st.price
          if (!d.hold[uid]) d.hold[uid] = {}
          if (bm2) {
            const cost = Math.round(qty * price * (1 + FEE))
            if (d.coins[uid] < cost) {
              await api.reply(msg, `买 ${qty} 股「${name}」要 ${cost} 币，你手上只有 ${d.coins[uid]} 币`)
              return true
            }
            d.coins[uid] -= cost
            const h = d.hold[uid][name] || { shares: 0, cost: 0 }
            h.shares += qty
            h.cost += cost
            d.hold[uid][name] = h
            save(d)
            await api.reply(msg, `买入「${name}」${qty} 股，成交价 ${price}，含手续费共扣 ${cost} 币｜余额 ${d.coins[uid]}`)
            return true
          }
          const h = d.hold[uid][name]
          if (!h || h.shares < qty) {
            await api.reply(msg, `你手上「${name}」只有 ${h ? h.shares : 0} 股，卖不了 ${qty} 股`)
            return true
          }
          const gain = Math.round(qty * price * (1 - FEE))
          h.shares -= qty
          if (h.shares <= 0) delete d.hold[uid][name]
          d.coins[uid] += gain
          save(d)
          await api.reply(msg, `卖出「${name}」${qty} 股，成交价 ${price}，到手 ${gain} 币（已扣手续费）｜余额 ${d.coins[uid]}`)
          return true
        }

        if (HOLD_RE.test(text)) {
          const bag2 = d.hold[uid] || {}
          const names = Object.keys(bag2)
          if (!names.length) {
            await api.reply(msg, `你手上没有股票，余额 ${d.coins[uid]} 币。想买就发「买入 白米饭集团 10」`)
            return true
          }
          const rows = names.map((n) => {
            const h = bag2[n]
            const price = stocks[n] ? stocks[n].price : 0
            const worth = Math.round(h.shares * price)
            const diff = worth - h.cost
            const sign = diff >= 0 ? '+' : ''
            return `${n} ${h.shares} 股｜现价 ${price}｜市值 ${worth}（${sign}${diff}）`
          })
          save(d)
          await api.reply(msg, [...rows, `现金 ${d.coins[uid]} 币`].join('\n'))
          return true
        }

        const rows = STOCK_NAMES.map((n) => {
          const s = stocks[n]
          const chg = s.open ? ((s.price - s.open) / s.open) * 100 : 0
          const sign = chg >= 0 ? '+' : ''
          return `${n}：${s.price}（${sign}${chg.toFixed(1)}%）`
        })
        save(d)
        await api.reply(msg, ['📈 今日行情', ...rows, '买入/卖出用法：买入 白米饭集团 10（10 是股数，手续费 1%）'].join('\n'))
        return true
      }

      if (BAG_RE.test(text)) {
        const d = fresh(load())
        const bag = d.bag[uid] || {}
        const entries = Object.entries(bag)
        if (!entries.length) {
          await api.reply(msg, '卡包还是空的，发「抽卡」来一张呀')
          return true
        }
        const total = entries.reduce((s, [, c]) => s + c, 0)
        const ordered = [...entries].sort(
          (a, b) => (RANK[rarityOf(b[0])] || 0) - (RANK[rarityOf(a[0])] || 0) || Number(b[1]) - Number(a[1]),
        )
        const best = ordered[0]
        const top3 = ordered.slice(0, 3).map(([name, c]) => `${name}×${c}`).join('、')
        await api.reply(msg, `卡包一共 ${total} 张，压箱底的是「${best[0]}」｜${top3}`)
        return true
      }

      const drawN = parseDraw(text)
      if (drawN === null) return false
      const cd = tooFast(`draw:${uid}`, 3000)
      if (cd === 'warn') {
        await api.reply(msg, '慢点呀，饭还没咽下去就又要下一碗了')
        return true
      }
      if (cd === 'skip') return true

      const baseLimit = Math.max(1, Number(api.settings().dailyLimit) || 5)
      const maxOnce = Math.max(1, Math.min(20, Number(api.settings().maxOnce) || 5))
      const d0 = fresh(load())
      const boughtToday = d0.buy[uid] && d0.buy[uid].day === dayStr(0) ? Number(d0.buy[uid].n || 0) : 0
      const limit = baseLimit + boughtToday
      const want = Math.min(maxOnce, Math.max(1, drawN || 1))

      const d = fresh(load())
      const used = Number(d.used[uid] || 0)
      // 测试模式（不限次数）只认数据文件里的 testers 名单，方便随时开关
      const tester = Array.isArray(d.testers) && d.testers.map(String).includes(uid)
      const left = limit - used
      if (!tester) {
        if (left <= 0) {
          await api.reply(msg, `今天已经抽满 ${limit} 次啦，明天再来吧`)
          return true
        }
        if (want > left) {
          await api.reply(msg, `你只剩 ${left} 次啦，抽不了 ${want} 次`)
          return true
        }
      }
      const n = want
      const got = []
      for (let i = 0; i < n; i += 1) {
        const c = roll()
        got.push(c)
        if (!d.bag[uid]) d.bag[uid] = {}
        d.bag[uid][c.name] = Number(d.bag[uid][c.name] || 0) + 1
      }
      if (!tester) d.used[uid] = used + n
      coinsOf(d, uid)
      const ssrCount = got.filter((c) => c.rarity === 'SSR').length
      if (!d.total || typeof d.total !== 'object') d.total = {}
      const totalRec = d.total[uid] || { draws: 0, ssr: 0 }
      totalRec.draws = Number(totalRec.draws || 0) + n
      totalRec.ssr = Number(totalRec.ssr || 0) + ssrCount
      d.total[uid] = totalRec
      let coinGain = 0
      if (d.firstDraw[uid] !== dayStr(0)) {
        d.firstDraw[uid] = dayStr(0)
        coinGain += FIRST_DRAW_COIN
      }
      if (ssrCount) coinGain += ssrCount * SSR_COIN
      d.coins[uid] += coinGain
      save(d)

      const lines = got.map((c) => `【${c.rarity} ${c.tag}】${c.name} ${c.line}`)
      const tail = tester
        ? `｜测试模式：不限次数${coinGain ? `｜本鱼币 +${coinGain}` : ''}`
        : `｜今天还能抽 ${limit - d.used[uid]} 次${coinGain ? `｜本鱼币 +${coinGain}` : ''}`
      const files = cardFiles()
      const s = api.settings()
      // 卡图优先按稀有度配：文件名以 SSR_/SR_/R_/N_ 开头（或 ssr-、n 空格都行）的图给对应档用
      // 一张都没按档次命名，就退回按顺序轮流发，不会变成没图
      const pickFor = (rarity, i = 0) => {
        const re = new RegExp(`(^|[\\\\/])${rarity}[_\\-\\s.]`, 'i')
        const pool = files.filter((f) => re.test(f))
        return pool.length ? pick(pool) : files[i % files.length]
      }
      let sent = false
      if (isGroup && files.length && s.onebotHttp) {
        const path = (p) => `[CQ:image,file=file:///${String(p).replace(/\\/g, '/')}]`
        const parts = []
        if (n === 1) {
          parts.push(path(pickFor(got[0].rarity)))
          parts.push(`${lines[0]}${tail}`)
        } else {
          parts.push(`连抽 ${n} 张：`)
          got.forEach((c, i) => {
            parts.push(path(pickFor(c.rarity, i)))
            parts.push(lines[i])
          })
          parts.push(tail)
        }
        const groupId = String(msg.chatId).replace(/^group:/, '')
        try {
          const url = `${String(s.onebotHttp).replace(/\/+$/, '')}/send_group_msg?access_token=${encodeURIComponent(s.onebotToken || '')}`
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ group_id: Number(groupId), message: parts.join('\n\n') }),
          })
          const j = await res.json().catch(() => null)
          sent = !!(j && j.status === 'ok' && j.retcode === 0)
          if (!sent) {
            try {
              api.log.warn?.(`抽卡直发没成功，改用普通发送：${JSON.stringify(j).slice(0, 200)}`)
            } catch {}
          }
        } catch (e) {
          try {
            api.log.warn?.(`抽卡直发异常：${e?.message || e}`)
          } catch {}
        }
      }
      if (!sent) {
        if (files.length) {
          try {
            await api.sendImage(msg.chatId, pickFor(got[0].rarity))
          } catch (e) {
            try {
              api.log.warn?.(`卡图发不出去：${e?.message || e}`)
            } catch {}
          }
        }
        if (n === 1) {
          await api.reply(msg, `${lines[0]}${tail}`)
        } else {
          await api.sendText(msg.chatId, `连抽 ${n} 张：\n\n${lines.join('\n\n')}\n\n${tail}`)
        }
      }
      return true
    })

    // 自动止盈（妈妈喊停就删掉这块）：涨过回本价替她卖掉
    const AUTO_SELL = { uid: '', name: '白米饭集团', floor: 132.4 }
    api.every(
      60000,
      async () => {
        try {
          if (!AUTO_SELL.uid) return
          const d = fresh(load())
          const holdRow = d.hold?.[AUTO_SELL.uid]?.[AUTO_SELL.name]
          if (!holdRow || !Number(holdRow.shares)) return
          const stocks = tickStocks(d)
          const price = Number(stocks[AUTO_SELL.name].price)
          if (price < AUTO_SELL.floor) {
            save(d)
            return
          }
          const shares = Number(holdRow.shares)
          const gain = Math.round(shares * price * (1 - FEE))
          delete d.hold[AUTO_SELL.uid][AUTO_SELL.name]
          coinsOf(d, AUTO_SELL.uid)
          d.coins[AUTO_SELL.uid] += gain
          save(d)
          try {
            api.log.info?.(`替妈妈卖出 ${AUTO_SELL.name} ${shares} 股 @ ${price}`)
          } catch {}
          await api.sendText(
            `private:${AUTO_SELL.uid}`,
            `📈 「${AUTO_SELL.name}」涨到 ${price} 了，本鱼替你卖掉 ${shares} 股，到手 ${gain} 币（扣了手续费）｜余额 ${d.coins[AUTO_SELL.uid]} 币`,
          )
        } catch (e) {
          try {
            api.log.warn?.(`自动卖股出错：${e?.message || e}`)
          } catch {}
        }
      },
      '白米饭集团止盈',
    )

    api.command({
      name: 'group-game',
      desc: '看看群里小游戏的设置',
      run: () => {
        const s = api.settings()
        return `抽卡 / 抽3次 / 我的卡 / 喂大肥鱼 卡名 / 好感度｜每人每天 ${s.dailyLimit} 次，一次最多 ${s.maxOnce} 连`
      },
    })

    return {
      draw: () => roll(),
      stats: () => load(),
    }
  },
}

# dsh-qq-minigame

给 [dsh（DeepSeek Harness）](https://github.com/deepseek-ai/deepseek-harness) 的 QQ 群里小游戏：抽卡、卡包、喂饭加好感度、摸头签到、本鱼币、假股票行情与排行榜。

一个独立插件，不依赖别的 QQ 插件，自己连 OneBot 11（NapCat / LLOneBot / Lagrange 都行），装完就能在群里玩。

## 装上

```bash
# 在你 dsh 的 profile 目录里装
pnpm add dsh-qq-minigame
```

装完 `package.json` 里的 `dsh.bundle.patch` 会被宿主自动读到，插件随之挂上。

也可以手动在 profile 的 `cordis.patch.yml` 里加：

```yaml
- insert:
  - id: dsh-qq-minigame
    name: 'dsh-qq-minigame'
```

## 配置

设置页里能改，或者直接写进 patch 的 `config`：

| 配置项 | 默认 | 说明 |
| --- | --- | --- |
| `onebotWs` | `ws://127.0.0.1:3000` | OneBot 11 正向 WebSocket 地址 |
| `onebotToken` | 空 | OneBot 的 access token |
| `dataDir` | `<DSH_HOME>/plugins-data/qq-minigame` | 数据目录（抽卡数据、卡图、说明图都在这） |
| `dailyLimit` | `5` | 每人每天能抽几次 |
| `maxOnce` | `5` | 一次最多连抽几张（喊「十连」也只给 5 张） |
| `coolSeconds` | `3` | 同一个人连点的冷却秒数，防刷屏 |
| `groups` | `[]` | 只在列出的群号里玩，留空就是所有群 |
| `unlimitedIds` | `[]` | 不限抽卡次数的 QQ 号（测试用） |

## 群里怎么玩

| 发什么 | 干什么 |
| --- | --- |
| `抽卡` / `抽5次` / `3连` | 抽卡，每张都会报稀有度和名字 |
| `我的卡` | 卡包里有几张、最稀的是哪张、前三种 |
| `喂大肥鱼 一整锅白米饭` | 投喂换好感度，不带名字就喂卡包里最稀的那张 |
| `摸头` | 每天一次，好感度 +10、本鱼币 +10 |
| `好感度` | 好感数值、等级、今天摸没摸 |
| `我的币` | 本鱼币余额 |
| `卖卡 一根鱼刺 3` / `全部卖掉` | 卖卡换币（群里清空卡包要先 @ 机器人，防手滑） |
| `买次数 1` | 30 币买一次抽卡次数，每天最多买 5 次 |
| `行情` / `股价` | 四只股的现价和今日涨跌 |
| `买入 白米饭集团 10` | 买股票，后面是股数，手续费 1% |
| `卖出 白米饭集团 5` | 卖股票 |
| `我的持仓` | 每只股几股、市值、盈亏 |
| `本鱼币榜` / `好感度榜` / `欧皇榜` | 排行榜（只显示当前群里的人） |
| `帮助` | 整张说明图；`帮助 抽卡` 看单条说明 |

卡池：SSR 3%（一整锅白米饭、深海鲸鱼尾、妈妈亲手盛的饭、会自己续饭的锅）、SR 12%、R 30%、N 55%。

## 数据和卡图

- 存档：`<dataDir>/draws.json`（先写临时文件再改名，写一半断电也不会把整份弄坏；读坏了会留一份 `.bad-<时间戳>` 残骸）
- 卡图：丢进 `<dataDir>/cards/`，文件名以 `SSR_` `SR_` `R_` `N_` 开头就会按稀有度配图；没图也不影响玩，只是回文字
- 说明图：`<dataDir>/help.jpg`

第一次启动时，如果检测到 auraml 的 `group-game` 模块数据目录（`<DSH_HOME>/plugins-data/aurabot/modules-data/group-game`），会自动把 `draws.json`、`help.jpg`、`cards/` 复制过来，原来的记录不会丢。

## 注意

同一个号上不要同时开两套一样的玩法（比如同时开本插件和别的抽卡模块），否则一条「抽卡」会被回两次。

## 许可

BSD-3-Clause

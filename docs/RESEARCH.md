# 站点与数据调研

调研日期：2026-11-11。记录初始建仓时的公开接口与五张表快照。

## 本地环境

- 路径：`D:\Project\otherthings\visualjson`（Windows，PowerShell 7）。
- 版本：Node.js `v26.13.0`、npm `11.20.0`、Git `2.56.1.windows.1`。

## MediaWiki 接口

- 站点：Wymbot 共创站（MediaWiki `1.46.0`），Action API：<https://wum.hetonger.cn/api.php>。
- 页面路径：`/wiki/$1`，写入接口启用。
- 五个目标页面均为 `json` 内容模型，调研时无显式保护条目。
- 读取 `Origin: http://localhost:5173` 未返回 CORS 响应头，因此由本地服务代理转发并维护 Cookie 会话。
- 读取修订使用 `action=query`、`prop=revisions|info`、`rvslots=main`。
- 公开 AuthManager 表单包含用户名、密码和记住登录字段；编辑接口支持 `baserevid`、`basetimestamp`、`starttimestamp`、`nocreate`、CSRF Token 与登录断言（后续确认发布时避免传 `basetimestamp`，见 [开源复用记录](OPEN_SOURCE.md)）。

## 初始数据快照（2026-11-11T06:35:04Z）

| 页面 | pageid | revid | 数据量 | 顶层结构 |
| --- | ---: | ---: | --- | --- |
| 地点信息/json | 1110 | 2003 | 16 个地点 | `schemaVersion`, `records` |
| 物品配方/json | 530 | 1969 | 97 个配方 | `schemaVersion`, `testData`, `records` |
| 物品掉落/json | 529 | 2004 | 39 个池，552 条掉落 | `schemaVersion`, `testData`, `description`, `pools` |
| 物品信息/json | 531 | 1920 | 496 个物品 | `schemaVersion`, `testData`, `records` |
| 能否SB洪/json | 578 | 1983 | 59 条记录 | `schemaVersion`, `testData`, `records` |

调研时五表均为 `schemaVersion: 1`，存在的 `testData` 均为 `false`（地点信息无 `testData`）。

### 地点信息

- `cost`、`hours` 为数值（`cost` 可为 `0`，`hours` 含小数）；`distance`、`experience` 可缺省。
- `descriptions` 为数值档位到文本的映射（可为空对象）。
- 当时为 v1 `unlock` 和独立 `entryEquipment` 字段（2026-11-12 已迁移至 v2，见 [发布记录](WIKI_DEPLOYMENT.md)）。
- 地点名同时存在 `?`、`？` 和 `？？`，需原样保留。

### 物品配方

- `配方` 为异构数组：`[产出数量, [材料名, 数量], ...]`；`类别` 含 `item`、`equipment`、`wum`。
- 可选字段：`等级`、`科研条件`、`合成增加收集度`、`每人一次`。
- 三条配方含数量 `0` 的材料（十万伏特刺激器→电刺激器、欧金金魔法→欧洲魔法、忘记收集器→种子收集器），表示需持有但不消耗。

### 物品掉落

- `pools` 数组元素含 `name`、`kind`（调研时为 `travel`/`planting`）和 `drops`。
- 掉落含 `item`、`probabilityStatus`（`known`/`unknown`）、可选 `probability`（`0–1` 小数）、`minQuantity`/`maxQuantity`、可选 `note`。
- 35 个池已知概率合计超过 100%，不校验总和为 100%。
- 同池存在重复物品名（如舞萌币、星），按顺序保留且不去重。
- 调研快照中数量均为非负整数；后续编辑器已扩展支持任意文本。

### 物品信息

- `records` 为物品名 → `{ 收集度正整数: 文本 }`，出现过 `100`、`300`、`500`、`10000`。
- 含 92 个空物品对象和 4 条空白文本；`模块:物品数据` 区分缺省/空白（`pending`）与 `无`（`none`）。

### 能否SB洪

- 值为文本：`能`（34）、`仅申必物品`（16）、`仅更申必物品`（9）。
- `模块:物品数据.getShop` 将缺省或空字符串视为无记录。

## 消费端与存储备忘

- `模板:地点信息` 和 `模板:物品掉落` 父页在调研时不存在，对应 `/json` 子页正常可用。
- Windows 凭据存储选型为 `@napi-rs/keyring`（`2.1.2`，提供 Windows 预编译绑定）：凭据库仅存随机密钥，加密后的 Cookie 文件放 `%LOCALAPPDATA%\VisualJSON`。

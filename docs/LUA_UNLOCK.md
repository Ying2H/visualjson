# 本地 Lua 解锁解析模拟

地点解锁模块 `lua/place_unlock.lua` 已于 2026-11-12 部署到 Wiki，18 个地点全部迁移为 `schemaVersion: 2`（见 [发布记录](WIKI_DEPLOYMENT.md)）。模块只接受 v2 结构。

## 运行命令

```powershell
npm run lua:demo                                    # 纯文本模式，运行 tests/fixtures/unlock-cases.json
npm run lua:demo -- --wiki                          # 模拟 Wiki 链接与转义
npm run lua:demo -- 'path/to/places.json'           # 指定 v2 格式文件
npm run lua:demo -- lua/simulation/locations-v2.json
npm run test:lua                                    # Lua 解锁回归测试
npm run unlock:simulate                             # 只读预览 18 个地点的转换结果
```

- `unlock:capture` 抓取地点源快照，`unlock:simulate -- --write` 生成候选 JSON 与报告；两者采用独占写入，避免覆盖已有文件。
- `tests/fixtures/unlock-cases.json` 是解析用最小用例；`lua/simulation/locations-v2.json` 是从修订 2007 转换的完整 18 地点候选（见 [转换预览](UNLOCK_MIGRATION_PREVIEW.md)）。

已确认的业务规则示例：

- 月宫：环形山收集度达到 **300%**，且装备放大镜或显微镜。
- UFO：装备土钥匙或便携式土钥匙，或持有塔顶钥匙且小型 UFO 收集度达到 **200%**。
- 土星：持有 R.E.V.O. 和小型土星。
- 北月：使用阿波罗？号或阿波罗？号S（`use`）。
- 太阳：持有光环且时间位于 20:00 至次日 6:00。

## 文件职责

| 文件 | 作用 |
| --- | --- |
| `lua/place_unlock.lua` | 实际解锁模块，校验 v2 结构并生成自然语言 |
| `lua/place_data.lua`、`lua/place_intro.lua` | 已发布的地点消费端模块副本 |
| `lua/simulation/common.lua` | 本地 `模块:物品通用` 适配 |
| `src/server/lua-runtime.ts` | Fengari 调用桥（`scripts/lua-runtime.ts` 为转导出） |
| `scripts/lua-unlock.ts` | 命令行预览入口 |
| `scripts/unlock-migration.ts`、`scripts/simulate-unlock-migration.ts` | 一次性迁移转换模拟工具 |
| `tests/lua-unlock.test.ts`、`tests/unlock-migration.test.ts` | Lua 规则与 18 地点转换回归 |

历史部署脚本 `scripts/deploy-unlocks.ts` 已迁至相邻 `wymbot-wiki` 仓库。

## 条件结构（v2）

| 主体 | 字段 | 说明 |
| --- | --- | --- |
| 全部满足 | `and: [节点...]` | 至少一个子节点，可嵌套 |
| 任一满足 | `or: [节点...]` | 至少一个子节点，可嵌套 |
| 持有 | `type: "have"`, `item`, 可选 `count` | `count` 默认 1，正整数 |
| 收集度 | `type: "collection"`, `item`, `percent` | 有限非负数，300 表示 300% |
| 装备 | `type: "equipment"`, `item` | 实际装备 |
| 使用 | `type: "use"`, `item` | 使用指定物品 |
| 自由文本 | `text` | 非空文本可单独作为节点 |

节点级元字段：

- `text`：覆盖当前节点的显示主体，原结构仍参与校验。
- `addition`：在结果后以「且」追加；空白 `text`/`addition` 忽略。
- 省略 `unlock` 表示「无需解锁」；显式的空 `and`/`or`、`null` 或无效节点会报错。
- 深度上限 8 层，节点上限 200 个。所有进入条件统一放在 `unlock`，不再使用 `entryEquipment`、`entryDisabled` 或 `any_of`。

## Lua 接口

```lua
local U = require('模块:地点解锁')
local checked = U.validate(condition)
local rendered = U.render(condition)
local result = U.describe(record, 2)
```

返回值：

- `status = "known"`：附带 `text`。
- `status = "none"`：无解锁条件，文本为「无需解锁」。
- `status = "error"`：附带 `code`、`path`、`message`。
- `describe` 同时返回原始 `condition`。

输出不含外层标题、「解锁条件：」前缀或句号。

## 运行时说明

- 本地使用 [Fengari](https://github.com/fengari-lua/fengari)（Lua 5.3 语义），模块代码保持 Lua 5.1 语法并在真实 Scribunto 上验证通过全部 18 条路线。
- 模拟 VM 仅允许加载本地适配模块并带指令预算。
- `--wiki` 模式用受控链接/转义模拟 `模块:物品通用`，最终页面 HTML 仍以真实 MediaWiki 为准。
- 网页端已接入模块化编辑器与 `/api/unlock-preview` 实时预览，见 [解锁编辑器](UNLOCK_EDITOR.md)。

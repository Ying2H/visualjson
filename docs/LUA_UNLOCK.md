# 本地 Lua 解锁解析模拟

已于 2026-11-12 部署到 Wiki，18 个地点完成转换并通过真实 Scribunto 渲染验证。模块只接受新格式 `schemaVersion: 2`，不包含旧 JSON 兼容或运行时转换。具体修订与保护措施见 [发布记录](WIKI_DEPLOYMENT.md)。

## 运行

```powershell
npm run lua:demo
npm run lua:demo -- --wiki
npm run test:lua
```

也可读取本地文件：

```powershell
npm run lua:demo -- 'path/to/places.json'
```

文件必须是含 `schemaVersion: 2`、`records` 的新格式对象。旧版本、旧条件字段及已移除的 `--legacy` 参数会被拒绝。命令只读文件，不登录或访问 Wiki。

默认运行 `tests/fixtures/unlock-cases.json`，这是解析用的最小示例，不是包含花费、时长等字段的完整地点数据页。

现有 18 个地点的完整本地转换候选在 `lua/simulation/locations-v2.json`，取自 2026-11-12 只读获取的修订 2007；[转换预览](UNLOCK_MIGRATION_PREVIEW.md)列出所有解析结果和未结构化的原因。

```powershell
npm run unlock:simulate
npm run lua:demo -- lua/simulation/locations-v2.json
```

`unlock:simulate` 只读取专用快照并输出结果，默认不写文件、不联网。`scripts/unlock-migration.ts` 是一次性部署转换的模拟工具，未接入网页或 Lua 运行时。仅对已审阅的文字拆分条件，源条件变化时停止，避免自动猜测业务语义。

`unlock:capture` 只读获取源数据，`unlock:simulate -- --write` 可创建候选 JSON 与报告；本项目已生成这些文件，重复执行创建命令会拒绝覆盖已有内容。

已确认的验收规则：

- 月宫：环形山收集度达到 **300%**，且装备放大镜或显微镜。之前的 200% 是笔误。
- UFO：装备土钥匙或**新增的便携式土钥匙**，或持有塔顶钥匙且小型 UFO 收集度达到 **200%**。
- 土星：持有 R.E.V.O. 和小型土星。

便携式土钥匙已写入新格式并发布。北月已使用结构化 `use`，太阳按用户确认改为持有光环；旧源快照保留不变。

## 文件职责

- `lua/place_unlock.lua`：实际 Lua 实现，只负责新格式校验和自然语言生成。
- `lua/simulation/common.lua`：本地 `模块:物品通用` 适配。
- `src/server/lua-runtime.ts`：供本地预览与脚本共享的 Fengari 调用桥；`scripts/lua-runtime.ts` 仅转导出。只负责 JSON 值、Lua 表与结果的传递及文本/链接模拟，不重写条件解析算法。
- `scripts/lua-unlock.ts`：只读命令行示例。
- `tests/lua-unlock.test.ts`：直接运行 Lua 实现的回归测试。
- `scripts/unlock-migration.ts`、`scripts/simulate-unlock-migration.ts`：仅供部署前模拟，将旧快照转换成新格式并通过 Lua 校验；不是兼容层。
- `tests/unlock-migration.test.ts`：验证 18 个地点的转换、字段保真及歧义拒绝。
- `lua/place_data.lua`、`lua/place_intro.lua`：已发布的地点消费端模块。
- 相邻 `wymbot-wiki` 仓库的 `scripts/deploy-unlocks.ts`：固定四页的历史部署脚本，默认只读预检查。管理 Wiki 页面发布工具已从 VisualJSON 移除；旧发布授权不自动延续。

Fengari 是 MIT 许可的开源 Lua VM，使用 **Lua 5.3 语义**。模块使用 Lua 5.1 可用语法和标准功能；本机没有原生 Lua 5.1，但部署后已经通过真实 Scribunto 的全部 18 条地点路线验证。

## 新条件结构

| 主体 | 字段 | 规则 |
| --- | --- | --- |
| 全部满足 | `and: [节点...]` | 至少一个子节点，可嵌套 |
| 任一满足 | `or: [节点...]` | 至少一个子节点，可嵌套 |
| 持有 | `type: "have"`, `item`, 可选 `count` | 数量默认 1，正整数；不表示消耗 |
| 收集度 | `type: "collection"`, `item`, `percent` | 有限非负数，300 表示 300%，不限制最高 100% |
| 装备 | `type: "equipment"`, `item` | 指实际装备，不是仅放在背包中 |
| 使用 | `type: "use"`, `item` | 使用指定物品；不推断数量、消耗或装备要求 |
| 自由文本 | `text` | 非空文字可以单独作为一个节点 |

所有节点允许 `text` 与 `addition`：

- 非空 `text` 只覆盖该节点的显示，不覆盖兄弟条件，不删除原结构。
- 同节点的 `addition` 仍跟在结果之后，连接为“且”。
- 覆盖不免除结构校验；隐藏的非法条件依然报错，避免以后取消覆盖时出现坏数据。
- 空白 `text` 不启用覆盖，空白 `addition` 不追加。
- 混合条件组和带补充的替代分支保留括号；自由文本中的“且/或”仅用于整体括号保护，不被当作可执行逻辑解析。
- 未提供 `unlock` 时仍显示“无需解锁”；显式无效的节点、空 `and/or` 或 `null` 不能降级成无需解锁。

最大嵌套深度 8 层、每棵树最多 200 个节点。未知类型、未知字段、错误数量、循环、空列表或不合法数据返回错误。

## Lua 接口

```lua
local U = require('模块:地点解锁')
local checked = U.validate(condition)
local rendered = U.render(condition)
local result = U.describe(record, 2)
```

返回结构：

- `status = "known"`：存在合法条件；`describe/render` 提供 `text`。
- `status = "none"`：没有解锁条件，提供“无需解锁”。
- `status = "error"`：提供 `code`、`path`、`message`，不会返回误导性的无条件文本。
- `describe` 还提供原始 `condition`，方便查看对应条件树；不转换或改写它。

文本不包含外层标题、“解锁条件：”前缀或最终句号，留给页面展示层决定。

## 部署约定：不保留旧格式兼容

- 新模块只识别新条件树，版本 1、`any_of`、旧物品映射和游戏内部字段均直接报错。
- 所有进入条件必须统一放在 `unlock`；不再接受独立的 `entryEquipment`、`entryDisabled`。
- 运行时没有 `normalize`、旧优先级选择、旧字段忽略或兼容警告分支。
- 数据转换属于后续一次性部署步骤，不是长期兼容层；需在启用新 Lua 前完成，并核对每个地点的自然语言结果。
- 旧快照仍供网页的独立回归测试和旧草稿基准读取使用，未删除或重写；新 Lua 不读取它们。

## 模拟边界

默认纯文本模式用于校验措辞与括号。`--wiki` 模式使用受控链接与转义模拟，**不等同于完整 MediaWiki 的 `mw.title`、`mw.text.nowiki` 或页面 HTML 渲染**；部署时模块会使用真实的 `模块:物品通用`。

模拟 VM 不提供文件、系统、动态加载或任意模块访问，只允许加载本项目适配模块，并设置执行指令预算。用户 JSON 只作为数据传入，不作为 Lua 程序执行。

已完成本地转换、线上 Lua 发布与实际数据迁移。网页已接入专用模块化条件编辑与实际 Lua 预览；旧草稿保留源码检查，可通过“放弃草稿”恢复最新线上内容，禁止将线上 v2 降回 v1。跨 schema 条件语义合并仍留待后续阶段。界面与暂存保护见 [编辑器说明](UNLOCK_EDITOR.md)。

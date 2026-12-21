# 物品样板文档更新记录

日期：2026-11-13。按当前线上 Lua 与数据更新了 [物品样板文档](https://wum.hetonger.cn/wiki/物品样板文档)。2026-11-17 仓库拆分后，相关更新脚本与章节源码迁至相邻 `wymbot-wiki` 仓库（见 [隔离记录](REPOSITORY_SPLIT.md)）。

## 发布结果

- 页面 ID：1387；内容模型：`wikitext`。
- 修订：1979 → [2101](https://wum.hetonger.cn/index.php?title=物品样板文档&oldid=2101)。
- 发布时间：2026-11-13T03:46:48Z。
- SHA-256：`2aad4f6665eeeb29fdbb2f42bc31db02c191b830223cebe0ed1ca57a6b8e7c37`。
- 发布后渲染正常，所涉 40 个参考页面修订未变。

## 主要改动

- 明确地点表为 `schemaVersion: 2`，其余四张物品表仍为 `1`；更新地点整页骨架。
- 用 `and`、`or`、`have`、`collection`、`equipment`、`use` 替代旧解锁说明，补齐数量、百分比、8 层 / 200 节点上限。
- 说明节点 `text` 仅覆盖显示主体、`addition` 以「且」追加，且原结构仍参与校验。
- 说明省略 `unlock` 表示无需解锁，空组、空文字与旧 `entryEquipment`/`entryDisabled` 字段会报错。
- 补入月宫、UFO、北月与太阳当前条件（太阳按修订 2100 保留「夜间或持有回溯之钟」的替代路线）。
- 补充旅行模板地点导航、分项开关覆盖规则、默认三级标题，以及四种来源池、唯一池名、收集度分类与 SB洪空字符串/纯空白差异。
- 保留原有普通物品、配方、种子、装备与图片等章节。

## 参考修订

| 页面 | 修订 |
| --- | ---: |
| 模块:物品配置 / 物品通用 | 785 / 786 |
| 模块:物品数据 / 物品产出 / 物品合成 / 物品收集度 | 1977 / 1978 / 1891 / 778 |
| 模块:地点解锁 / 地点数据 / 地点介绍 / 地点描述 | 2009 / 2011 / 2012 / 1348 |
| 模板:物品介绍 / 旅行介绍 / 所有地点 | 730 / 2002 / 2097 |
| 模板:物品信息/json / 物品配方/json / 物品掉落/json / 能否SB洪/json / 地点信息/json | 2020 / 2018 / 2019 / 1983 / 2100 |

完整 40 页清单见 `wymbot-wiki` 中的 `scripts/item-documentation-wiki.ts`。

## 验证与文件

- 文档内 21 个 JSON 代码框（含 5 个解锁树）均通过实际 Lua 模块校验（Fengari + `mw.loadJsonData` 语义模拟）。
- 月宫、UFO、北月、太阳及整页预览均通过 `action=parse` / Scribunto 渲染。
- 当时 TypeScript、182 项单元/集成测试与生产构建通过（新增 15 项文档测试）。
- 源码路径（现位于 `wymbot-wiki`）：`wiki/item-documentation-place.wikitext`、`scripts/item-documentation-content.ts`、`scripts/update-item-documentation.ts`（默认只读核验，`--apply` 才提交，带 `baserevid: 1979` 与 `nocreate`）。
- 原文备份、候选全文与核验结果留在 VisualJSON 忽略目录 `.local/item-documentation-2026-11-13T03-46-47-720Z-c1a70a3b/`。

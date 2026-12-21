# 地点解锁重构发布记录

日期：2026-11-12。目标站点：<https://wum.hetonger.cn/>。使用 `.env` 中 `wikiUser` / `wikiKey` BotPassword 通过 `action=login` 发布，会话仅存于内存并在完成后注销。

## 已发布页面

| 页面 | 发布前修订 | 发布后修订 |
| --- | ---: | ---: |
| [模块:地点解锁](https://wum.hetonger.cn/index.php?title=模块:地点解锁&oldid=2009) | 不存在 | 2009 |
| [模板:地点信息/json](https://wum.hetonger.cn/index.php?title=模板:地点信息/json&oldid=2010) | 2007 | 2010 |
| [模块:地点数据](https://wum.hetonger.cn/index.php?title=模块:地点数据&oldid=2011) | 1683 | 2011 |
| [模块:地点介绍](https://wum.hetonger.cn/index.php?title=模块:地点介绍&oldid=2012) | 1899 | 2012 |

其余四张物品 JSON 页面未改动。

## 主要变更

- 地点 JSON 全部迁至 `schemaVersion: 2`，统一使用 `unlock`。
- 支持 `and`、`or`、`have`、`collection`、`equipment`、`use` 以及节点级 `text`、`addition`。
- 月宫：环形山收集度达到 **300%** 且装备放大镜或显微镜。
- UFO：新增便携式土钥匙装备替代条件。
- 北月：使用阿波罗？号或阿波罗？号S。
- 太阳：持有光环且时间位于 20:00 至次日 6:00。
- `模块:地点数据` 校验并调用解锁模块，`模块:地点介绍` 复用解析结果并保留人工覆盖参数。

## 校验与备份

- `模块:物品通用` 保持修订 786。
- 更新已有页带 `baserevid`、`nocreate`、账号断言（不传 `basetimestamp`）；新模块带 `createonly`。
- 完成后通过 `action=parse` 与真实 Scribunto / `地点前往` 模板验证全部 18 个地点，渲染结果与本地 Lua 一致。
- 公开原文备份、修订结果与渲染 HTML 位于忽略目录 `.local/wiki-unlock-deploy-2026-11-12T01-59-24-426Z-c58a7597/`。
- 发布脚本 `scripts/deploy-unlocks.ts`（`unlock:deploy`，默认只读预检查、`--apply` 执行）已于 2026-11-17 迁至相邻 `wymbot-wiki` 仓库，见 [隔离记录](REPOSITORY_SPLIT.md)。

# 测试样例

这里存放从 Wymbot 共创站（<https://wum.hetonger.cn/>）抓取的公开 JSON 快照和本地最小用例，用于离线解析、Schema 校验与回归测试。数据内容归原站点及其贡献者。

- `locations.json`、`recipes.json`、`drops.json`、`items.json`、`shops.json`：2026-11-11 抓取的五张表快照。
- `fishing.json`：2026-11-17 抓取的 `模板:钓鱼掉落/json` 修订 2114 快照。
- `locations-unlock-source.json`：2026-11-12 抓取的地点修订 2007，供解锁转换模拟使用。
- `unlock-cases.json`：本地编写的解锁 v2 最小测试集（含月宫 300% 与 UFO 便携式土钥匙）。

`scripts/capture-fixtures.ts` 用于公开抓取样例，使用独占写入，避免覆盖已有文件。

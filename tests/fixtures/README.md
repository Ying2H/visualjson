# 真实站点只读样例

这些 JSON 文件为 Wymbot 共创站五个公开数据页面的修订快照，2026-11-11 通过读取 API 获取，用于离线解析与保真回归测试。

来源：<https://wum.hetonger.cn/>。内容归原站点及其贡献者；不将数据内容声明为本项目原创代码。

快照包含页面标题、修订号、时间和 JSON 原文，不包含用户账密、Cookie 或 Token。测试不会把样例发布回 Wiki。

`scripts/capture-fixtures.ts` 仅公开读取，并使用独占写入，拒绝覆盖已有样例。

`locations-unlock-source.json` 是 2026-11-12 只读获取的地点修订 2007，单独供一次性转换模拟使用，不替换原有 `locations.json`。`unlock-cases.json` 是本地编写的新条件最小验收数据，包含月宫 300% 和 UFO 新增的便携式土钥匙。

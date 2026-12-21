# 游戏物品 API 可行性验证

日期：2026-12-14。使用本机 Node.js、现有 `WikiClient` 和 `.env` 测试账号验证：本地服务可复用同站 Wiki 登录会话读取库存、物品详情和图片，并与 `模板:物品信息/json` 做差异对比。

## 实测接口

| 验证项 | 接口 | 结果 |
| --- | --- | --- |
| 账号与会话 | MediaWiki `clientlogin` + `GET /game/api.php?action=me` | 匿名 `401`；带同站 Wiki Cookie 返回 `200`，账号一致 |
| 库存与分页 | `GET /game/api.php?action=game-state&resource=inventory`（支持 `q`、`cat`、`stock`、`page`） | `stock=false` 返回 47 条可见记录；`stock=true` 返回 46 条（两页 27 + 19 条），ID 无重复 |
| 物品详情 | 库存响应 `data.items[]` | 含 `id`、`name`、`cat`、`count`、`collection`、`descriptions`（`level` + `text`）、`image` |
| 图片 | `GET /game/api.php?action=game-image&kind=item&id=…` | 匿名 `401`；带 Cookie 返回 `200 image/png`，样本 7456 字节 |
| 对比物品信息表 | `模板:物品信息/json` 的 `records` | 修订 2176 共 530 条；精确匹配命中 39 条，7 件待核对差异（其中 1 件带可读描述）；7 条可见描述均与 Wiki 一致 |

前端源码参考：[gateway.js](https://wum.hetonger.cn/gametest/gateway.js?v=20261121-production)、[app.js](https://wum.hetonger.cn/gametest/app.js?v=20261212-workshop)。

## 备注

- 测试样本共返回 12 条描述档位，均在相应物品的账号收集度以内。
- `模板:物品信息/json` 结构为 `records[物品名][档位] = 描述`，对比字段取 `descriptions[].level` 与 `descriptions[].text`。

## 复现

需要根目录 `.env` 中配置 `usr` 与 `pwd`：

```powershell
node --env-file=.env --import tsx scripts/probe-game-api.ts
```

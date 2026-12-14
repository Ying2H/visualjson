# 游戏物品 API 可行性验证

2026-12-14，用本机 Node.js、VisualJSON 现有的 `WikiClient` 和 `.env` 测试账号实测。结果表明，本地服务可复用 Wiki 登录会话读取库存、物品详情和图片，并与 Wiki 物品信息表做差异对比。本次线上操作限于建立测试会话和只读查询。

## 接口与实测结果

| 验证项 | 接口 | 实测 |
| --- | --- | --- |
| 账号与会话 | 现有 MediaWiki `clientlogin`，随后 `GET /game/api.php?action=me` | Wiki 登录通过。游戏接口匿名返回 `401`，带同站 Wiki Cookie 返回 `200`，账号一致。 |
| 库存与分页 | `GET /game/api.php?action=game-state&resource=inventory`，支持 `q`、`cat`、`stock`、`page` | `stock=false` 报告 47 条可见记录。`stock=true` 返回 46 条持有物品，两页分别 27 和 19 条，ID 无重复。 |
| 物品详情 | 同一库存响应 `data.items[]` | 按 `q` 搜索找到了样本。条目包含 `id`、`name`、`cat`、`count`、`collection`、`descriptions` 和 `image`，描述档位由 `level` 和 `text` 组成。 |
| 图片 | 读取条目的 `image` URL，样本为 `GET /game/api.php?action=game-image&kind=item&id=…` | 匿名返回 `401`。带同一 Cookie 返回 `200`、`image/png`，共 7456 字节，文件头符合 PNG。 |
| 对比 Wiki 物品信息表 | 读取 `模板:物品信息/json` 的 `records` | 修订 `2176` 有 530 条记录。以 ID 或名称精确匹配均命中 39 条，另外 7 件为待核对差异，其中 1 件带当前账号可读的描述。已匹配物品的 7 条可见描述均与 Wiki 对应档位文本一致。 |

网页使用同站 Cookie 调用这些 GET 接口，物品详情和图片地址都随库存条目返回。源码见 [游戏请求封装](https://wum.hetonger.cn/gametest/gateway.js?v=20261121-production)和[测试页物品界面](https://wum.hetonger.cn/gametest/app.js?v=20261212-workshop)。

## 实测覆盖范围

- 验证覆盖一个账号的持有库存和一张物品样图。该账号的库存共返回 12 条描述档位，档位均在相应物品的账号收集度以内。样本在 Wiki 中有三个档位，其中一档出现在游戏响应中。
- 当前物品信息 JSON 的格式为 `records[物品名][档位] = 描述`。库存中的数量和收集度用于解释账号看到的内容，Wiki 描述档位的对比使用 `descriptions[].level` 和 `descriptions[].text`。按 ID 和名称的精确匹配结果只覆盖本次账号样本。

## 复现

在项目根目录使用既有 `.env` 中的 `usr` 和 `pwd` 运行。

```powershell
node --env-file=.env --import tsx scripts/probe-game-api.ts
```

探测脚本在进程内持有 Cookie，向固定的同站游戏接口发起请求，并在控制台输出状态、计数和样本图片类型。

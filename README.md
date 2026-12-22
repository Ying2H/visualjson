# VisualJSON

Wymbot 共创站（<https://wum.hetonger.cn/>）的本地 MediaWiki JSON 可视化编辑器，提供六张业务数据表的专用表单、模块化解锁条件编辑（复用实际 Lua 模块预览）、原始 JSON 编辑、草稿暂存、三方合并和游戏物品扫描。

Wiki 模块、模板与文档的发布工具已拆到相邻的 `wymbot-wiki` 仓库，本仓库只负责业务 JSON 编辑和游戏扫描勾选的物品图片上传。

## 支持页面

- `模板:地点信息/json`（`locations`）
- `模板:物品配方/json`（`recipes`）
- `模板:物品掉落/json`（`drops`）
- `模板:物品信息/json`（`items`）
- `模板:能否SB洪/json`（`shops`）
- `模板:钓鱼掉落/json`（`fishing`）

## 启动

需要 Node.js 22.12+（已在 Windows + Node.js 26.13.0 上验证）。

```powershell
npm install
npm run build
npm start
```

访问 <http://127.0.0.1:4317>，仅监听本机。

开发模式（前端热更新，后端修改需重启）：

```powershell
npm run dev
```

离线演示模式（使用合成数据，登录表单可填任意测试账号）：

```powershell
$env:VISUALJSON_DEMO = '1'
npm run dev
```

切回真实站点：`Remove-Item Env:VISUALJSON_DEMO` 后重启。

## 使用说明

### 编辑与同步

- 在顶部切换页面、搜索条目，用表单或原始 JSON 编辑；修改自动防抖暂存到浏览器 IndexedDB，需要备份时点击「导出草稿」。
- 顶部「同步」会重新拉取六张表：可自动合并的线上变更直接并入草稿，冲突项逐条选择。每次重启本地服务后首次打开页面也会自动同步一次。
- 「放弃草稿」仅作用于当前页面和当前账号，确认后重新拉取最新线上修订；未登录时编辑的内容可在登录后选择是否转入账号草稿。
- 发布前登录 Wiki 并核对差异，按页依次确认提交。
- 固定使用 `http://127.0.0.1:4317`：换端口、换浏览器或改用 `localhost` 会切换 IndexedDB 存储空间。
- 勾选「记住登录」时，AES-256-GCM 加密的 Wiki Cookie 会话保存在 `%LOCALAPPDATA%\VisualJSON\wiki.session.enc`，随机密钥存于 Windows 凭据管理器；凭据库不可用时退回内存会话。若站点触发验证码或额外认证，会在保留草稿后提示到 Wiki 处理。

### 各类表要点

- **地点信息**：解锁条件使用模块化编辑器（`and`/`or` 嵌套、持有、收集度、装备、使用、自由文本及节点文字替代/补充），预览直接调用本地 `lua/place_unlock.lua`。距离、经验清空后保留输入框，移除需点击移除按钮。
- **物品配方**：材料数量 `0` 表示「需持有，不消耗」。
- **物品掉落**：紧凑单行表格，最小/最大数量支持非负整数或任意文本（如 `未知`、`>10`），两端均为数字时校验最小值不大于最大值。
- **钓鱼掉落**：左侧分「钓场」和「分解」两组，共用一份草稿；细则见 [钓鱼编辑器](docs/FISHING_EDITOR.md)。
- **跨页引用**：新增、复制、改名、删除仅改当前页，跨页关联只做提示。

### 游戏物品扫描

1. 登录与游戏网页端共用的 Wiki 账号，点击工具栏「扫描」。
2. 可设置背包起始页和结束页（留空分别取第 1 页和最后一页），取与实际页码的交集；按需开启描述和图片扫描。
   - **快扫模式**：Wiki 已有非空 500% 描述时跳过描述扫描；已有同名图片时跳过图片下载与比对。
   - **省略碎片**（默认开启）：跳过名称为「五位数字 + 碎片」的物品。
3. 「设置」中可调「API 访问间隔」（默认 500 ms，范围 100–10000 ms）和「扫描并发数」（默认 2，范围 1–6）。背包按页串行读取，描述和图片按并发设置请求，所有请求共用访问间隔。
4. 扫描结果分「文本」和「图片」，各自独立勾选：
   - **文本**按「新增物品」「新增描述」「修改描述」分组，支持分组或全量选择；勾新物品描述会连带勾选该物品。应用后写入本地物品信息草稿，通过「发布」提交。
   - **图片**展示与 Wiki 同名文件的差异，支持全选/全不选；跳过问号占位图和「开盒机」头像。默认不选，勾选后在结果窗口直接上传（覆盖前重新核对 Wiki 文件）。

## 常用命令

```powershell
npm run check          # TypeScript 类型检查
npm test               # Vitest 单元/集成测试
npm run build          # 类型检查 + 前后端构建
npm exec -- playwright install chromium
npm run test:e2e       # Playwright 浏览器测试
npm run smoke          # 离线服务冒烟检查（加 -- --live 检查线上六表只读）
```

### 本地 Lua 解锁模拟

```powershell
npm run lua:demo                                    # 用 tests/fixtures/unlock-cases.json 跑预览
npm run lua:demo -- lua/simulation/locations-v2.json
npm run test:lua                                    # Lua 解锁回归
npm run unlock:simulate                             # 只读预览 18 个地点的 v2 转换结果
```

## 目录结构

```text
src/client/     React 前端与六类编辑器
src/server/     Fastify 本地服务、Wiki 客户端、游戏扫描与会话加密
src/shared/     Schema 校验、JSON 保真解析、草稿与三方合并
lua/            只读 Lua 模块副本与转换模拟数据
scripts/        冒烟检查、快照抓取、Lua 预览与游戏 API 探测脚本
tests/          单元、集成、E2E 测试与离线样例
docs/           设计与记录文档
```

## 文档

- **功能与架构**
  - [钓鱼 JSON 编辑器](docs/FISHING_EDITOR.md)
  - [模块化解锁编辑器与放弃草稿](docs/UNLOCK_EDITOR.md)
  - [本地 Lua 解锁模拟](docs/LUA_UNLOCK.md)
  - [游戏物品 API 验证](docs/GAME_API_FEASIBILITY.md)
  - [开源复用与接口说明](docs/OPEN_SOURCE.md)
  - [项目方案与阶段记录](docs/PLAN.md)
- **历史记录与调研**
  - [站点与数据调研](docs/RESEARCH.md)
  - [地点解锁转换预览](docs/UNLOCK_MIGRATION_PREVIEW.md)
  - [地点解锁重构发布记录](docs/WIKI_DEPLOYMENT.md)
  - [物品样板文档更新记录](docs/ITEM_DOCUMENTATION.md)
  - [Wiki 开发仓库隔离记录](docs/REPOSITORY_SPLIT.md)
  - [钓鱼来源扩展方案（设计稿）](docs/FISHING_PLAN.md)
  - [钓鱼参考数据核对](docs/FISHING_REFERENCE.md)
  - [验收记录](docs/VERIFICATION.md)

## 许可与数据来源

项目原创代码采用 [MIT License](LICENSE)。

以下来自 Wymbot 共创站（<https://wum.hetonger.cn/>）的内容不在 MIT 授权范围内，版权归原站点及贡献者所有：

- `tests/fixtures/` 中的站点 JSON 快照（`locations.json`、`recipes.json`、`drops.json`、`items.json`、`shops.json`、`fishing.json`、`locations-unlock-source.json`）及 `lua/simulation/locations-v2.json`。
- `lua/place_data.lua`、`lua/place_intro.lua`（线上 Wiki 模块的只读副本）。

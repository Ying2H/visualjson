# VisualJSON

用于 Wymbot 共创站的 MediaWiki JSON 可视化编辑器。

## 当前状态

已实现六类业务 JSON 表单、模块化解锁编辑与实际 Lua 预览、原始 JSON、草稿暂存与导入导出、三方合并、修订保护和安全会话存储。本仓库支持发布指定的业务 JSON 表，以及上传从游戏扫描结果中勾选的物品图片。Wiki 模块／模板发布工具已迁至独立仓库。最新验证结果见[验收记录](docs/VERIFICATION.md)。

已读取真实站点数据并保存离线回归样例。2026-11-12 按用户授权使用 `.env` 的 BotPassword 发布四个地点相关页面，没有创建线上测试页面；详见[发布记录](docs/WIKI_DEPLOYMENT.md)。

2026-11-13 按当前线上 Lua 与数据更新[物品样板文档](https://wum.hetonger.cn/wiki/物品样板文档)，修订2101；只修改文档，不修改 Lua 或数据，详见[文档更新记录](docs/ITEM_DOCUMENTATION.md)。

2026-11-17，Wiki Lua／模板开发与管理页面发布工具已隔离到 `D:\Project\otherthings\wymbot-wiki`。本仓库不再提供 `unlock:deploy`／`wiki:docs` 命令，五页可视化业务编辑范围不变。解锁预览仍使用本仓库的只读 Lua 副本，不依赖相邻仓库；见[隔离记录](docs/REPOSITORY_SPLIT.md)。

随后按用户要求新增 `模板:钓鱼掉落/json` 支持，业务JSON白名单扩为六张。只同步已发布的JSON契约，不加载或覆盖Wiki仓库Lua，不登录／修改线上数据；新增表仍需用户在界面查看差异并确认发布。见[钓鱼编辑器](docs/FISHING_EDITOR.md)。

## 启动

需要 Node.js 22.12+；已在本机 Node.js 26.13.0 和 Windows 上构建验证。

```powershell
npm install
npm run build
npm start
```

打开 <http://127.0.0.1:4317>。服务只监听本机；按 `Ctrl+C` 停止。

开发界面：`npm run dev`，仍使用相同端口和浏览器草稿来源；前端支持热更新，后端修改后需要重启。

离线演示（不会连接或修改真实 Wiki）：

```powershell
$env:VISUALJSON_DEMO = '1'
npm run dev
```

结束演示后恢复真实读取：`Remove-Item Env:VISUALJSON_DEMO`，再重新启动。演示登录可填写任意测试账号，**不要输入真实密码**。

## 使用

1. 选择页面、搜索条目，在表单或 JSON 中编辑。
2. “已暂存”表示当前内容已写入 IndexedDB；需要独立备份时点击“导出草稿”。
3. 发布前登录 Wiki，查看最终差异；线上更新会触发三方合并，同字段或复杂列表冲突由你选择。
4. 多页面逐页确认与发布，失败后停止，已经成功的页面不会自动回滚。

### 游戏物品扫描

1. 登录与游戏网页端共用的 Wiki 账号，点击工具栏的「扫描」。背包扫描会读取当前账号可见的全部背包页。描述和图片扫描按需开启。「省略碎片」默认开启，跳过名称由恰好五位数字和「碎片」组成的物品。
2. 「设置」中的「API 访问间隔」默认 500 毫秒，可设为 250 至 10000 毫秒。扫描窗口会按背包、描述、图片显示进度。
3. 扫描结果中勾选新增物品、描述档位或文本差异，查看修改预览后应用到本地物品信息草稿。通过编辑器的「发布」统一提交。未解锁或空白的描述只保留现有 Wiki 档位。
4. 图片列表显示同名 Wiki 文件和可上传的图片差异。问号占位图和「开盒机」头像会跳过上传。图片默认不选，勾选后可在结果窗口直接上传，覆盖同名图前会重新核对 Wiki 文件。

物品接口和会话的只读实测见[可行性验证](docs/GAME_API_FEASIBILITY.md)。

### 编辑器

地点解锁采用模块化条件编辑器，支持“全部满足／任一满足”嵌套、持有、收集度、装备、使用和自由文本。节点菜单提供复制、移动、分组与文字替代／补充；自然语言预览由本地实际 Lua 模块生成。

放弃某一页的本地修改：点击“放弃草稿”，确认后重新读取最新线上内容。读取失败或草稿被其他标签页更新时不会删除；其他页面草稿保留。需要留存旧修改时请先导出。

首次未登录编辑后再登录，会询问是否将未登录草稿转入当前账号；不会覆盖该账号已有的修改。

掉落采用紧凑单行表格，最小/最大数量支持非负整数或文本 `未知`；窄屏可在表格内横向滚动。地点的距离、经验清空后仍保留输入框，只有点击移除按钮才删除字段；空框为编辑中的临时状态，发布前需填写数字或手动移除。

浏览器清理站点数据会删除 IndexedDB 草稿，记得导出备份。固定使用 `127.0.0.1:4317`，更换端口、浏览器或改用 `localhost` 会进入不同的浏览器存储空间。

“记住登录”仅保存经 AES-256-GCM 加密的 Wiki Cookie 会话，随机密钥放在 Windows 凭据管理器；加密文件位于 `%LOCALAPPDATA%\VisualJSON\wiki.session.enc`。不保存密码，Wiki 会话到期仍须重新登录。凭据库不可用时明确提示，仅保持内存登录。

站点如要求第三方认证、不支持的额外认证或编辑验证码，首版会停止并保留草稿，提示到 Wiki 核验，不绕过认证。

## 验证命令

```powershell
npm run check
npm test
npm exec -- playwright install chromium
npm run test:e2e
npm run smoke
```

`npm run smoke -- --live` 仅检查真实 Wiki 的六张业务JSON读取，不登录、不编辑；其他自动化测试使用离线样例或模拟 API。

## 本地 Lua 解锁模拟

```powershell
npm run lua:demo
npm run test:lua
```

使用实际 Lua 代码解析嵌套 `and/or`、持有、收集度、装备、使用及节点文字，仅接受 `schemaVersion: 2`，不保留旧 JSON 兼容。月宫按 300%，UFO 包含便携式土钥匙，北月使用 `use`，太阳为持有光环；已完成线上迁移，详见 [Lua 说明](docs/LUA_UNLOCK.md)。

现有 18 个地点（线上修订 2007）的本地转换候选位于 `lua/simulation/locations-v2.json`，完整结果见[转换预览](docs/UNLOCK_MIGRATION_PREVIEW.md)。只读查看全部解析结果：

```powershell
npm run unlock:simulate
npm run lua:demo -- lua/simulation/locations-v2.json
```

一次性转换脚本独立于新 Lua 解析器和网页，不把旧格式兼容加回运行时。概率进入说明仍保留文字；太阳从“合成光环”改为“持有光环”是用户确认的业务修正。网页已支持专用模块化条件编辑，详见[编辑器说明](docs/UNLOCK_EDITOR.md)。

## 编辑范围

站点：<https://wum.hetonger.cn/>。

- `模板:地点信息/json`
- `模板:物品配方/json`
- `模板:物品掉落/json`
- `模板:物品信息/json`
- `模板:能否SB洪/json`
- `模板:钓鱼掉落/json`

## 已确认的方向

- Windows 优先，在本机启动服务，通过浏览器使用。
- 六套专用表单，配合搜索、原始 JSON 编辑及提交差异预览；钓鱼表内分钓场／分解两组，共用一份草稿。
- 支持新增、复制、修改、删除、改名；跨页面关联只提示，不自动联动修改。
- 自动本地暂存、刷新及重启后的恢复、草稿文件导入导出。
- 三方合并：可明确判断无冲突的修改合并，有冲突时人工确认，禁止静默覆盖。
- 支持记住登录，以操作系统安全存储保护会话凭据，不保存密码。
- 配方材料数量 `0` 表示需要持有，但不消耗。

## 文档

- [站点与数据调研](docs/RESEARCH.md)
- [项目方案、实施阶段与验收标准](docs/PLAN.md)
- [开源复用与许可证](docs/OPEN_SOURCE.md)
- [验收记录与尚未实测的边界](docs/VERIFICATION.md)
- [Wiki 发布记录](docs/WIKI_DEPLOYMENT.md)
- [解锁编辑器与放弃草稿](docs/UNLOCK_EDITOR.md)
- [物品样板文档更新记录](docs/ITEM_DOCUMENTATION.md)
- [钓鱼 JSON 编辑器与隔离边界](docs/FISHING_EDITOR.md)

账号、密码、Cookie、Token 和运行时凭据不得写入仓库或草稿文件。请勿在聊天中提供真实密码；实现后在本地登录界面输入。

# Wiki 开发仓库隔离

2026-11-17，按用户要求建立相邻独立 Git 仓库 `D:\Project\otherthings\wymbot-wiki`。

- Wiki 模块／文档发布客户端、固定范围脚本、其测试和必要依赖已迁移，目标文件在删除原文件前逐字节核验。
- VisualJSON 移除 `unlock:deploy`／`wiki:docs` 管理命令；浏览器的五页业务 JSON 编辑与登录功能不扩大权限。
- `src/server/lua-runtime.ts`、`lua/place_unlock.lua` 和 `lua/simulation/common.lua` 保留为本地预览依赖；历史只读转换模拟及其回归保留。不是运行时依赖相邻仓库的链接。
- 原仓库23项 Wiki 管理发布保护测试迁走，159项现有编辑器／Lua／模拟回归仍留在本仓库；独立 Wiki 仓库起始107项测试通过，包含其需要的已有 Lua 回归副本。
- 本次不迁移 `.env`、账号、会话、草稿、完整 bundle、`.local/` 备份、node_modules 或 Git 元数据；原有公开发布记录与备份保持原状。
- Wiki 代码更新后若需要同步编辑器预览副本，必须单独说明范围、核验 Lua 输出并提交，不自动同步或增加浏览器写入模块的能力。

历史文档中的 `scripts/deploy-unlocks.ts`、`scripts/item-documentation-*.ts`、`scripts/update-item-documentation.ts` 等路径，迁移后指独立 Wiki 仓库内同名路径。既往发布记录不构成新的线上授权。

本步骤仅仓库隔离与本地钓鱼 Lua 开发，没有登录 Wiki 或修改线上页面。

随后用户另行要求在VisualJSON支持钓鱼JSON：本地业务白名单扩为六张，新增固定 `模板:钓鱼掉落/json`；不增加Lua／模板／物品页／上传管理接口，不同步相邻Wiki源码或凭据。原五表保留、解锁只读预览副本保持不变，见[钓鱼编辑器](FISHING_EDITOR.md)。

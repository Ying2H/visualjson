# Wiki 开发仓库隔离

2026-11-17，将 Wiki Lua 模块、模板与文档的发布脚本拆到相邻独立 Git 仓库 `D:\Project\otherthings\wymbot-wiki`。

- 迁移内容：Wiki 发布客户端、固定范围脚本（`scripts/deploy-unlocks.ts`、`scripts/item-documentation-*.ts`、`scripts/update-item-documentation.ts` 等）、相关测试和依赖；删除原文件前逐字节校验。
- 本仓库移除 `unlock:deploy`、`wiki:docs` 命令。
- 本仓库保留 `src/server/lua-runtime.ts`、`lua/place_unlock.lua`、`lua/simulation/common.lua` 作为本地解锁预览的只读副本，不运行时依赖 `wymbot-wiki`。
- 迁出 23 项 Wiki 管理发布测试，本仓库保留 159 项原有回归；独立仓库起始 107 项测试通过。
- `.env`、会话、草稿、完整 bundle、`.local/` 备份和 `node_modules` 未随迁移复制。
- 若后续 `wymbot-wiki` 的解锁 Lua 有变动，需手动核验并同步到本仓库的 `lua/` 副本。

随后本仓库新增 `模板:钓鱼掉落/json` 的可视化编辑，将业务表扩至六张，见 [钓鱼 JSON 编辑器](FISHING_EDITOR.md)。

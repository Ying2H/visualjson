# 开源复用记录

2026-11-11 联网检索并阅读官方仓库、README 与 MediaWiki 文档。只引入依赖，不复制第三方项目代码。

| 项目 | 用途与决定 | 许可证 |
| --- | --- | --- |
| [CodeMirror / React wrapper](https://github.com/uiwjs/react-codemirror) | 复用源码编辑、高亮、搜索、撤销与只读差异视图；按需加载 | MIT |
| [JSONEditor](https://github.com/josdejong/svelte-jsoneditor) | 初版用于通用条件树，现由领域专用模块化编辑器替代，不再加载其前端包 | ISC（以安装包许可证为准） |
| [jsonc-parser](https://github.com/microsoft/node-jsonc-parser) | 复用语法树和局部文本修改；严格禁止注释、尾随逗号、重复键和无穷数 | MIT |
| [Ajv](https://github.com/ajv-validator/ajv) | 复用 JSON Schema 校验，不手写通用校验器 | MIT |
| [Radix Dialog](https://www.radix-ui.com/primitives/docs/components/dialog) | 复用弹窗焦点管理、键盘操作和可访问性 | MIT |
| [Radix Dropdown Menu](https://www.radix-ui.com/primitives/docs/components/dropdown-menu) | 条件节点菜单，复用 Portal、焦点、键盘导航与禁用项处理，避免被滚动区域裁切 | MIT |
| [idb](https://github.com/jakearchibald/idb) | 复用 IndexedDB Promise 和事务管理 | ISC |
| [tough-cookie](https://github.com/salesforce/tough-cookie) | 后端 Cookie jar，不自行解析 Cookie | BSD-3-Clause |
| [keyring-node](https://github.com/Brooooooklyn/keyring-node) | Windows 系统凭据库，仅存随机加密密钥 | MIT |
| [JSON Forms](https://github.com/eclipsesource/jsonforms)、[RJSF](https://github.com/rjsf-team/react-jsonschema-form) | 评估后不用于主表单：异构配方和未知字段保真需要领域适配，自动生成界面不利于本项目的简洁交互 | MIT / Apache-2.0 |
| [jsondiffpatch](https://github.com/benjamine/jsondiffpatch)、[node-diff3](https://github.com/bhousel/node-diff3) | 评估后不用于自动结构合并：无稳定 ID 的重复数组不能依赖位置匹配。只写小范围的领域合并策略，用成熟深比较库，不另造文本 diff | MIT |
| [MwJson](https://github.com/OpenSemanticLab/mediawiki-extensions-MwJson) | 参考 MediaWiki 数据编辑架构，不引入：依赖站点扩展部署，且不是本地工具的即插即用替代品 | AGPL-3.0-or-later |

本次检索中未找到可直接适配这五种业务结构、同时提供本地草稿与严格修订保护的完整替代项目。领域表单、草稿协议和保守三方合并仍需自行适配。

## 发布参数纠正

[API:Edit](https://www.mediawiki.org/wiki/API:Edit) 明确说明：设置 `basetimestamp` 会忽略同账号冲突。因此保存基准时间用于记录，但发布使用 `baserevid` + `starttimestamp`，不同时发送 `basetimestamp`，避免覆盖同账号另一处编辑。

## UI 原则

- 常驻界面只保留页面切换、搜索、条目列表、编辑区域、暂存状态和发布入口。
- 使用一套中性色和一个强调色；不用大面积装饰、营销卡片或重复说明。
- 高级字段、关联提示、复杂条件按需展开；删除、改名、合并和发布才弹出确认。
- 禁止静默修复 JSON 或自动补全缺省业务字段。

## 本地 Lua 模拟复用

引入 [Fengari](https://github.com/fengari-lua/fengari)（MIT），现作为运行时依赖供本地预览与脚本共享，直接执行 Lua 解析模块，不重新编写解释器或在 TypeScript 中复制解析算法。它实现 Lua 5.3 语义；模块保持 Lua 5.1 可用语法，并已在真实 Scribunto 验证18个地点。

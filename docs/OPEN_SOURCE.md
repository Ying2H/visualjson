# 开源复用记录

选型记录（初始调研 2026-11-11，按需补充），全部通过包管理引入依赖。

| 项目 | 用途 | 许可证 |
| --- | --- | --- |
| [CodeMirror / React wrapper](https://github.com/uiwjs/react-codemirror) | 源码编辑、高亮、搜索、撤销与差异视图（按需加载） | MIT |
| [vanilla-jsoneditor](https://github.com/josdejong/svelte-jsoneditor) | 初版通用条件树组件；现已由模块化编辑器替代，不再加载前端包 | ISC |
| [jsonc-parser](https://github.com/microsoft/node-jsonc-parser) | 语法树与局部编辑（严格禁用注释、尾随逗号、重复键） | MIT |
| [Ajv](https://github.com/ajv-validator/ajv) | JSON Schema 校验 | MIT |
| [Radix Dialog](https://www.radix-ui.com/primitives/docs/components/dialog) | 弹窗焦点管理与键盘交互 | MIT |
| [Radix Dropdown Menu](https://www.radix-ui.com/primitives/docs/components/dropdown-menu) | 条件节点菜单（Portal 与键盘导航） | MIT |
| [idb](https://github.com/jakearchibald/idb) | IndexedDB Promise 与事务封装 | ISC |
| [tough-cookie](https://github.com/salesforce/tough-cookie) | 后端 Cookie jar | BSD-3-Clause |
| [keyring-node](https://github.com/Brooooooklyn/keyring-node) | Windows 凭据管理器存取随机加密密钥 | MIT |
| [Fengari](https://github.com/fengari-lua/fengari) | 在 Node.js 中直接执行实际 Lua 解锁模块 | MIT |

评估后未采纳：

- **JSON Forms / RJSF**（MIT / Apache-2.0）：异构配方数组与字段保真需要大量定制，不如专用表单简洁。
- **jsondiffpatch / node-diff3**（MIT）：无稳定 ID 的数组不能依赖下标匹配，改为小型领域合并策略 + `fast-deep-equal`。
- **MwJson**（AGPL-3.0-or-later）：依赖服务端扩展，不适合作为本地工具替代。

## MediaWiki 编辑参数

[API:Edit](https://www.mediawiki.org/wiki/API:Edit) 中 `basetimestamp` 会忽略同账号冲突，因此发布使用 `baserevid` + `starttimestamp`，不传 `basetimestamp`。

## UI 约定

- 常驻界面只留页面切换、搜索、条目列表、编辑区、暂存状态和发布入口。
- 单套中性色 + 单强调色；高级字段、关联提示与复杂条件按需展开。
- 删除、改名、合并、发布操作弹确认框，保留原有未知字段和缺省值。

export const PLACE_SECTION_START = '=== 第一步：地点信息 ===';
export const PLACE_SECTION_END = '=== 第二步：旅行页面 ===';

// Exact, reviewed edits to revision 1979; unrelated page text is retained.
export const DOCUMENTATION_REPLACEMENTS = [
  [
    '当前数据读取位置可在 [[:模块:物品配置]] 查看。',
    '物品数据读取位置可在 [[:模块:物品配置]] 查看；地点数据由 [[:模块:地点数据]] 固定读取 [[:模板:地点信息/json]]，解锁说明由 [[:模块:地点解锁]] 生成。地点表当前为版本2，其他四张物品表为版本1。',
  ],
  [
    '公共 <code>显示=否</code> 用于关闭整组，独立模板则使用 <code>显示=否</code> 关闭自身。',
    '公共 <code>显示=否</code> 为各部分提供关闭的默认值，但显式填写的对应 <code>显示来源</code> 等参数可单独覆盖；独立模板使用 <code>显示=否</code> 关闭自身。',
  ],
  [
    '以下“整页骨架”用于理解结构或初始化真正的新表；当前五张数据表均已存在，日常维护只编辑其中相应成员。',
    '以下“整页骨架”用于理解结构或初始化真正的新表；当前五张数据表均已存在，日常维护只编辑其中相应成员。保留已有附加字段；<code>testData</code> 不会让展示模块自动切换测试数据，也不是游戏开关。Lua 接受的部分空值或文本数量可能比本地编辑器的表单校验更宽，本文以实际线上 Lua 为准。',
  ],
  [
    '* 空字符串或缺少档位表示尚无文字；100%与300%沿用待完善提示，空白的500%不会生成假描述。',
    '* 空字符串、纯空白或缺少档位表示尚无文字；100%与300%沿用待完善提示，500%及其他档位的空白内容不生成假描述。物品未登记时仍有待完善提示，不代表已确认没有信息。',
  ],
  [
    '* 收集度描述按纯文本显示，JSON 中的 Wiki 链接、模板和 HTML 不会作为排版执行。需要复杂排版时，可在物品页关闭自动收集度部分并手写该节。',
    '* 收集度描述按纯文本显示，JSON 中的 Wiki 链接、模板和 HTML 不会作为排版执行。需要复杂排版时，可在物品页关闭自动收集度部分并手写该节。<code>收集度档位</code> 只筛选正文，物品收集度分类仍按整条记录计算；不能用筛选参数隐藏记录中其他档位的错误。',
  ],
  [
    '| 种子 || 准确种子物品名，例如 <code>示例种子</code> || <code>planting</code> || 在“示例种子”页使用 <code><nowiki>{{物品介绍|类型=种子}}</nowiki></code>。',
    '| 种子 || 准确种子物品名，例如 <code>示例种子</code> || <code>planting</code> || 在“示例种子”页使用 <code><nowiki>{{物品介绍|类型=种子}}</nowiki></code>。\n|-\n| 其他来源 || 准确来源页名 || <code>other</code> || 可用 <code><nowiki>{{物品产出|物品名=来源名|分类=否}}</nowiki></code> 显示物品列表。\n|-\n| 超市类来源池 || 准确来源页名 || <code>shop</code> || 可显示物品列表；正式 SB洪售卖说明仍维护在 [[:模板:能否SB洪/json]]。',
  ],
  [
    '种子页的“在哪掉的？”回答',
    "<code>kind</code> 只接受 <code>travel</code>、<code>planting</code>、<code>shop</code>、<code>other</code>。只有前两者在产出表显示概率、数量和备注；后两者显示物品列表。'''来源池的 <code>name</code> 必须在整个 <code>pools</code> 中唯一，即使 <code>kind</code> 不同也不能重名'''。\n\n种子页的“在哪掉的？”回答",
  ],
  [
    '只有显式填写非空 <code>地点类型</code> 参数时，才额外显示“这啥地方？”章节。开头不会自动标注隐藏地点。',
    '只有显式填写非空 <code>地点类型</code> 参数时，才额外显示“这啥地方？”章节。开头不会自动标注隐藏地点。整合模板末尾还会显示 [[:模板:所有地点|所有地点导航]]；它是手工维护的导航，不会仅因 JSON 新增地点而自动增加链接。',
  ],
  [
    '* 可独立使用 <code>地点简介</code>、<code>地点概况</code>、<code>地点前往</code>、<code>地点描述</code>、<code>地点掉落</code>。原有 <code>模板:地点介绍</code> 是另一套信息框，不是这里的整合入口。',
    '* 可独立使用 <code>地点简介</code>、<code>地点概况</code>、<code>地点前往</code>、<code>地点描述</code>、<code>地点掉落</code>；这些地点模块默认标题级别为3。原有 <code>模板:地点介绍</code> 是另一套信息框，不是这里的整合入口。\n* <code>显示=否</code> 或上述分项开关不关闭整合模板末尾的地点导航；若只需引用部分内容或不需导航，请使用独立子模板。',
  ],
  [
    '维护后，各物品的获取方式表会自动读取。仅维护数据',
    '此表当前常用值有 <code>能</code>、<code>仅申必物品</code>、<code>仅更申必物品</code>，均按原文展示，不是布尔值。只有缺省或精确空字符串 <code>""</code> 不参与展示；纯空白字符串也会被当成已有售卖记录，不要用空格代替删除。\n\n维护后，各物品的获取方式表会自动读取。仅维护数据',
  ],
  [
    '=== 地点信息表：模板:地点信息/json ===\n<pre class="mw-code mw-code-json"><nowiki>\n{\n  "schemaVersion": 1,\n  "records": {}\n}',
    '=== 地点信息表：模板:地点信息/json ===\n<pre class="mw-code mw-code-json"><nowiki>\n{\n  "schemaVersion": 2,\n  "records": {}\n}',
  ],
  [
    '| 修改了 unlock，但前往说明没变 || 页面是否有 <code>怎么去</code> 或 <code>解锁方法</code> 覆盖；<code>unlock.text</code> 是否非空。按优先级检查。',
    '| 修改了 unlock，但前往说明没变 || 检查页面 <code>怎么去</code>／<code>解锁方法</code> 覆盖，再检查当前节点及祖先组的非空 <code>text</code>。<code>addition</code> 即使在文字替代后仍会追加。\n|-\n| 地点出现旧字段、空组或版本错误 || 地点表必须为版本2；删除旧 <code>entryEquipment</code>／<code>entryDisabled</code>，用 <code>and</code>／<code>or</code> 组织条件。无需解锁应省略整个 <code>unlock</code>，不是填空对象或空文字。\n|-\n| 新地点已有数据，但导航没有出现 || [[:模板:所有地点]] 是独立的手工导航；JSON 不会自动维护导航或创建旅行页面。',
  ],
] as const;

function replaceOnce(text: string, before: string, after: string): string {
  if (text.split(before).length !== 2) throw new Error('文档源内容与已审阅修订不一致，停止替换');
  return text.replace(before, () => after);
}

export function buildItemDocumentation(source: string, placeSection: string): string {
  if (!placeSection.startsWith(PLACE_SECTION_START) || placeSection.includes(PLACE_SECTION_END)) throw new Error('地点说明片段边界不正确');
  const start = source.indexOf(PLACE_SECTION_START), end = source.indexOf(PLACE_SECTION_END);
  if (start < 0 || end <= start || source.split(PLACE_SECTION_START).length !== 2 || source.split(PLACE_SECTION_END).length !== 2) throw new Error('文档章节边界已变化');
  let text = source.slice(0, start) + placeSection.trimEnd() + '\n\n' + source.slice(end);
  for (const [before, after] of DOCUMENTATION_REPLACEMENTS) text = replaceOnce(text, before, after);
  return text;
}

export function jsonExamples(text: string): unknown[] {
  return [...text.matchAll(/<pre class="mw-code mw-code-json"><nowiki>\s*([\s\S]*?)\s*<\/nowiki><\/pre>/g)].map((match) => JSON.parse(match[1]));
}

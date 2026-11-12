-- Minimal offline adapter; actual Wiki deployment uses 模块:物品通用.
-- Host callbacks supply plain text or escaped wikitext, never execute user text.
local p = {}

function p.trim(value)
    return __visualjson_trim(tostring(value or ''))
end

function p.literal(value)
    return __visualjson_literal(tostring(value or ''))
end

function p.link(name, label)
    return __visualjson_link(name, label or name)
end

return p

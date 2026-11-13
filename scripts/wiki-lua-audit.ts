import { lua, lauxlib, lualib, to_luastring, to_jsstring, type LuaState } from 'fengari';

// Test-only Scribunto adapter. Executes reviewed live module sources; no formatter duplication.
// JSON null becomes nil, as in mw.loadJsonData. This is intentionally different from
// the editing runtime, which preserves an invalid draft's explicit null for diagnostics.
function literal(value: unknown): string {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'string') return '"' + value.replace(/[\\"\u0000-\u001f\u007f]/g, (char) => char === '\\' ? '\\\\' : char === '"' ? '\\"' : '\\' + char.charCodeAt(0).toString().padStart(3, '0')) + '"';
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Error('Non-finite test input'); return String(value); }
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return '{' + value.map(literal).join(',') + '}';
  if (typeof value === 'object') return '{' + Object.entries(value).map(([key, entry]) => `[${literal(key)}]=${literal(entry)}`).join(',') + '}';
  throw new Error('Unsupported test input');
}
function readValue(state: LuaState, position: number, depth = 0): any {
  if (depth > 30 || !lua.lua_checkstack(state, 4)) throw new Error('Lua audit output too deep');
  const index = lua.lua_absindex(state, position), type = lua.lua_type(state, index);
  if (type === lua.LUA_TNIL) return undefined;
  if (type === lua.LUA_TBOOLEAN) return lua.lua_toboolean(state, index);
  if (type === lua.LUA_TNUMBER) return lua.lua_tonumber(state, index);
  if (type === lua.LUA_TSTRING) return to_jsstring(lua.lua_tolstring(state, index)!);
  if (type !== lua.LUA_TTABLE) throw new Error('Unsupported audit output');
  const entries: [string | number, unknown][] = [];
  lua.lua_pushnil(state);
  while (lua.lua_next(state, index)) {
    const key = lua.lua_type(state, -2) === lua.LUA_TNUMBER ? lua.lua_tonumber(state, -2) : to_jsstring(lua.lua_tolstring(state, -2)!);
    entries.push([key, readValue(state, -1, depth + 1)]); lua.lua_pop(state, 1);
  }
  if (entries.length && entries.every(([key]) => typeof key === 'number' && key >= 1 && key <= entries.length && Number.isInteger(key))) return entries.sort(([a], [b]) => Number(a) - Number(b)).map(([, entry]) => entry);
  return Object.fromEntries(entries);
}

export function auditLua(sources: Record<string, string>, data: Record<string, unknown>, module: string, method: string, args: unknown[] = []) {
  if (!Object.hasOwn(sources, module) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(method)) throw new Error('Unreviewed audit entry point');
  const state = lauxlib.luaL_newstate();
  try {
    lualib.luaL_openlibs(state);
    for (const name of ['io', 'os', 'debug', 'package', 'load', 'loadfile', 'dofile', 'collectgarbage']) { lua.lua_pushnil(state); lua.lua_setglobal(state, to_luastring(name)); }
    let instructions = 0;
    lua.lua_sethook(state, (L) => { if ((instructions += 10_000) > 4_000_000) lauxlib.luaL_error(L, to_luastring('Lua audit instruction limit')); }, lua.LUA_MASKCOUNT, 10_000);
    const callbacks = {
      __audit_trim: (text: string) => text.trim(),
      __audit_nowiki: (text: string) => text.replace(/[&<>\[\]{}|'=#*;:]/g, (char) => `&#${char.charCodeAt(0)};`),
    };
    for (const [name, callback] of Object.entries(callbacks)) {
      lua.lua_pushjsfunction(state, (L) => { lua.lua_pushstring(L, to_luastring(callback(to_jsstring(lauxlib.luaL_checkstring(L, 1))))); return 1; });
      lua.lua_setglobal(state, to_luastring(name));
    }
    const program = [
      'local loaders, cache = {}, {}',
      'require = function(name) if cache[name] then return cache[name] end; if not loaders[name] then error("Unreviewed module") end; cache[name] = loaders[name](); return cache[name] end',
      `local data = ${literal(data)}`,
      'mw = { text = { trim = __audit_trim, nowiki = __audit_nowiki }, loadJsonData = function(page) if not data[page] then error("Missing test data") end; return data[page] end, title = { new = function(name) return { prefixedText = name, interwiki = "" } end } }',
      ...Object.entries(sources).map(([name, source]) => `loaders[${literal(name)}] = function()\n${source}\nend`),
      `return require(${literal(module)}).${method}(${args.map(literal).join(',')})`,
    ].join('\n');
    const bytes = to_luastring(program);
    if (lauxlib.luaL_loadbuffer(state, bytes, bytes.length, to_luastring('@documentation-audit')) !== lua.LUA_OK || lua.lua_pcall(state, 0, 1, 0) !== lua.LUA_OK) throw new Error(lua.lua_tolstring(state, -1) ? to_jsstring(lua.lua_tolstring(state, -1)!) : 'Lua audit failed');
    return readValue(state, -1);
  } finally { lua.lua_close(state); }
}

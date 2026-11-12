import { readFileSync } from 'node:fs';
import path from 'node:path';
import { lua, lauxlib, lualib, to_luastring, to_jsstring, type LuaState } from 'fengari';

export interface LuaResult {
  status: 'known' | 'none' | 'error';
  text?: string;
  condition?: unknown;
  code?: string;
  path?: string;
  message?: string;
}
export interface LuaOptions { format?: 'plain' | 'wiki'; pageTitles?: Record<string, string> }
type Operation = 'validate' | 'render' | 'describe';
// Like the production static server, the local application runs from the project root.
const parserSource = readFileSync(path.resolve('lua/place_unlock.lua'), 'utf8');
const commonSource = readFileSync(path.resolve('lua/simulation/common.lua'), 'utf8');
const nullValue = {};

function escapeWiki(text: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '[': '&#91;', ']': '&#93;', '{': '&#123;', '}': '&#125;', '|': '&#124;', "'": '&#39;', '=': '&#61;', '#': '&#35;', '*': '&#42;', ';': '&#59;', ':': '&#58;' };
  return text.replace(/[&<>\[\]{}|'=#*;:]/g, (character) => entities[character]);
}

function installCommon(state: LuaState, options: LuaOptions) {
  const literal = (value: string) => {
    const normalized = value.replace(/\r\n?/g, '\n');
    return options.format === 'wiki' ? escapeWiki(normalized).replace(/\n/g, '<br>') : normalized;
  };
  const callbacks: Record<string, (state: LuaState) => string> = {
    __visualjson_trim: (L) => to_jsstring(lauxlib.luaL_checkstring(L, 1)).trim(),
    __visualjson_literal: (L) => literal(to_jsstring(lauxlib.luaL_checkstring(L, 1))),
    __visualjson_link: (L) => {
      const name = to_jsstring(lauxlib.luaL_checkstring(L, 1));
      const label = to_jsstring(lauxlib.luaL_checkstring(L, 2));
      if (options.format !== 'wiki') return literal(label);
      const target = options.pageTitles && Object.hasOwn(options.pageTitles, name) ? options.pageTitles[name] : name;
      const prefix = target.match(/^([A-Za-z][A-Za-z0-9_-]*):/)?.[1];
      const namespaces = new Set(['file', 'template', 'module', 'category', 'user', 'help', 'talk', 'special']);
      if (!target.trim() || /[\[\]{}<>|#\r\n\u0000-\u001f]/.test(target) || (prefix && !namespaces.has(prefix.toLowerCase()))) return literal(label);
      return `[[:${target}|${literal(label)}]]`;
    },
  };
  for (const [name, callback] of Object.entries(callbacks)) {
    lua.lua_pushjsfunction(state, (L) => { lua.lua_pushstring(L, to_luastring(callback(L))); return 1; });
    lua.lua_setglobal(state, to_luastring(name));
  }
  load(state, commonSource, 'lua/simulation/common.lua');
  lua.lua_setglobal(state, to_luastring('__visualjson_common'));
  // Only the audited simulation adapter is require-able. No filesystem loaders.
  lua.lua_pushjsfunction(state, (L) => {
    if (to_jsstring(lauxlib.luaL_checkstring(L, 1)) !== '模块:物品通用') return lauxlib.luaL_error(L, to_luastring('Unsupported simulation module'));
    lua.lua_getglobal(L, to_luastring('__visualjson_common'));
    return 1;
  });
  lua.lua_setglobal(state, to_luastring('require'));
}

function errorMessage(state: LuaState) {
  const bytes = lua.lua_tolstring(state, -1);
  return bytes ? to_jsstring(bytes) : 'Lua execution failed';
}
function load(state: LuaState, source: string, name: string) {
  const bytes = to_luastring(source);
  if (lauxlib.luaL_loadbuffer(state, bytes, bytes.length, to_luastring(`@${name}`)) !== lua.LUA_OK || lua.lua_pcall(state, 0, 1, 0) !== lua.LUA_OK) throw new Error(errorMessage(state));
}

function pushValue(state: LuaState, value: unknown) {
  const visiting = new Set<object>();
  let nodes = 0;
  function push(current: unknown, depth: number) {
    if (++nodes > 100_000 || depth > 100) throw new Error('Lua simulation input is too large or deeply nested');
    if (!lua.lua_checkstack(state, 6)) throw new Error('Cannot grow the Lua input stack');
    if (current === undefined) lua.lua_pushnil(state);
    else if (current === null) lua.lua_pushlightuserdata(state, nullValue);
    else if (typeof current === 'string') lua.lua_pushstring(state, to_luastring(current));
    else if (typeof current === 'number') lua.lua_pushnumber(state, current);
    else if (typeof current === 'boolean') lua.lua_pushboolean(state, current);
    else if (typeof current === 'object') {
      if (visiting.has(current)) throw new Error('Lua simulation input cannot contain cycles');
      visiting.add(current);
      if (Array.isArray(current)) {
        lua.lua_createtable(state, current.length, 0);
        current.forEach((child, index) => { push(child, depth + 1); lua.lua_rawseti(state, -2, index + 1); });
      } else {
        const entries = Object.entries(current);
        lua.lua_createtable(state, 0, entries.length);
        for (const [key, child] of entries) {
          lua.lua_pushstring(state, to_luastring(key)); push(child, depth + 1); lua.lua_settable(state, -3);
        }
      }
      visiting.delete(current);
    } else throw new Error('Lua simulation input must contain only JSON values');
  }
  push(value, 0);
}

function readValue(state: LuaState, position: number, depth = 0): unknown {
  if (depth > 100) throw new Error('Lua output exceeds nesting limit');
  if (!lua.lua_checkstack(state, 4)) throw new Error('Cannot grow the Lua output stack');
  const index = lua.lua_absindex(state, position);
  const type = lua.lua_type(state, index);
  if (type === lua.LUA_TNIL) return undefined;
  if (type === lua.LUA_TBOOLEAN) return lua.lua_toboolean(state, index);
  if (type === lua.LUA_TNUMBER) return lua.lua_tonumber(state, index);
  if (type === lua.LUA_TSTRING) return to_jsstring(lua.lua_tolstring(state, index)!);
  if (type !== lua.LUA_TTABLE) throw new Error('Unexpected Lua result type');
  const entries: [string | number, unknown][] = [];
  lua.lua_pushnil(state);
  while (lua.lua_next(state, index)) {
    // Do not stringify numeric keys on the Lua stack: it would invalidate lua_next.
    const key = lua.lua_type(state, -2) === lua.LUA_TNUMBER ? lua.lua_tonumber(state, -2) : to_jsstring(lua.lua_tolstring(state, -2)!);
    entries.push([key, readValue(state, -1, depth + 1)]); lua.lua_pop(state, 1);
  }
  if (entries.length && entries.every(([key]) => typeof key === 'number' && Number.isInteger(key) && key >= 1 && key <= entries.length)) {
    return entries.sort(([a], [b]) => Number(a) - Number(b)).map(([, value]) => value);
  }
  return Object.fromEntries(entries);
}

export function runLua(operation: Operation, value: unknown, version?: number, options: LuaOptions = {}): LuaResult {
  const state = lauxlib.luaL_newstate();
  try {
    lualib.luaL_openlibs(state);
    for (const name of ['io', 'os', 'debug', 'package', 'dofile', 'loadfile', 'load', 'collectgarbage']) {
      lua.lua_pushnil(state); lua.lua_setglobal(state, to_luastring(name));
    }
    let instructions = 0;
    lua.lua_sethook(state, (L) => {
      instructions += 10_000;
      if (instructions > 2_000_000) lauxlib.luaL_error(L, to_luastring('Lua instruction budget exceeded'));
    }, lua.LUA_MASKCOUNT, 10_000);
    installCommon(state, options);
    load(state, parserSource, 'lua/place_unlock.lua');
    lua.lua_getfield(state, -1, to_luastring(operation));
    pushValue(state, value);
    const args = operation === 'describe' ? 2 : 1;
    if (args === 2) lua.lua_pushnumber(state, version ?? 2);
    if (lua.lua_pcall(state, args, 1, 0) !== lua.LUA_OK) throw new Error(errorMessage(state));
    const raw = readValue(state, -1) as Partial<LuaResult>;
    if (!['known', 'none', 'error'].includes(raw.status ?? '')) throw new Error('Lua did not return a structured result');
    return { ...raw, status: raw.status! };
  } finally { lua.lua_close(state); }
}

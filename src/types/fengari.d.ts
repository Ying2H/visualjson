// Narrow declarations for the C-style API used by the offline Lua simulation.
declare module 'fengari' {
  export type LuaState = object;
  export function to_luastring(value: string): Uint8Array;
  export function to_jsstring(value: Uint8Array): string;
  export const lua: {
    LUA_OK: number;
    LUA_TNIL: number;
    LUA_TBOOLEAN: number;
    LUA_TNUMBER: number;
    LUA_TSTRING: number;
    LUA_TTABLE: number;
    LUA_MASKCOUNT: number;
    lua_gettop(state: LuaState): number;
    lua_checkstack(state: LuaState, size: number): boolean;
    lua_settop(state: LuaState, index: number): void;
    lua_absindex(state: LuaState, index: number): number;
    lua_type(state: LuaState, index: number): number;
    lua_toboolean(state: LuaState, index: number): boolean;
    lua_tonumber(state: LuaState, index: number): number;
    lua_tolstring(state: LuaState, index: number): Uint8Array | null;
    lua_topointer(state: LuaState, index: number): unknown;
    lua_pushnil(state: LuaState): void;
    lua_pushboolean(state: LuaState, value: boolean): void;
    lua_pushnumber(state: LuaState, value: number): void;
    lua_pushstring(state: LuaState, value: Uint8Array): void;
    lua_pushlightuserdata(state: LuaState, value: object): void;
    lua_pushjsfunction(state: LuaState, callback: (state: LuaState) => number): void;
    lua_createtable(state: LuaState, arraySize: number, recordSize: number): void;
    lua_settable(state: LuaState, index: number): void;
    lua_rawseti(state: LuaState, index: number, value: number): void;
    lua_getglobal(state: LuaState, name: Uint8Array): number;
    lua_setglobal(state: LuaState, name: Uint8Array): void;
    lua_getfield(state: LuaState, index: number, name: Uint8Array): number;
    lua_setfield(state: LuaState, index: number, name: Uint8Array): void;
    lua_next(state: LuaState, index: number): boolean;
    lua_pop(state: LuaState, count: number): void;
    lua_pcall(state: LuaState, argumentsCount: number, resultsCount: number, errorFunction: number): number;
    lua_sethook(state: LuaState, callback: (state: LuaState) => void, mask: number, count: number): void;
    lua_close(state: LuaState): void;
  };
  export const lauxlib: {
    luaL_newstate(): LuaState;
    luaL_loadbuffer(state: LuaState, source: Uint8Array, size: number, name: Uint8Array): number;
    luaL_checkstring(state: LuaState, index: number): Uint8Array;
    luaL_error(state: LuaState, message: Uint8Array): never;
  };
  export const lualib: { luaL_openlibs(state: LuaState): void };
}

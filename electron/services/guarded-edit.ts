import { randomUUID } from 'node:crypto'
import type Redis from 'ioredis'
import { t } from '@shared/i18n'
import type { OperationResult } from '@shared/types'

/**
 * 同一键上的校验和写入只发一次 EVAL。禁用脚本时直接报告错误，不回退到盲写。
 * 先添加再移除，避免最后一个成员被删除时丢失键 TTL。
 * Redis 脚本运行出错不会回滚，因此在首次写入前检查后续命令权限。
 */
const EDIT = `
local k, kind, source, target, value, check, expected = KEYS[1], unpack(ARGV)
local actual = redis.call('TYPE', k).ok
if actual == 'none' then return 'missing' end
if actual ~= kind then return 'type' end
local rename = source ~= target
local function permitted(...)
  return not redis.acl_check_cmd or redis.acl_check_cmd(...)
end
if kind == 'string' then
  if check ~= 'edit' or redis.call('GET', k) ~= expected then return 'changed' end
  redis.call('SET', k, value, 'KEEPTTL')
elseif kind == 'list' then
  local old = redis.call('LINDEX', k, source)
  if not old then return 'changed' end
  if check == 'edit' and old ~= expected then return 'changed' end
  redis.call('LSET', k, source, value)
elseif kind == 'hash' then
  local old = redis.call('HGET', k, source)
  if check == 'add' then
    if old then return 'duplicate' end
    redis.call('HSET', k, source, value)
    return 'ok'
  end
  if not old or (check == 'edit' and old ~= expected) then return 'changed' end
  if rename and redis.call('HEXISTS', k, target) == 1 then return 'duplicate' end
  if rename and not permitted('HDEL', k, source) then return 'denied' end
  local ttl = redis.pcall('HPTTL', k, 'FIELDS', 1, source)
  if ttl.err and not string.find(string.lower(ttl.err), 'unknown') then return 'denied' end
  local remaining = ttl[1] or -1
  if remaining == -2 or remaining == 0 then return 'changed' end
  if remaining > 0 and not permitted('HPEXPIRE', k, remaining, 'FIELDS', 1, target) then return 'denied' end
  redis.call('HSET', k, target, value)
  if remaining > 0 then redis.call('HPEXPIRE', k, remaining, 'FIELDS', 1, target) end
  if rename then redis.call('HDEL', k, source) end
elseif kind == 'set' then
  if redis.call('SISMEMBER', k, source) == 0 then return 'changed' end
  if rename then
    if redis.call('SISMEMBER', k, target) == 1 then return 'duplicate' end
    if not permitted('SREM', k, source) then return 'denied' end
    redis.call('SADD', k, target)
    redis.call('SREM', k, source)
  end
elseif kind == 'zset' then
  local old = redis.call('ZSCORE', k, source)
  if not old or (check == 'edit' and old ~= expected) then return 'changed' end
  if rename and redis.call('ZSCORE', k, target) then return 'duplicate' end
  if rename and not permitted('ZREM', k, source) then return 'denied' end
  redis.call('ZADD', k, value, target)
  if rename then redis.call('ZREM', k, source) end
else
  return 'type'
end
return 'ok'
`

export async function guardedEdit(
  client: Redis, key: string, kind: 'string' | 'hash' | 'list' | 'set' | 'zset',
  source: string, target: string, value: string, expected?: string | null,
): Promise<OperationResult> {
  const mode = expected === null ? 'add' : expected === undefined ? 'exists' : 'edit'
  const code = await client.eval(EDIT, 1, key, kind, source, target, value, mode, expected ?? '')
  if (code === 'ok') {
    if (kind === 'set') return { ok: true, message: source === target
      ? t('connectionManager.contentUnchanged') : t('connectionManager.memberRenamed', { member: source, target }) }
    if (kind === 'zset') return { ok: true, message: source === target
      ? t('connectionManager.updatedScoreMember', { member: source, score: value })
      : t('connectionManager.memberRenamedWithScore', { member: source, target, score: value }) }
    if (kind === 'hash') return { ok: true, message: source === target
      ? t('connectionManager.updatedField', { field: source }) : t('connectionManager.renamedName', { name: target }) }
    if (kind === 'list') return { ok: true, message: t('connectionManager.updatedItemIndex', { index: Number(source) + 1 }) }
    return { ok: true, message: t('common.saved') }
  }
  if (code === 'missing') return { ok: false, message: t('connectionManager.keyNoLongerExists', { key }) }
  if (code === 'duplicate') return { ok: false, message: t('safeEdit.duplicate') }
  if (code === 'type') return { ok: false, message: t('safeEdit.typeChanged') }
  if (code === 'denied') return { ok: false, message: t('safeEdit.denied') }
  return { ok: false, conflict: true, message: t('safeEdit.changed') }
}

/** 按用户看到的下标和原值校验。哨兵只在脚本执行期间存在，可区分重复元素。 */
const LIST_MUTATION = `
local k = KEYS[1]
local index, expected, mode, token, value = unpack(ARGV)
local old = redis.call('LINDEX', k, index)
if not old or old ~= expected then return -1 end
local remove = mode == 'delete'
local last = remove and tonumber(index) == 0 and not redis.call('LINDEX', k, 1)
if redis.acl_check_cmd then
  if remove and not redis.acl_check_cmd('LREM', k, 1, token) then return -2 end
  if not remove and not redis.acl_check_cmd('LINSERT', k, mode, token, value) then return -2 end
end
redis.call('LSET', k, index, token)
local reply
if remove then
  reply = redis.pcall('LREM', k, 1, token)
else
  reply = redis.pcall('LINSERT', k, mode, token, value)
end
if type(reply) == 'table' and reply.err then
  redis.call('LSET', k, index, old)
  return reply
end
if not remove then
  local shifted = mode == 'before' and reply > 0
  redis.call('LSET', k, shifted and tonumber(index) + 1 or index, old)
end
if last and reply == 1 then return 2 end
return reply
`

export async function guardedListMutation(
  client: Redis, key: string, index: number, expected: string, mode: 'before' | 'after' | 'delete', value = '',
): Promise<OperationResult> {
  if (!Number.isSafeInteger(index) || index < 0 || typeof expected !== 'string') {
    return { ok: false, message: t('connectionManager.listPositionMissing') }
  }
  const result = Number(await client.eval(LIST_MUTATION, 1, key, index, expected, mode, randomUUID(), value))
  if (result === -2) return { ok: false, message: t('safeEdit.denied') }
  if (result <= 0) return { ok: false, conflict: true, message: t('safeEdit.changed') }
  if (mode === 'delete' && result === 2) {
    return { ok: true, keyRemoved: true, message: t('connectionManager.listItemDeletedKeyRemoved', { index: index + 1 }) }
  }
  const message = mode === 'delete' ? 'connectionManager.listItemDeleted'
    : mode === 'before' ? 'connectionManager.insertedBeforeItemIndex' : 'connectionManager.insertedAfterItemIndex'
  return { ok: true, keyRemoved: false, message: t(message, { index: index + 1 }) }
}

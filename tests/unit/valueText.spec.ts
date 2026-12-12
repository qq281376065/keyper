import { describe, expect, it } from 'vitest'
import { buildRedisCommand, valueAsText } from '@/utils/valueText'

/**
 * 复制键值 / 复制命令的文本口径。
 *
 * 键栏与收藏页共用这两个纯函数：两个入口复制出来的内容必须完全一致，
 * 否则同一条命令在两处给出不同结果。键名含空格 / 引号时必须加引号，
 * 否则粘贴到 redis-cli 会被拆成两条命令。
 */

describe('valueAsText', () => {
  it('string 原样返回', () => {
    expect(valueAsText('hello 世界', 'string')).toBe('hello 世界')
  })

  it('数组按行拼接，保留 zset / stream 自带的 :: 分隔符', () => {
    expect(valueAsText(['a::1', 'b::2'], 'zset')).toBe('a::1\nb::2')
  })

  it('hash 序列化为 field=value 每行一条', () => {
    expect(valueAsText({ name: 'k', city: 'sh' }, 'hash')).toBe('name=k\ncity=sh')
  })

  it('其它对象按 JSON 美化输出', () => {
    expect(valueAsText({ a: 1 }, 'stream')).toBe('{\n  "a": 1\n}')
  })

  it('null / undefined 没有可复制内容', () => {
    expect(valueAsText(null, 'string')).toBe('')
    expect(valueAsText(undefined, 'string')).toBe('')
  })
})

describe('buildRedisCommand', () => {
  it('按类型生成对应的读取命令，并附带 TTL', () => {
    expect(buildRedisCommand('k', 'string')).toBe('GET k\nTTL k')
    expect(buildRedisCommand('k', 'hash')).toBe('HGETALL k\nTTL k')
    expect(buildRedisCommand('k', 'list')).toBe('LRANGE k 0 -1\nTTL k')
    expect(buildRedisCommand('k', 'set')).toBe('SMEMBERS k\nTTL k')
    expect(buildRedisCommand('k', 'zset')).toBe('ZRANGE k 0 -1 WITHSCORES\nTTL k')
    expect(buildRedisCommand('k', 'stream')).toBe('XRANGE k - +\nTTL k')
  })

  it('类型未知时退化为 TYPE + TTL，只查元信息', () => {
    expect(buildRedisCommand('k', null)).toBe('TYPE k\nTTL k')
  })

  it('键名含空格或引号时加引号，避免被拆成两条命令', () => {
    expect(buildRedisCommand('my key', 'string')).toBe('GET "my key"\nTTL "my key"')
    expect(buildRedisCommand("it's", 'string')).toBe('GET "it\'s"\nTTL "it\'s"')
  })

  it('只生成读取类命令：任何类型都不含 DEL / RENAME 等写命令', () => {
    for (const type of ['string', 'hash', 'list', 'set', 'zset', 'stream', null]) {
      const command = buildRedisCommand('k', type)
      expect(command).not.toMatch(/\b(DEL|RENAME|UNLINK|FLUSH)\b/)
    }
  })
})

import { describe, expect, it } from 'vitest'
import { isReadonlyCliCommand } from '@/utils/cliReadonly'

describe('isReadonlyCliCommand', () => {
  it('目录标记的只读 / 写入命令', () => {
    expect(isReadonlyCliCommand('GET foo')).toBe(true)
    expect(isReadonlyCliCommand('SET foo bar')).toBe(false)
    expect(isReadonlyCliCommand('HGETALL user:1')).toBe(true)
    expect(isReadonlyCliCommand('XADD stream * f v')).toBe(false)
  })

  it('容器命令只放行显式只读子命令，CLIENT KILL 等写子命令不能借容器头通过', () => {
    expect(isReadonlyCliCommand('CLIENT LIST')).toBe(true)
    expect(isReadonlyCliCommand('CLIENT KILL ID 123')).toBe(false)
    expect(isReadonlyCliCommand('CLIENT')).toBe(false)
    expect(isReadonlyCliCommand('CONFIG GET maxmemory')).toBe(true)
    expect(isReadonlyCliCommand('CONFIG SET maxmemory 1gb')).toBe(false)
    expect(isReadonlyCliCommand('CONFIG UNKNOWN')).toBe(false)
    expect(isReadonlyCliCommand('SLOWLOG GET 10')).toBe(true)
    expect(isReadonlyCliCommand('SLOWLOG RESET')).toBe(false)
    expect(isReadonlyCliCommand('PUBSUB CHANNELS')).toBe(true)
    expect(isReadonlyCliCommand('PUBSUB PUBLISH c m')).toBe(false)
    expect(isReadonlyCliCommand('OBJECT ENCODING k')).toBe(true)
    expect(isReadonlyCliCommand('MEMORY USAGE k')).toBe(true)
    expect(isReadonlyCliCommand('CLUSTER INFO')).toBe(true)
    expect(isReadonlyCliCommand('CLUSTER FAILOVER')).toBe(false)
    expect(isReadonlyCliCommand('XINFO STREAM s')).toBe(true)
    expect(isReadonlyCliCommand('XINFO UNKNOWN s')).toBe(false)
  })

  it('脚本与函数调用一律不算只读（包括 *_RO 变体）', () => {
    expect(isReadonlyCliCommand('EVAL "return 1" 0')).toBe(false)
    expect(isReadonlyCliCommand('EVALSHA abc 0')).toBe(false)
    expect(isReadonlyCliCommand('EVAL_RO "return 1" 0')).toBe(false)
    expect(isReadonlyCliCommand('EVALSHA_RO abc 0')).toBe(false)
    expect(isReadonlyCliCommand('FCALL fn 0')).toBe(false)
    expect(isReadonlyCliCommand('FCALL_RO fn 0')).toBe(false)
    expect(isReadonlyCliCommand('SCRIPT EXISTS abc')).toBe(false)
  })

  it('未知命令不算只读，空命令保持只读', () => {
    expect(isReadonlyCliCommand('FOOBAR x')).toBe(false)
    expect(isReadonlyCliCommand('GETX key')).toBe(false)
    /* 目录未标记只读的命令按严格策略拒绝（订阅类不在白名单） */
    expect(isReadonlyCliCommand('SUBSCRIBE ch')).toBe(false)
    expect(isReadonlyCliCommand('   ')).toBe(true)
  })

  it('高危写入命令不算只读', () => {
    expect(isReadonlyCliCommand('FLUSHDB')).toBe(false)
    expect(isReadonlyCliCommand('SCRIPT FLUSH')).toBe(false)
    expect(isReadonlyCliCommand('PUBLISH ch msg')).toBe(false)
    expect(isReadonlyCliCommand('GETDEL key')).toBe(false)
    expect(isReadonlyCliCommand('GETEX key')).toBe(false)
  })
})

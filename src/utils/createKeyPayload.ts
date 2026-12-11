import type { RedisValueType } from '@shared/types'

/**
 * 新建键的初始内容 → 写入载荷（纯函数，便于单测）。
 *
 * 背景：Redis 的容器类型（hash / list / set / zset / stream）**没有元素就不会
 * 产生键** —— 没有"空容器"这种东西。所以主进程对空载荷一律拒绝
 * （`connectionManager.typeNeedsLeastOneElement`），用户看到的就成了"初始内容必填"。
 *
 * 这里把"留空"翻译成"写入一个占位元素"：键能立刻建出来，用户随后在值区把占位
 * 删掉即可。占位名带双下划线，一眼能认出不是业务数据。
 */

/** 留空时写入的占位元素名（字段 / 成员 / 元素） */
export const PLACEHOLDER_MEMBER = '__placeholder__'

export interface CreateKeyPayload {
  payload: string | string[] | Record<string, string>
  /** 载荷里的占位元素是本函数补的（用户留空）——创建后要如实告知 */
  placeholder: boolean
}

/** 按行切分并丢掉空行：与弹窗原有的解析口径保持一致 */
export function parseContentLines(content: string): string[] {
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

export function buildCreateKeyPayload(type: RedisValueType, content: string): CreateKeyPayload {
  /* string 可以是空串：留空就是建一个空字符串键，不需要占位 */
  if (type === 'string') return { payload: content, placeholder: false }

  const lines = parseContentLines(content)
  const empty = lines.length === 0

  if (type === 'hash') {
    const record: Record<string, string> = {}
    for (const line of lines) {
      const index = line.indexOf('=')
      if (index <= 0) continue
      record[line.slice(0, index).trim()] = line.slice(index + 1).trim()
    }
    /*
     * 只有"整段留空"才补占位。用户写了内容但一行都不合法（没有 =）时仍然
     * 交空对象给主进程，由它按既有规则报错 —— 静默补占位会把输入错误藏起来。
     */
    return empty
      ? { payload: { [PLACEHOLDER_MEMBER]: '' }, placeholder: true }
      : { payload: record, placeholder: false }
  }

  if (empty) {
    /*
     * zset 的行格式是 `member::score`，其余容器一行一个元素即可
     * （stream 的行没有 `::` 时整行当 field、值留空）。
     */
    return {
      payload: [type === 'zset' ? `${PLACEHOLDER_MEMBER}::0` : PLACEHOLDER_MEMBER],
      placeholder: true,
    }
  }

  return { payload: lines, placeholder: false }
}

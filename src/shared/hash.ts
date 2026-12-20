/** FNV-1a 32 位哈希：主进程做推荐播种、渲染层做封面渐变色共用同一套算法 */
export function fnvHash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

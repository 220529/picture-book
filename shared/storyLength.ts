// 仅供写新故事时参考。压缩沿用较短的目标，分页和已有正文不受限制。
const lengths=[
  {range:'80–200 字',condense:160},
  {range:'200–400 字',condense:360},
  {range:'400–800 字',condense:700},
  {range:'600–1200 字',condense:1000}
] as const
export function storyLength(audience=2){
  return lengths[audience]??lengths[2]
}
export function writingHint(audience=2){
  return '经典故事默认讲儿童绘本版。这个年龄段的故事通常为 '+storyLength(audience).range+'，情节复杂时可稍长。'
}

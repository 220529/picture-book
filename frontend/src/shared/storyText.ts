export {wordCount} from '../../../shared/readingDensity.ts'

// 仅供主动压缩时参考，不限制日常搜索或分镜。
export function shorterTarget(words:number,audience:number){
  const suggested=[160,360,700,1000][audience]??700
  return Math.min(suggested,Math.max(1,Math.floor(words*.65)))
}

export function compressionRequest(target:number,age:string){
  return '请把这版故事压缩到约 '+target+' 字（不计标点和空白），适合 '+age+' 共读。'+
    '保留书名、主要人物、起因、关键转折和原来的结局。精简重复描写和次要枝节，保留有代表性的对白，讲清前因后果。'+
    '按情节自然分段，给出一篇可以直接朗读的完整故事。'
}

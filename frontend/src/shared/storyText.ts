import {storyLength} from '../../../shared/storyLength.ts'
export {wordCount} from '../../../shared/readingDensity.ts'

// 避免把正在查找的书名当作整篇书稿。短故事有分段或完整句子时也能直接带入。
export function hasStoryText(input:string){
  const text=input.trim()
  if(/^《[^《》\n]+》[。！？]?$/u.test(text))return false
  if(text.length>60||text.includes('\n'))return true
  return /[。！？.!?][”」』]?$/u.test(text)&&!/^(?:帮我|请|查找|搜一下|我想听|推荐)/u.test(text)
}

// 仅主动压缩时采用具体目标，保留原稿。
export function shorterTarget(words:number,audience:number){
  const suggested=storyLength(audience).condense
  return Math.min(suggested,Math.max(1,Math.floor(words*.65)))
}

export function compressionRequest(target:number,age:string){
  return '请把这版故事压缩到约 '+target+' 字（不计标点和空白），适合 '+age+' 共读。'+
    '保留书名、主要人物、起因、关键转折和原来的结局。精简重复描写和次要枝节，保留有代表性的对白，讲清前因后果。'+
    '按情节自然分段，给出一篇可以直接朗读的完整故事。'
}

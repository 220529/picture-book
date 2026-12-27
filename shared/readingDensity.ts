// 一个跨页也只有一次翻页。建议量按一次阅读的文字块计算，标点、空白不计入。
export const readingRanges=[[5,20],[15,30],[20,45],[30,70]] as const
export function wordCount(text:string){
  return text.match(/[\p{L}\p{N}]/gu)?.length??0
}
export function readingBudget(audience=2){
  const [low,high]=readingRanges[audience]??readingRanges[2]
  // 留出对白、转场长短不一的余地。
  return {low,high,typical:Math.round((low+high)/2)}
}
export function pageDensity(texts:string[],audience=2){
  const {high,typical}=readingBudget(audience)
  const counts=texts.map(wordCount)
  const words=counts.reduce((sum,n)=>sum+n,0)
  const max=Math.max(0,...counts)
  return {words,counts,high,max,peak:counts.indexOf(max),over:counts.filter(n=>n>high).length,
    recommended:Math.ceil(words/typical),target:Math.min(words-1,typical*texts.length)}
}

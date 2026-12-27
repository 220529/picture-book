import {wordCount,readingBudget} from './readingDensity.ts'

// 为模型标记原文位置。分段保留空白与完整对白，翻页位置由模型决定。
export function storyUnits(text:string) {
  const sentences:string[] = []
  let start=0, depth=0
  function end(i:number){
    const part=text.slice(start,i)
    if(part.trim())sentences.push(part)
    else if(sentences.length)sentences[sentences.length-1]+=part
    start=i
  }
  for (let i=0; i<text.length; i++) {
    const c=text.charAt(i)
    if ('“‘「『'.includes(c)) depth++
    if ('”’」』'.includes(c)) depth=Math.max(depth-1,0)
    if (depth) continue
    const stop=/[。！？!?…]/.test(c) || (c==='.' && /\s/.test(text.charAt(i+1)||' ')) ||
      ('”’」』'.includes(c) && /[。！？!?…]/.test(text.charAt(i-1)))
    if (stop && !/[。！？!?…]/.test(text.charAt(i+1))) {
      while (/\s/.test(text.charAt(i+1)||'X')) i++
      end(i+1)
    } else if (c==='\n') {
      while (i+1<text.length && /\s/.test(text.charAt(i+1))) i++
      end(i+1)
    } else if (i-start>=2 && /[，；,;]/.test(c)) end(i+1)
  }
  end(text.length)
  return sentences
}

export type Pagination={targetPages?:number;pageEnds?:number[]}
export function pageProblem({targetPages:total,pageEnds}:Pagination,spread:boolean,units:string[]){
  if(total===undefined)return pageEnds===undefined?'':'请先指定正文页数。'
  if(!Number.isInteger(total)||total<1||total>999)return '请填写 1–999 之间的整数页数。'
  if(spread&&total%2)return '跨页插画占左右两页。请选择偶数正文页，或切换为单页插画。'
  const count=spread?total/2:total
  if(units.length<count)return '原文可分成 '+units.length+' 个片段，最多排 '+units.length*(spread?2:1)+' 页。请减少页数，或在合适的位置换行。'
  if(pageEnds!==undefined&&(!Array.isArray(pageEnds)||pageEnds.length!==count||pageEnds.at(-1)!==units.length||
    pageEnds.some((end,i)=>!Number.isInteger(end)||end<=(pageEnds[i-1]??0))))return '原文或页数已变化，请重新预览分页。'
  return ''
}

// 本地预览不替 AI 决定翻页。对所有候选断点整体评分，先找段落与场景转折，
// 句子不够时才考虑分句。字量允许浮动，只给过密或支离破碎的组合增加代价。
export type BreakScore=(unit:string,next:string)=>number
export const storyBreak:BreakScore=(unit,next)=>{
  const paragraph=/\n\s*$/.test(unit)
  const complete=/[。？！…!?.”’」』]\s*$/.test(unit)
  let score=paragraph?0:complete?.9:8
  if(paragraph||complete){
    if(/^(?:忽然|突然|这时|转眼|后来|[一二三四五六七八九十几]天后|(?:又)?过了|从那以后|从此|第二天|天亮|天黑|没过多久|与此同时|终于)/.test(next))score-=1.2
    if(/[?？][”’」』]?\s*$/.test(unit)&&/^(?:[“‘「『]|.{1,10}(?:说|答|回答|点头|摇头))/.test(next))score+=3
    if(/^(?:说|问|回答|喊|笑)道?[:：]/.test(next))score+=3
    if(/^(?:[，。？！、]|(?:并且|还要|又说|接着说))/.test(next))score+=1.5
  }
  return score
}

export function suggestEnds(units:string[],count:number,audience=2,scoreBreak:BreakScore=storyBreak){
  const n=units.length
  if(!Number.isInteger(count)||count<1||count>n)return []
  if(count===1)return [n]
  const lengths=[0]
  const cost=[0]
  for(const [i,unit] of units.entries()){
    lengths.push(lengths[i]!+Math.max(1,wordCount(unit)))
    cost.push(scoreBreak(unit,units[i+1]?.trimStart()??''))
  }
  const {high}=readingBudget(audience)
  const typical=lengths[n]!/count
  let prev=new Float64Array(n+1).fill(Infinity)
  prev[0]=0
  const path:Uint16Array[]=[]
  for(let p=1;p<=count;p++){
    const row=new Uint16Array(n+1)
    const scores=new Float64Array(n+1).fill(Infinity)
    for(let end=p===count?n:p;end<=n-count+p;end++){
      for(let start=end-1;start>=p-1;start--){
        const ratio=(lengths[end]!-lengths[start]!)/typical
        if(prev[start]!==Infinity){
          const fit=Math.max(0,ratio-1.35,.45-ratio)*3
          // 断在对白里、挤成大段都要付出代价，短的揭晓页仍有空间。
          const excess=Math.max(0,(lengths[end]!-lengths[start]!)/high-1)
          const score=prev[start]!+cost[start]!+fit*fit+.2*(ratio-1)**2+6*excess**2
          if(score<scores[end]!){scores[end]=score;row[end]=start}
        }
        if(ratio>3&&scores[end]!==Infinity)break
      }
    }
    path.push(row)
    prev=scores
  }
  const ends=[n]
  for(let p=count-1;p>0;p--)ends.push(path[p]![ends.at(-1)!]!)
  return ends.reverse()
}

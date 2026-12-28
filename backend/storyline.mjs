import {Notice} from './errors.ts'
import {ageHints,defaultAudience} from './story.mjs'
import {readingBudget,wordCount} from '../shared/readingDensity.ts'

// 模型看到的是连续的叙事。保留从完整语句回到原文片段的映射，分镜、锁页和存稿共用原文坐标。
export function storyAnchors(units,{adapt,pageEnds},count){
  const raw=units.map((_,i)=>i+1)
  const natural=raw.filter(n=>n===units.length||/(?:[。！？!?….；;][”’」』]*|\n)\s*$/u.test(units[n-1]))
  // 单句也可能有多个转折。只有一句可定位时保留分句供选择。
  const ends=adapt&&!pageEnds&&natural.length>1&&natural.length>=(count??1)?natural:raw
  const passages=ends.map((end,i)=>{
    const passage=units.slice(ends[i-1]??0,end).join('')
    return [i+1,adapt?passage.trim().replace(/\s*\n+\s*/g,' '):passage]
  })
  return {ends,passages}
}

export function storyDirection({adapt,audience=defaultAudience,pageEnds},count){
  return [
    '先分析故事线。通读全文，理清主角的处境和愿望、遇到的阻力、为此做的选择、事情怎样改变、最后的结果。按故事实际结构取舍。先想清楚整条因果线，再选值得翻页的情节。',
    count?'必须恰好返回 '+count+' 个分镜，每个分镜对应一张插画，封面、扉页不参与分镜。先为关键转折和结局留出画面，再分配过渡和细节。':
      '页数由情节决定。长篇可能只细写了一件事，短篇也可能有几次尝试和反转。不要用全文字数除以每页字数，不按句号、段落、编号或动作次数分配页数。',
    pageEnds?'用户已锁定分页，每页 end 必须依次为 '+JSON.stringify(pageEnds)+'。不移动原文片段，在每个范围内提炼情节。':
      '把同一件事的铺垫、连续动作、问答和即时反应放在一起。例如到山坡、放飞风筝、朋友欢呼可以共用一幅，线突然断了才是下一次变化。只挑最能讲清这一段的瞬间作画。不要把不同时空的关键事件硬塞进一幅图。',
    !count&&!pageEnds?'逐对检查相邻页。遮住文字，孩子翻页多看懂了什么？如果同一幅画已能讲清两段，只是又走了几步、换了景别或重复描述，合并。若前页确实留下一个问题，后页给出可见的答案，或处境、关系发生了重要变化，保留翻页。保留有意义的节奏重复。不要为分开两页编造动作，也不为少一页牺牲悬念。':'',
    '先输出整本的 storyline，按发生顺序每幅一项。event 写清这一段发生了什么变化，例如“风筝断线，伙伴决定去找”，避免只写景别、动作或地点。end 是这段包含的最后一个原文编号，严格递增。第一段从原文开头讲起，每段紧接上一段，覆盖完整原稿。编号只用于定位，一段可跨多个编号。',
    ageHints[audience]+'。',
    adapt?'适龄讲述中，介绍一家小动物时用“孩子”称呼幼崽，保留具体的亲属关系和称谓。共读正文每幅通常以 '+readingBudget(audience).high+' 字以内为宜。长对白在问答或动作转折处安排翻页，保留关键回应。':'',
    adapt?'情节和翻页点定好以后，像老师给孩子讲故事那样，为每段写能直接朗读的共读正文 reading。用自然的口语、对白和停顿让孩子有机会猜一猜、接一句。讲清谁想做什么、为什么这样做、有什么结果。保留有趣的拟声、标志性对白和原结局。不要写提纲、教学指令或另加说教。':
      '正文逐字保留，reading 一律为 null。分镜不能删改原文。',
    adapt?'每段只讲对应的情节，不能新增剧情、错移事件或提前揭晓。适合朗读的原句可写 null 沿用。长段精简次要修饰和重复动作，避免把原文挤满一页。揭晓时可以只说一句，交代因果时可以多说半句，不要求每段都缩短或一样长。':'尽量在自然停顿处翻页。',
    '按 storyline 顺序为每段返回一个 pages 条目，num 从 1 起连续编号。选最能代表这一段的画面。最后从头连读，检查孩子能否听出下一件事为什么发生、前面的期待是否得到回应。'
  ].join('\n')
}

// 先把情节边界映射回原文，再处理共读文字。保留原文模式只接受原文。
export function alignStoryline(outline,ends,adapt){
  const turns=outline?.storyline
  if(turns===undefined&&adapt===undefined)return outline
  const invalid=()=>{throw new Notice('故事线与分镜未能逐页对应，未替换书稿。请重新分镜。')}
  if(!Array.isArray(turns)||!turns.length||!Array.isArray(outline?.pages)||outline.pages.length!==turns.length)invalid()
  const pages=turns.map((turn,i)=>{
    const page=outline.pages[i]
    if(!page||!Number.isInteger(turn?.end)||turn.end<1||turn.end>ends.length||
      turn.end<=(turns[i-1]?.end??0)||typeof turn.event!=='string'||!turn.event.trim()||turn.event.length>120||
      page.num!==i+1||(adapt&&page.reading===undefined)||(page.end!==undefined&&page.end!==turn.end))invalid()
    return {...page,end:ends[turn.end-1],event:turn.event.trim()}
  })
  if(pages.at(-1).end!==ends.at(-1))invalid()
  return {...outline,pages}
}

export function readingPassage(original,reading,adapt){
  if(!adapt||reading==null)return original
  if(typeof reading!=='string')throw new Notice('共读文字格式有误，请重新分镜。')
  const text=reading.trim()
  if(text===original.trim())return original
  if(!wordCount(text))throw new Notice('共读文字中有空白或异常片段，请重新分镜。')
  return text+(original.match(/\s+$/u)?.[0]??'')
}

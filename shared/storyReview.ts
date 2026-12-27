type Passage={num:number;text:string}
export type StoryNote={kind:'开头'|'衔接'|'结尾';num:number;reason:string;addition?:string}
type Check=string|{reason?:unknown;addition?:unknown}
type Audit={opening?:Check;ending?:Check;pages:{link?:Check}[]}

export function storyNeedsReview(book:{storyNotes?:StoryNote[]}){
  return !Array.isArray(book.storyNotes)||book.storyNotes.length>0
}

// 根据页序插入，正文即便有整段重复也能准确定位。没有选中的建议不会进入原文。
export function addPassages(pages:Passage[],edits:StoryNote[]){
  const additions=new Map<number,string>()
  for(const edit of edits){
    const at=edit.kind==='结尾'?pages.length:edit.num-1
    const addition=edit.addition?.trim()
    if(addition)additions.set(at,addition)
  }
  let story=''
  for(let i=0;i<=pages.length;i++){
    const extra=additions.get(i)
    if(extra)story+=(i&&!story.endsWith('\n')?'\n\n':'')+extra+(i<pages.length?'\n\n':'')
    story+=pages[i]?.text??''
  }
  return story
}

// 只在确有翻页风险时提醒。新角色正常走入场景、前文已经点过名、单纯使用省略号都可以通过。
function localConcern(previous:string,current:string,earlier:string,names:string[]){
  if(/[，,、：:]$/.test(previous))return '上一页停在半句话中间。请连读两页，检查是否需要调整断句或重新分镜。'
  if(!/(?:…|—{2}|\.{3}|[？?])[”’」』]?$/.test(previous))return
  const start=current.replace(/^(?:这时|突然|忽然|接着|就在这时)[，,\s]*/,'')
  const name=names.find(n=>start.startsWith(n)&&!earlier.includes(n))
  if(!name)return
  const opening=start.slice(name.length).split(/[。！？，、；：\n]/)[0]??''
  if(/出现|现身|露出|探出|来[了到啦]|从|迎面|站在|就在|原来|[走跑跳飞钻爬冲游赶飘]了?[来进出近到]/.test(opening))return
  return '“'+name+'”第一次出现在正文里。上一页留了悬念，孩子听得出这位角色是怎么来的吗？'
}

// 分镜检查以正文为依据。模型漏查、引用了图中的细节或只说“正常”，都不能当作已核对。
export function reviewStory(pages:Passage[],cast:string|Record<string,string>,audit:Audit):StoryNote[]{
  const names=typeof cast==='string'?cast.split(/[；;\n]/).flatMap(row=>{
    const name=row.match(/^\s*([^：:]{1,20})[：:]/)?.[1]?.trim()
    return name?[name]:[]
  }):Object.keys(cast)
  const notes:StoryNote[]=[]
  const source=pages.map(p=>p.text).join('')
  function check(kind:StoryNote['kind'],num:number,claim:Check|undefined,passages:Passage[],concern?:string){
    const quote=typeof claim==='string'?claim.trim():''
    const words=quote.match(/[\p{L}\p{N}]/gu)?.length??0
    if(!concern&&words&&quote.length<=80&&passages.some(p=>p.text.includes(quote)&&(words>1||p.text.trim()===quote)))return
    const issue=typeof claim==='object'?claim:null
    const reason=typeof issue?.reason==='string'?issue.reason.trim():''
    const addition=typeof issue?.addition==='string'?issue.addition.trim():''
    const question={开头:'开头交代了主角的处境和愿望吗？',衔接:'连读这两页，能听懂接下来为什么会这样吗？',结尾:'开头的愿望有了什么结果？主要困难解决了吗？'}[kind]
    notes.push({kind,num,reason:reason&&reason.length<=160?reason:concern??'分镜缺少可核实的原句。'+question,
      ...(addition&&addition.length<=100&&!source.includes(addition)&&{addition})})
  }
  check('开头',1,audit.opening,pages.slice(0,2))
  let earlier=''
  for(let i=1;i<pages.length;i++){
    const previous=pages[i-1]!.text.trim()
    earlier+=previous+'\n'
    const page=pages[i]!
    check('衔接',page.num,audit.pages[i]?.link,[page],localConcern(previous,page.text.trim(),earlier,names))
  }
  const unfinished=/(?:…|—{2}|\.{3}|未完待续|[，,：:])["”’」』。！!]*$/.test(source.trim())
  // 若引用的“结果”只是一段反应，提醒回看结局。前一页已有明确结果时允许末页只写动作。
  const reaction=typeof audit.ending==='string'&&audit.ending.length<=40&&
    /(?:笑了|笑起来|笑着|微笑|眨了眨眼|点点头|点了点头|挥了挥手|[点拍敲跺摇摆]了[一二两三四五六七八九十几0-9]+下)[呀啊啦呢！。…”\s]*$/.test(audit.ending)
  const ending=unfinished?'故事停在悬念或半句话上，请确认主要情节已有结果。':
    reaction?'结局摘录停在一个动作或表情上。主角的愿望和最后一个困难有交代吗？':undefined
  check('结尾',pages.length,audit.ending,pages.slice(-3),ending)
  return notes
}

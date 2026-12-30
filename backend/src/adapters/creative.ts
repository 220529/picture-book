export type TextInput={task:'story'|'chat'|'plan'|'rewrite';instruction:string;story:string;count:number;segments?:string[];selectedTitle?:string}
type Panel={num:number;source:string;body:string;prompt:string;scene:string;continuation:number|null}
export type Suggestion={answer:string;title?:string;pages:Panel[]}
export function simulatedReply(b:TextInput,context:string[]):Suggestion {
  const hint=b.instruction.slice(0,80)
  if(b.task==='story')return {answer:hint+'。\n小鹿在树下找到一颗发亮的种子。\n她把种子种在山坡，等来了第一朵星星花。',pages:[]}
  if(b.task==='chat'){
    if(b.selectedTitle){
      const paragraphs=b.story.split('\n')
      const answer=paragraphs.length>2?[paragraphs[0],paragraphs.at(-1)].join('\n'):b.story
      return {title:b.selectedTitle,answer,pages:[]}
    }
    if(context.length)return {answer:'接着上一段，试试让主角亲自回答“'+hint+'”，再用一个动作收尾。',pages:[]}
    return {title:hint.replace(/^《|》$/g,'').slice(0,36)||'小鹿的月亮船',
      answer:'小鹿在溪边捡到一片弯弯的叶子。它把叶子放进水里，叶子变成了一只小船。\n小鹿正要出发，听见一只萤火虫在哭：“我找不到家了。”\n“坐好，咱们一起找。”小鹿划呀划，河岸边亮起了好多盏小灯。\n“那是我的家！”萤火虫飞了起来。回去的路上，整条小溪都为小鹿亮着灯。',pages:[]}
  }
  const tokens=Array.from(b.story.replace(/\s+/gu,''))
  if(tokens.length<b.count||tokens.length>1500*b.count)throw Error('原文长度和页数不匹配')
  const pages=Array.from({length:b.count},(_,i)=>{
    const source=b.segments?.[i]??tokens.slice(Math.floor(i*tokens.length/b.count),Math.floor((i+1)*tokens.length/b.count)).join('')
    return {num:i+1,source,body:b.task==='rewrite'?'你看，'+source:source,
      scene:'镜头 '+(Math.floor(i/2)+1),continuation:i%2?i:null,prompt:hint+' · '+source}
  })
  return {answer:b.task==='plan'?'已按原文分镜':'已生成共读改写',pages}
}

function valid(s:unknown,max:number):s is string{
  return typeof s==='string'&&s.trim().length>0&&s.length<=max&&!s.includes('\0')
}
const compact=(s:string)=>s.replace(/\s+/gu,'')
export function validateReply(b:TextInput,input:unknown):Suggestion{
  const result=input as Suggestion
  const planned=b.task==='plan'||b.task==='rewrite'
  if(!valid(result?.answer,72000)||!Array.isArray(result.pages)||result.pages.length!==(planned?b.count:0))
    throw Error('回复格式或页数异常')
  const pages:Panel[]=[]
  for(const p of result.pages){
    if(!p||p.num!==pages.length+1||!valid(p.body,1500)||!valid(p.source,72000)||!valid(p.prompt,2000)||!valid(p.scene,200))
      throw Error('分镜字段异常')
    if(b.segments&&compact(b.segments[pages.length]!)!==compact(p.source))throw Error('分页位置发生变化')
    if(b.task==='plan'&&compact(p.body)!==compact(p.source))throw Error('正文未保留原文')
    const scene=p.scene.trim()
    const prior=pages.find(row=>row.scene===scene)
    const expected=pages.at(-1)?.scene===scene?pages.length:prior?.num??null
    if(p.continuation!==expected)throw Error('分镜场景引用错误')
    pages.push({num:p.num,source:p.source,body:p.body,prompt:p.prompt,scene,continuation:expected})
  }
  if(planned&&compact(pages.map(p=>p.source).join(''))!==compact(b.story))throw Error('分镜未按顺序覆盖原文')
  const title=b.task==='chat'&&valid(result.title,120)?result.title.trim():undefined
  return {answer:result.answer,pages,...(title&&{title})}
}

export function imagePayload(input:unknown) {
  const data=(input as {data?:{b64_json?:unknown}[]})?.data
  const encoded=data?.[0]?.b64_json
  if(!Array.isArray(data)||data.length!==1||typeof encoded!=='string'||encoded.length>22369624)throw Error('无效图片回执')
  const bytes=Buffer.from(encoded,'base64')
  if(bytes.toString('base64')!==encoded||bytes.length>16777216||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')
    throw Error('图片必须是内嵌 PNG')
  return bytes
}

// 优先采用中转报告的总量。只返回一侧或类型不正确时不推算总数。
export function tokenCount(doc:unknown){
  const usage=(doc as {usage?:Record<string,unknown>})?.usage
  const count=(n:unknown):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<=2147483647
  if(!usage)return
  if(count(usage.total_tokens))return usage.total_tokens
  for(const [input,output] of [[usage.prompt_tokens,usage.completion_tokens],[usage.input_tokens,usage.output_tokens]])
    if(count(input)&&count(output)&&count(input+output))return input+output
}

export function fee(doc:unknown){
  const value=(doc as {usage?:{cost_fen?:unknown}})?.usage?.cost_fen
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=10000000?value:null
}

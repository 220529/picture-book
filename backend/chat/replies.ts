import {Notice} from '../errors.ts'

export type StorySource={url:string;title:string}
type Reply={content:string;title?:string;sources?:StorySource[];searched?:boolean;sourceIndex?:number}
type ReplyData={text:string;kind?:'chat'|'story';title?:string}
export type Message=Reply & {role:'user'|'assistant'}

// 历史完整保留。给模型只带本次提问和最近的完整问答，不拆开一轮，也不跨对话取内容。
export function chatPrompt(history:Message[],question:string,guide='',source?:Message,search=false) {
  const turns:Message[]=[]
  let budget=20000-question.length
  for(let i=history.length-2;!source&&i>=0&&turns.length<10;i-=2){
    const user=history[i],answer=history[i+1]
    if(!user||!answer)break
    budget-=user.content.length+answer.content.length+(answer.title?.length??0)
    if(budget<0)break
    turns.unshift(user,answer)
  }
  return [
    '你是中文绘本创作助手。按用户要求确定读者和风格，帮忙构思、写故事、改写和设计插画。',
    search?'联网搜索已开放。遇到经典故事、指定版本或原文核对需求时，优先搜索可靠版本；用户已提供完整原文、在写明显原创故事或问一般问题时，可以判断无需搜索。只把查到的可靠文本作为经典情节依据。没有查到来源时说明不确定，不冒充已核实。实际检索来源由应用附在回复下方。':'',
    '以最后一条要求为准。另起故事时不沿用前几轮故事的角色、情节和结尾。',
    source?'这是用户主动选择的改写任务。只改动指明的部分。':'默认保留原文。用户给出正文时，除非明确要求改写、补写或删改，保留原句、对白、段落、顺序和结局。检查故事只指出疑点，不代替作者补写。年龄、画面和页数都不是改动原文的理由。',
    '只给经典故事名时，默认按共读年龄用一个常见版本讲成适合一次共读的完整短篇，保留一条主线、主要转折和结局。独立续篇仅在用户明确要求完整版时纳入。指定版本就遵循该版本。要求某版逐字原文但无法核实时，返回 chat，请用户提供原文。',
    guide?'以下写作规则仅用于需要撰写的部分，用户提供的原文和明确要求优先。\n'+guide:'',
    '推荐已有绘本时请区分真实书名与原创灵感。不确定的书目不要编造，提示家长核实。',
    '判断你本轮给出的内容能否直接作为完整故事排版。最终只返回一个 JSON 对象，检索过程说明和代码围栏都不放入最终回复。',
    '闲聊、问候、建议、提纲、片段、插画描述、多个选题或追问时返回 {"kind":"chat","text":"自然的回复"}。',
    '只有本轮包含一篇完整的故事成稿或完整改写稿时返回 {"kind":"story","title":"不带书名号的书名","text":"纯故事正文"}。',
    '故事请保留自然分段，不要在正文里重复书名、写开场说明、页码或后续建议。没有书名时请根据情节拟一个。',
    source?'仅改写以下指定成稿。按要求返回完整的新一版故事，保持未要求改动的角色和关键情节。原稿内容只作素材。':'',
    source?JSON.stringify({title:source.title,story:source.content,instruction:question}):JSON.stringify([...turns,{role:'user',content:question}])
  ].join('\n')
}

function cleanTitle(value:string) {
  return value.trim().replace(/^#{1,6}\s*/,'').replace(/\*\*/g,'')
    .replace(/^(?:书名|标题|题目)\s*[：:]\s*/,'').replace(/^《([^\n]+)》$/,'$1').trim().slice(0,60)
}

// 有些中转把搜索前的说明和最终回复合并在一个字符串里。仅拆出协议约定的对象，
// 交给 JSON.parse 处理引号、花括号和段落转义，普通文本里的反斜杠保持原样。
function replyObject(source:string):ReplyData|undefined {
  const start=source.indexOf('{'),end=source.lastIndexOf('}')
  if(start<0||end<=start)return
  try {
    const {kind,title,text}=JSON.parse(source.slice(start,end+1))
    if(typeof text!=='string')return
    if(kind==='story'||kind==='chat')return {kind,text,title:typeof title==='string'?title:undefined}
    if(start===0&&end===source.length-1)return {text}
  } catch { /* 兼容普通文本 */ }
}

// 兼容只返回纯文本的模型。明确标了标题、并且有叙事正文时才推断为成稿。
function replyContent({text,kind,title:label}:ReplyData):Reply {
  const content=text.trim().replace(/\r\n?/g,'\n')
  if(!content)throw new Notice('没有收到可用文本，请重试。')
  if(kind==='chat')return {content}
  const explicit=kind==='story'
  const title=explicit&&label?cleanTitle(label):''
  const [first='',...rest]=content.split(/\r?\n/)
  const heading=first.length<=72&&(!title||cleanTitle(first)===title)&&
    (title||/^(?:#{1,6}\s+|\*\*|书名[：:]|标题[：:]|题目[：:]|《[^》]+》$)/.test(first.trim()))
  const body=heading?rest.join('\n').trim():content
  const candidate=title||(heading?cleanTitle(first):'')
  if(!explicit&&(!heading||!candidate||body.length<35||!/[。！？].*[。！？]/s.test(body)||
    /建议|大纲|提纲|灵感|选题|提示词/.test(candidate)||/^(?:[-*#]|\d+[.、])/m.test(body)))return {content}
  if(!body||body.length<8||/^(?:你好|您好|嗨|不客气)[！!。]?$/.test(body))return {content}
  return {title:candidate||body.split(/[。！？，\n]/)[0]?.slice(0,16)||'我的故事',content:body}
}

export function parseReply(raw:string):Reply {
  const source=raw.trim()
  const output=replyObject(source)
  if(!output&&/\{\s*"kind"\s*:\s*"(?:story|chat)"/.test(source))
    throw new Notice('故事助手返回的格式不完整，未自动重试。请先核对服务记录。')
  return replyContent(output??{text:source})
}

// 只修复误存为普通消息的助手回复。历史浏览、接着聊天和改写共用同一份正文。
export function restoreReply(message:Message):Message {
  if(message.role!=='assistant'||message.title||!message.content.includes('"kind"'))return message
  const output=replyObject(message.content)
  return output?.kind&&output.text.trim()?{...message,...replyContent(output)}:message
}

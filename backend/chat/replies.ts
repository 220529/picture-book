import {Notice} from '../errors.ts'

export type Message={role:'user'|'assistant';content:string;title?:string}
type Reply={content:string;title?:string}

// 历史完整保留。给模型只带本次提问和最近的完整问答，不拆开一轮，也不跨对话取内容。
export function chatPrompt(history:Message[],question:string,guide='',source?:Message) {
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
    '你是中文绘本创作助手。按用户要求确定读者和风格，帮忙构思、写故事、改写和设计插画。没有联网搜索工具，不冒充查到原文。',
    '以最后一条要求为准。另起故事时不沿用前几轮故事的角色、情节和结尾。',
    source?'这是用户主动选择的改写任务。只改动指明的部分。':'默认保留原文。用户给出正文时，除非明确要求改写、补写或删改，保留原句、对白、段落、顺序和结局。检查故事只指出疑点，不代替作者补写。年龄、画面和页数都不是改动原文的理由。',
    '只给经典故事名时，优先忠实讲述原故事，指定版本就遵循该版本，没有指定就选一个常见版本贯穿始终。不能把凭记忆讲述的内容说成原版原文。要求某版逐字原文但无法核实时，返回 chat，请用户提供原文。',
    guide?'以下写作规则仅用于需要撰写的部分，用户提供的原文和明确要求优先。\n'+guide:'',
    '推荐已有绘本时请区分真实书名与原创灵感。不确定的书目不要编造，提示家长核实。',
    '判断你本轮给出的内容能否直接作为完整故事排版。只返回一个 JSON 对象，不要代码围栏。',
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

// 兼容只返回纯文本的模型。明确标了标题、并且有叙事正文时才推断为成稿。
export function parseReply(raw:string):Reply {
  const source=raw.trim().replace(/\r\n?/g,'\n')
  let output
  try {output=JSON.parse(source.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))} catch {}
  const content=typeof output?.text==='string'?output.text.trim():source
  if(!content)throw new Notice('没有收到可用文本，请重试。')
  if(output?.kind==='chat')return {content}
  const explicit=output?.kind==='story'&&typeof output.text==='string'
  const title=explicit&&typeof output.title==='string'?cleanTitle(output.title):''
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

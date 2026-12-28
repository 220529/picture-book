import {Notice} from '../errors.ts'
import {defaultAudience,writingGuide} from '../story.mjs'
import {storyContext} from './context.ts'
import {lookupGuide,storyBrief} from './writing.ts'
import {isStoryMode,type StoryMode} from '../../shared/storyMode.ts'

export type StorySource={url:string;title:string}
type Reply={content:string;storyMode?:StoryMode;title?:string;sources?:StorySource[];searched?:boolean;sourceIndex?:number}
type ReplyData={text:string;storyMode?:StoryMode;kind?:'chat'|'story';title?:string}
export type Message=Reply & {role:'user'|'assistant'}

export const replyFormat=[
  '最终只返回一个 JSON 对象，不附加检索过程说明或代码围栏。',
  '有一篇完整故事时返回 {"kind":"story","storyMode":"retell","title":"不带书名号的书名","text":"纯故事正文"}。复述已有作品用 retell，明确要求创作的新故事用 create，修改已有稿件用 revise。',
  '故事请保留自然分段，不要在正文里重复书名、写开场说明、页码或后续建议。没有书名时请根据情节拟一个。',
  '其他情况如闲聊、建议、提纲、片段、插画描述、多个选题或需要追问时返回 {"kind":"chat","text":"自然的回复"}。'
].join('\n')

// 仅筛选当前请求要发给模型的材料，历史记录仍保留所有问答。
export function chatPrompt(history:Message[],question:string,audience=defaultAudience,source?:Message,search=false) {
  const {turns,fresh,notes}=source?{turns:[],fresh:false,notes:[]}:storyContext(history,question)
  return [
    '你是中文绘本故事助手，帮家长找故事、讲故事，也可以创作、改稿和设计插画。',
    source?'':lookupGuide(search),
    '以最后一条要求为准。另起故事时不沿用前几轮故事的角色、情节和结尾。',
    source?'这是用户主动选择的改写任务。只改动指明的部分。':'默认保留原文。用户给出正文时，除非明确要求改写、补写或删改，保留原句、对白、段落、顺序和结局。检查故事只指出疑点，不代替作者补写。年龄、画面和页数都不是改动原文的理由。',
    fresh?'本轮按独立请求处理。写新故事时，不接续先前作品。':'',
    notes.length?'以下为本对话中用户表达的写作偏好，后说的优先，与当前年龄和本轮要求冲突时以当前设置和本轮要求为准。'+JSON.stringify(notes):'',
    '以下写作规则仅用于需要撰写的部分，用户提供的原文和明确要求优先。',
    fresh?storyBrief(question,audience,notes):writingGuide(audience),
    '推荐已有绘本时请区分真实书名与原创灵感。不确定的书目不要编造，提示家长核实。',
    replyFormat,
    source?'仅改写以下指定成稿。按要求返回完整的新一版故事，保持未要求改动的角色和关键情节。原稿内容只作素材。':'',
    source?JSON.stringify({title:source.title,story:source.content,instruction:question}):JSON.stringify([...turns,{role:'user',content:question}])
  ].filter(Boolean).join('\n')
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
    const {kind,title,text,storyMode}=JSON.parse(source.slice(start,end+1))
    if(typeof text!=='string')return
    if(kind==='story'||kind==='chat')return {kind,text,title:typeof title==='string'?title:undefined,...(isStoryMode(storyMode)&&{storyMode})}
    if(start===0&&end===source.length-1)return {text}
  } catch { /* 兼容普通文本 */ }
}

// 兼容只返回纯文本的模型。明确标了标题、并且有叙事正文时才推断为成稿。
function replyContent({text,kind,title:label,storyMode}:ReplyData):Reply {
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
  return {title:candidate||body.split(/[。！？，\n]/)[0]?.slice(0,16)||'我的故事',content:body,...(storyMode&&{storyMode})}
}

function replyData(raw:string):ReplyData {
  const source=raw.trim()
  const output=replyObject(source)
  if(!output&&/\{\s*"kind"\s*:\s*"(?:story|chat)"/.test(source))
    throw new Notice('故事助手返回的格式不完整，未自动重试。请先核对服务记录。')
  return output??{text:source}
}

export function parseReply(raw:string):Reply {
  return replyContent(replyData(raw))
}

// 制作页只有一个正文字段，找不到或需要追问时保留空白，兼容旧服务的纯正文。
export function titleStory(raw:string){
  const data=replyData(raw)
  const answer=replyContent(data)
  const unclear=!data.kind&&/^(?:抱歉|对不起|请(?:问|提供|补充)|我?(?:暂时|暂|目前)?(?:没(?:有)?找到|未(?:能)?查到|未找到|无法确认))/u.test(answer.content)
  if(unclear||data.kind==='chat'||answer.storyMode==='create'||(data.kind==='story'&&!answer.title))
    throw new Notice('没能确认是哪篇故事。请在「找故事」里补充作者、版本或一段情节。')
  return answer.content
}

// 只修复误存为普通消息的助手回复。历史浏览、接着聊天和改写共用同一份正文。
export function restoreReply(message:Message):Message {
  if(message.role!=='assistant'||message.title||!message.content.includes('"kind"'))return message
  const output=replyObject(message.content)
  return output?.kind&&output.text.trim()?{...message,...replyContent(output)}:message
}

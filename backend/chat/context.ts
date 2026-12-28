import type {Message} from './replies.ts'
import {classicTitle} from './writing.ts'

// 有明确指代时优先保留上文。书名允许附带年龄、版本、篇幅等简短要求。
const refersBack=/对比|比较|区别|沿用|照着|同一[个篇]|[这那上][个篇本版段种些里次]|上面|上文|刚才|之前|前面|类似|一样|同样|接着|继续|然后|为什么|为何|怎么|咋|能否|能不能|是否|推荐/u
const revise=/^请?[把将]|改成|改为|改写|重写|重新|换成|缩短|压缩|扩写|续写|精简|润色|修改|补充|[改写讲]得|换个结[尾局]|再[讲写]一遍|[你他她它]的故事|太[长短]|[长短]一[点些]/u
const lookup=/^(?:请你?)?(?:给我|帮我|我想)?(?:再)?(?:联网)?(?:查找|搜索|找找|查查|搜搜|找|查|搜)(?:一下|一[找查搜])?\s*[：:]?\s*/u
const invitation=/故事名是|书名是|我想听|(?:写|讲|编|创作|来)(?:一[篇个本则]|个|篇|本|讲|述|《)|^(?:请你?)?(?:给我|帮我)?(?:再|另)?讲/u
const followUp=/^(?:你|他|她|它|再|太|谢谢|还有|可以|以后|今后|把|让|帮我|能|更|换|第|前一|有点|加|删|改|要|按|用|选|写得|讲得|我想|我觉得|请|我喜欢)|结局|结尾|开头|主线|角色|主角|情节|字数|一点|一些|[谁啥几]|[吗呢吧啊呀嘛]$/u

function startsStory(text:string){
  if(/^《[^《》\n]+》[。！!]?$/u.test(text))return true
  if(refersBack.test(text)||revise.test(text))return false
  const target=text.replace(lookup,'')
  if(target!==text){
    if(!target||/^(?:原文|原著|来源|出处|作者|版本|原版|全文|完整版|全本|结局|结尾|有没有|更多|一下|看|下)[。！!？?]?$/u.test(target))return false
    if(/^《[^》]+》/u.test(target)||classicTitle(target))return true
    text=target
  }
  if(invitation.test(text)||/^《[^》]+》.{0,16}(?:版|译本|原著|原作|原文)$/u.test(text))return true
  if(classicTitle(text)&&/(?:讲|写|编)/u.test(text)&&!/[？?]/u.test(text))return true
  const [first,rest]=text.split(/[，,：:]/u,2)
  const name=first?.trim().replace(/[。！!]$/u,'').replace(/^《([^》]+)》$/u,'$1')
  if(!name||!/^[\p{Script=Han}A-Za-z0-9·]{2,24}$/u.test(name))return false
  if(followUp.test(name)||/^(?:好的?|对的?|明白|收到|不错|没错|可以了|不要了|原版|完整版|[0-9一二两三四五六七八九十百千万]+字)$/u.test(name))return false
  return rest===undefined||/字|岁|分钟|版|译本|原著|原文|原作|故事|讲|睡前|简短/u.test(rest)
}

// 只沿用本会话中用户明确给后续故事的简短要求，不把助手的回复当偏好。
function preferences(history:Message[]){
  const notes:string[]=[]
  for(const m of history){
    if(m.role!=='user'||m.content.length>160)continue
    for(const clause of m.content.split(/[。！？!?\n]/u)){
      const s=clause.trim()
      if(s.length<=72&&/^(?:以后|今后|接下来都|往后|每次|我喜欢|我希望以后)/u.test(s)&&!/[《》“”]|[这那][篇本个版]/u.test(s))notes.push(s)
    }
  }
  return notes.slice(-3)
}

function lastStory(history:Message[],title?:string){
  for(let i=history.length-1;i>=1;i-=2){
    const answer=history[i]
    if(answer?.title&&(!title||answer.title===title))return i
  }
  return -1
}

export function storyContext(history:Message[],question:string){
  const latest=lastStory(history)
  const fresh=startsStory(question)
  const notes=fresh?preferences(history):[]
  if(fresh&&latest>=0)return {fresh,notes,turns:[]}

  // 点名回看旧稿时只带相关问答，比较多篇时保留多轮。
  const named=[...question.matchAll(/《([^》]+)》/gu)]
  const compare=named.length>1||/比较|对比|区别|上上|上一篇|前一篇|前几|几篇|两篇|都这么|都太/u.test(question)
  const selected=!compare&&named.length===1?lastStory(history,named[0]?.[1]):-1
  const end=selected>=0&&selected!==latest?selected:history.length-1
  const first=compare||latest<0?0:(selected>=0?selected:latest)-1
  const turns:Message[]=[]
  let budget=20000-question.length
  for(let i=end-1;i>=first&&turns.length<10;i-=2){
    const user=history[i],answer=history[i+1]
    if(!user||!answer)break
    budget-=user.content.length+answer.content.length+(answer.title?.length??0)
    if(budget<0)break
    turns.unshift(user,answer)
  }
  return {fresh,notes,turns}
}

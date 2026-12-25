import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFile,writeFile,stat,symlink,readdir} from 'node:fs/promises'
import {ChatHistory} from '../backend/chat/history.mjs'
import {parseReply,chatPrompt} from '../backend/chat/replies.ts'
import {config,fixture,reply} from './fixture.mjs'

const writer={...config,kind:'text',model:'demo-writer'}
const content='夜里，小鹿在月亮下捡到一只小小的口袋。每走一步，口袋里就亮起一盏灯。\n\n萤火虫沿着亮光找到了家。'
const title='萤火虫的口袋'
const story={kind:'story',title:'《'+title+'》',text:'# 《'+title+'》\n\n'+content}
const ref=h=>({day:h.day,id:h.active.id,revision:h.active.messages.length})

test('同一次回复区分闲聊、建议与故事，清理重复标题，纯文本与 Markdown 回复可读',()=>{
  for(const answer of ['你好，今天想聊什么？','## 三个建议\n1. 试试。\n2. 换一个。',JSON.stringify({kind:'chat',text:'可以先列提纲。'})]){
    assert.equal(parseReply(answer).title,undefined)
  }
  for(const raw of [JSON.stringify(story),'\u0060\u0060\u0060json\n'+JSON.stringify(story)+'\n\u0060\u0060\u0060','**《'+title+'》**\n'+content]){
    assert.deepEqual(parseReply(raw),{title,content})
  }
  assert.equal(parseReply(JSON.stringify({...story,text:'你好！'})).title,undefined)
  assert.equal(parseReply(JSON.stringify({kind:'story',title,text:content})).content,content)
  assert.equal(parseReply(JSON.stringify({kind:'story',title,text:'**那是第一个夜晚。**\n'+content})).content,'**那是第一个夜晚。**\n'+content)
})

test('聊天按日归档，重启后续聊可见标题，分组隔离，旧标签页不能覆盖或重发',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(JSON.parse(body).input)
    return reply({output_text:JSON.stringify(calls.length===2?story:{kind:'chat',text:'你好呀！'})})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const {id:other}=await f.api('configure',{...writer,name:'第二组'})
  const first=await f.api('chat',{message:'你好',textProvider})
  assert.equal(first.title,undefined)
  const conversation=ref(first.history)
  const second=await f.api('chat',{message:'写一篇萤火虫的故事',textProvider,conversation})
  assert.equal(second.title,title)
  assert.equal(second.text,content)
  assert.equal(second.history.active.messages.length,4)
  assert.equal(calls.length,2)
  assert.match(calls[1],/你好呀！/)
  await assert.rejects(f.api('chat',{message:'改一下',textProvider,conversation}),/更新/)
  await assert.rejects(f.api('chat',{message:'换组',textProvider:other,conversation:ref(second.history)}),/新建对话/)
  assert.equal(calls.length,2)
  const separate=await f.api('chat',{message:'只聊兔子',textProvider:other})
  assert(!calls[2].includes('萤火虫'))
  const {day,id}=conversation
  assert.deepEqual(await readdir(join(f.root,'chats')),[day+'.json'])
  const path=join(f.root,'chats',day+'.json')
  assert.equal((await stat(path)).mode&0o777,0o600)
  const raw=await readFile(path,'utf8')
  assert.equal(JSON.parse(raw).chats.length,2)
  assert(!raw.includes(config.key)&&!raw.includes(config.base))
  assert.equal((await f.send('/data/chats/'+day+'.json')).status,404)
  assert(!JSON.stringify(await f.api('home')).includes('萤火虫'))
  await f.restart()
  const restored=await f.api('chats',{day,id})
  assert.deepEqual(restored.active,second.history.active)
  assert.equal(restored.sessions.find(s=>s.id===id).title,title)
  assert.equal((await f.api('chats',{day,id:''})).active,undefined)
  await f.api('chats/remove',ref(restored))
  await assert.rejects(f.api('chats/remove',ref(restored)),/删除/)
  assert.equal((await f.api('chats',{})).active.id,separate.history.active.id)
  await f.api('chats/remove',ref(separate.history))
  assert.deepEqual((await f.api('chats',{})).days,[])
})

test('本机跨日续聊不拆散，同日多组乱序完成不会互相覆盖',async t=>{
  const f=await fixture(t,()=>assert.fail())
  let clock=new Date(2026,11,31,23,59,58)
  const chats=new ChatHistory(f.root,()=>clock)
  const a=chats.prepare(undefined,'a','demo')
  const b=chats.prepare(undefined,'b','demo')
  const prior=b.append('乙',{content:'乙回答'})
  a.append('甲',{content:'甲回答'})
  clock=new Date(2027,0,1,0,0,1)
  chats.prepare(undefined,'c','demo').append('丙',{content:'丙回答'})
  const resumed=chats.prepare(ref(prior),'b','demo').append('乙二',{content:'乙二回答'})
  assert.deepEqual(resumed.days,['2027-01-01','2026-12-31'])
  assert.equal(resumed.day,'2026-12-31')
  assert.equal(resumed.sessions.length,2)
  assert.equal(resumed.active.messages.length,4)
  assert.equal(chats.list().active.messages[0].content,'丙')
})

test('历史文件损坏或指向其他文件时拒绝覆盖，不请求模型，日期目录仍可用',async t=>{
  let calls=0
  const f=await fixture(t,async()=>{calls++;return reply({output_text:'测试'})})
  const {id:textProvider}=await f.api('configure',writer)
  const {history}=await f.api('chat',{message:'第一轮',textProvider})
  const file=join(f.root,'chats',history.day+'.json')
  await writeFile(file,'{"broken"')
  await assert.rejects(f.api('chat',{message:'第二轮',textProvider,conversation:ref(history)}),/原文件未改动/)
  assert.equal(await readFile(file,'utf8'),'{"broken"')
  await symlink(file,join(f.root,'chats','2099-01-01.json'))
  await assert.rejects(f.api('chats',{day:'2099-01-01'}),/对话文件/)
  await assert.rejects(f.api('chats',{day:'../auth'}),/日期/)
  assert.deepEqual(await f.api('chats',{indexOnly:true}),{days:[history.day]})
  assert.equal(calls,1)
})

test('对话中途删除后迟到的回复不会重建记录，仍可复制回复',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers()
  let calls=0
  const f=await fixture(t,async()=>{
    if(++calls===2){started.resolve();await gate.promise}
    return reply({output_text:'本次结果'})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const {history}=await f.api('chat',{message:'开始',textProvider})
  const pending=f.api('chat',{message:'继续',textProvider,conversation:ref(history)})
  await started.promise
  await f.api('chats/remove',ref(history))
  gate.resolve()
  const result=await pending
  assert.equal(result.unsaved,true)
  assert.equal(result.text,'本次结果')
  assert.deepEqual((await f.api('chats',{})).days,[])
})

test('上下文按完整问答截取，长故事也不会单独发出孤立回复',()=>{
  const rows=Array.from({length:8},(_,i)=>[{role:'user',content:'提问'+i},{role:'assistant',content:'回复'+i}]).flat()
  const recent=JSON.parse(chatPrompt(rows,'继续').split('\n').at(-1))
  assert.deepEqual(recent,[...rows.slice(-10),{role:'user',content:'继续'}])
  rows[15].content='文'.repeat(20000)
  assert.deepEqual(JSON.parse(chatPrompt(rows,'接着').split('\n').at(-1)),[{role:'user',content:'接着'}])
})

test('插画开头、读者与分镜贯穿本机预览、AI 分页、调整画风和保存，改名无需再请求',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(JSON.parse(body).input)
    return reply({output_text:calls.length===1?content:JSON.stringify({title,pages:[{end:1,prompt:'一只小鹿走进月光里。'}]})})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const prefix='从狐狸的视角看世界。'
  const input={story:'小鹿走进月光里。',prefix,audience:3,style:1,textProvider}
  const original=await f.api('plan',{story:'小鸟飞过山谷。\n\n它问道：“你是谁？”'})
  assert.match(original.pages[0].prompt,/动作/)
  assert.match(original.pages[1].prompt,/对话/)
  assert(!original.pages[0].prompt.includes('四五岁'))
  assert((await f.api('plan',input)).pages[0].prompt.startsWith(prefix))
  await assert.rejects(f.api('plan-ai',{...input,prefix:'甲'.repeat(301)}),/300/)
  await assert.rejects(f.api('plan-ai',{...input,audience:100}),/读者/)
  assert.equal(calls.length,0)
  await f.api('write',{title,textProvider,audience:3})
  assert.match(calls[0],/7–9/)
  assert.deepEqual((await f.api('chats',{})).days,[])
  const preview=await f.api('plan-ai',input)
  assert(calls[1].includes(prefix))
  const changes={...input,outline:preview.outline,title:'改了书名',style:2,prefix:'从月亮上俯视。'}
  const adjusted=await f.api('plan',changes)
  assert.equal(adjusted.title,changes.title)
  assert(adjusted.pages[0].prompt.startsWith(changes.prefix))
  assert.match(adjusted.pages[0].prompt,/7–9.*\n.*蜡笔/)
  const {id}=await f.api('create',changes)
  const book=await f.complete(id)
  assert.equal(book.pages[0].prompt,adjusted.pages[0].prompt)
  assert.equal(calls.length,2)
})

test('制作页草稿保留标题、正文与已有画风，刷新可还原，清空时移除缓存',async t=>{
  const data=new Map()
  globalThis.sessionStorage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}
  t.after(()=>{delete globalThis.sessionStorage})
  const a=await import('../frontend/src/features/draft.ts?first')
  a.draft.text.style=2
  a.importStory(title,content)
  const {draft,clearDraft}=await import('../frontend/src/features/draft.ts?reload')
  assert.deepEqual(draft.text,{title,story:content,style:2})
  clearDraft()
  assert.equal(data.size,0)
})

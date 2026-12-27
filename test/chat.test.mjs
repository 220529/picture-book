import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFile,writeFile,stat,symlink,readdir} from 'node:fs/promises'
import {ChatHistory} from '../backend/chat/history.mjs'
import {parseReply,chatPrompt} from '../backend/chat/replies.ts'
import {wordCount,shorterTarget,compressionRequest} from '../frontend/src/shared/storyText.ts'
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

test('检索说明与最终 JSON 粘在一起时只读取成稿，保留引号、花括号和真实段落',()=>{
  const text='男孩拿起写着 "{羊}" 的木牌。\n\n“狼来了！”村民们听见了。'
  const raw=JSON.stringify({kind:'story',title:'狼来了',text})
  for(const source of ['我会先核对《伊索寓言》。'+raw,'找到版本了。\n```json\n'+raw+'\n```\n以上是故事。']){
    assert.deepEqual(parseReply(source),{title:'狼来了',content:text})
  }
  assert.deepEqual(parseReply('先看看。'+JSON.stringify({kind:'chat',text:'你想听哪个版本？'})),{content:'你想听哪个版本？'})
  const plain='这里的 {名字} 可以替换，\\n 是换行标记。'
  assert.deepEqual(parseReply(plain),{content:plain})
  assert.throws(()=>parseReply('先核对。'+raw.slice(0,-2)),/格式不完整/)
})

test('从历史恢复被说明包裹的成稿，浏览不改文件，改写引用干净的正文和书名',async t=>{
  const requests=[]
  const f=await fixture(t,async(url,key,body)=>{
    requests.push(JSON.parse(body).input)
    return reply({output_text:JSON.stringify(story)})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const raw='我会先核对。'+JSON.stringify(story)
  const sources=[{url:'https://example.org/story',title:'故事原文'}]
  const h=new ChatHistory(f.root).prepare(undefined,textProvider,writer.model)
    .append(raw,{content:raw,searched:true,sources})
  const file=join(f.root,'chats',h.day+'.json')
  const before=await readFile(file,'utf8')
  await f.restart()
  const history=await f.api('chats',ref(h))
  assert.equal(history.sessions[0].title,title)
  assert.deepEqual(history.active.messages,[{role:'user',content:raw},{role:'assistant',title,content,searched:true,sources}])
  assert.equal(await readFile(file,'utf8'),before)
  assert.equal(requests.length,0)
  const instruction='让小鹿更勇敢一点。'
  await f.api('chat',{textProvider,message:instruction,conversation:ref(history),sourceIndex:1})
  assert.equal(requests.length,1)
  assert.deepEqual(JSON.parse(requests[0].split('\n').at(-1)),{title,story:content,instruction})
})

test('网页检索的进度说明不拼进最终故事，兼容分段、合并和仅返回 output_text 的服务',async t=>{
  const raw=JSON.stringify(story)
  const message=(text,phase)=>({type:'message',phase,content:[{type:'output_text',text}]})
  const search={type:'web_search_call',status:'completed',action:{sources:[{url:'https://example.org/source'}]}}
  const prefix='我先查一下。'
  const outputs=[
    {output:[message(prefix),search,message('找到了。','commentary'),message(raw.slice(0,25)),message(raw.slice(25))]},
    {output:[search,message(prefix),message(raw,'final_answer')]},
    {output:[search,message(prefix+raw)]},
    {output_text:prefix+raw},
    {output:[message(prefix),search,message(content)]},
    {output:[message(prefix,'commentary'),search],output_text:prefix},
  ]
  const f=await fixture(t,async()=>reply(outputs.shift()))
  const {id:textProvider}=await f.api('configure',writer)
  for(let i=0;i<4;i++){
    const response=await f.api('chat',{textProvider,message:title,search:true})
    assert.equal(response.text,content)
    assert.equal(response.title,title)
    assert.equal(response.history.active.messages.at(-1).content,content)
    if(i<3)assert.equal(response.sources[0].url,'https://example.org/source')
  }
  assert.equal((await f.api('write',{textProvider,title})).text,content)
  await assert.rejects(f.api('chat',{textProvider,message:title,search:true}),/没有收到可用文本/)
  assert.equal(outputs.length,0)
})

test('改写早先的成稿仅引用指定原文，保留历史，不使用其他轮次',async t=>{
  const inputs=[]
  const f=await fixture(t,async(url,key,raw)=>{
    inputs.push(JSON.parse(raw).input)
    return reply({output_text:JSON.stringify(inputs.length===1?story:{kind:'story',title:'小象的新帽子',text:'小象捡到了一顶红色的帽子。'})})
  })
  const {id:textProvider}=await f.api('configure',writer)
  let conversation
  for(let i=0;i<7;i++)conversation=ref((await f.api('chat',{message:'写故事',textProvider,conversation})).history)
  const request={message:'再短一些',textProvider,conversation}
  await assert.rejects(f.api('chat',{...request,sourceIndex:0}),/重新选择/)
  const version=await f.api('chat',{...request,sourceIndex:1})
  assert.equal(inputs.length,8)
  assert(!inputs.at(-1).includes('小象'))
  assert.deepEqual(JSON.parse(inputs.at(-1).split('\n').at(-1)),{title,story:content,instruction:request.message})
  assert.equal(version.history.active.messages[1].content,content)
  assert.equal(version.history.active.messages.length,16)
})

test('联网请求允许模型判断是否搜索，移除真实来源引用标记并在历史中保存来源',async t=>{
  const source={title:'公开故事版本',url:'https://example.org/little-red-cap'}
  const storyText='小红帽带着点心走进树林。'
  const raw=JSON.stringify({kind:'story',title:'小红帽',text:storyText+' [公开故事版本](https://example.org/little-red-cap)'})
  let request
  const f=await fixture(t,async(url,key,body)=>{
    request=JSON.parse(body)
    return reply({output_text:raw,output:[
      {type:'web_search_call',status:'completed',action:{type:'search',sources:[source]}},
      {type:'message',content:[{type:'output_text',text:raw,annotations:[{
        type:'url_citation',start_index:raw.indexOf(' [公开故事版本]'),end_index:raw.indexOf(')',raw.indexOf(' [公开故事版本]'))+1,url:source.url,title:source.title
      }]}]}
    ]})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const result=await f.api('chat',{message:'小红帽',textProvider,search:true})
  assert.deepEqual(request.tools,[{type:'web_search'}])
  assert.equal(request.tool_choice,'auto')
  assert.deepEqual(request.include,['web_search_call.action.sources'])
  assert.equal(result.text,storyText)
  assert.deepEqual(result.history.active.messages.at(-1).sources,[source])
  const restored=await f.api('chats',{day:result.history.day,id:result.history.active.id})
  assert.deepEqual(restored.active.messages.at(-1).sources,[source])
})

test('按共读年龄或自定字数压缩选定故事，原稿和联网来源可回看，不再次搜索',async t=>{
  assert.equal(wordCount('小红帽，\n\n“你好！” 23\t𠀋'),8)
  assert.equal(shorterTarget(1414,2),700)
  assert(shorterTarget(300,2)<300)
  assert(shorterTarget(1414,1)<shorterTarget(1414,2))
  const inputs=[]
  const f=await fixture(t,async(url,key,body)=>{
    inputs.push(JSON.parse(body))
    return reply({output_text:JSON.stringify(inputs.length===1?story:{kind:'story',title,text:'小鹿捡到发光的口袋，照亮了萤火虫回家的路。'}),
      output:inputs.length===1?[{type:'web_search_call',status:'completed',action:{sources:[{title:'故事',url:'https://example.org/story'}]}}]:[]})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const original=await f.api('chat',{textProvider,message:title,search:true})
  const message=compressionRequest(23,'4–5 岁')
  const version=await f.api('chat',{textProvider,message,conversation:ref(original.history),audience:2,sourceIndex:1,search:true})
  assert.equal(inputs.length,2)
  assert(!inputs[1].tools)
  assert.match(inputs[1].input,/23 字/)
  assert.match(inputs[1].input,/4–5 岁/)
  assert.deepEqual(JSON.parse(inputs[1].input.split('\n').at(-1)),{title,story:content,instruction:message})
  const {active}=await f.api('chats',ref(version.history))
  assert.equal(active.messages[3].sourceIndex,1)
  assert.deepEqual(active.messages[1],original.history.active.messages[1])
  assert.equal(active.messages[1].sources[0].url,'https://example.org/story')
  assert(!active.messages[3].searched)
})

test('模型可判断无需搜索并标明来源状态，非 Responses 协议不会假称联网搜索',async t=>{
  const f=await fixture(t,async url=>url.pathname.endsWith('/chat/completions')?
    reply({choices:[{message:{content:JSON.stringify(story)}}]}):reply({output_text:JSON.stringify(story)}))
  const {id:textProvider}=await f.api('configure',writer)
  const result=await f.api('chat',{message:'小红帽',textProvider,search:true})
  assert.equal(result.searched,false)
  assert.equal(result.history.active.messages.at(-1).sources,undefined)
  const {id:chatProvider}=await f.api('configure',{...writer,name:'Chat',protocol:'chat'})
  const unsupported=await f.api('chat',{message:'小红帽',textProvider:chatProvider,search:true})
  assert.equal(unsupported.searched,false)
  assert.equal(unsupported.history.active.messages.at(-1).sources,undefined)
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

test('历史列表可直接删除单段会话、清空所选日期和全部日期，保留设置和其他文件',async t=>{
  const f=await fixture(t,()=>assert.fail('清除历史不应调用模型'))
  await f.api('configure',writer)
  const settings=await readFile(f.file,'utf8')
  let now=new Date(2026,11,25,20)
  const chats=new ChatHistory(f.root,()=>now)
  const add=title=>chats.prepare(undefined,'a','demo').append(title,{title,content})
  const first=add('同一个标题')
  const second=add('同一个标题')
  const third=add('第三段')
  now=new Date(2026,11,26,10)
  add('下一天')
  chats.prepare(ref(first),'a','demo').append('跨天续聊',{content:'好的'})
  const dir=join(f.root,'chats')
  const extra=join(dir,'other.json')
  await writeFile(extra,'保留')
  const {day,sessions}=await f.api('chats',{day:first.day,id:''})
  const row=sessions.find(s=>s.id===second.active.id)
  await f.api('chats/remove',{day,id:row.id,revision:row.revision})
  assert.deepEqual((await f.api('chats',{day})).sessions.map(s=>s.id),[first.active.id,third.active.id])
  const selection={scope:'day',day}
  const preview=await f.api('chats/clear-preview',selection)
  assert.equal(preview.count,2)
  assert.deepEqual(preview.days,[day])
  assert(!JSON.stringify(preview).includes('同一个标题'))
  assert.deepEqual(await f.api('chats/clear',{...selection,revision:preview.revision}),{removed:[day],remaining:0})
  await f.restart()
  assert.deepEqual((await f.api('chats',{})).days,['2026-12-26'])
  assert.equal((await f.api('chats',{})).active.messages[0].content,'下一天')
  now=new Date(2026,11,27,10)
  add('再一天')
  const all=await f.api('chats/clear-preview',{scope:'all'})
  assert.equal(all.count,2)
  assert.deepEqual(await f.api('chats/clear',{scope:'all',revision:all.revision}),{removed:['2026-12-27','2026-12-26'],remaining:0})
  await f.restart()
  assert.deepEqual((await f.api('chats',{})).days,[])
  assert.deepEqual(await readdir(dir),['other.json'])
  assert.equal(await readFile(f.file,'utf8'),settings)
})

test('未确认、换范围、续聊或新增日期后清空均不生效，清空后迟到的回复不恢复旧对话',async t=>{
  const f=await fixture(t,()=>assert.fail())
  let now=new Date(2026,11,27)
  const chats=new ChatHistory(f.root,()=>now)
  const h=chats.prepare(undefined,'a','demo').append('对话',{content})
  const selected={scope:'day',day:h.day}
  const {revision}=await f.api('chats/clear-preview',selected)
  await assert.rejects(f.api('chats/clear',{revision}),/范围/)
  await assert.rejects(f.api('chats/clear',{scope:'day',day:'../auth',revision}),/日期/)
  await assert.rejects(f.api('chats/clear',{scope:'all',day:h.day,revision}),/范围/)
  await assert.rejects(f.api('chats/clear',selected),/重新确认/)
  await assert.rejects(f.api('chats/clear',{scope:'all',revision}),/重新确认/)
  const next=chats.prepare(ref(h),'a','demo').append('继续',{content})
  await assert.rejects(f.api('chats/clear',{...selected,revision}),/重新确认/)
  const pending=chats.prepare(ref(next),'a','demo')
  const all=await f.api('chats/clear-preview',{scope:'all'})
  now=new Date(2026,11,28)
  chats.prepare(undefined,'b','demo').append('新对话',{content})
  await assert.rejects(f.api('chats/clear',{scope:'all',revision:all.revision}),/重新确认/)
  assert.deepEqual(chats.days(),['2026-12-28','2026-12-27'])
  const current=await f.api('chats/clear-preview',{scope:'all'})
  await f.api('chats/clear',{scope:'all',revision:current.revision})
  assert.throws(()=>pending.append('晚到的回答',{content}),/删除/)
  assert.deepEqual(chats.days(),[])
})

test('清空前核对每份对话文件，损坏或链接文件不会被误删',async t=>{
  const f=await fixture(t,()=>assert.fail())
  const chats=new ChatHistory(f.root)
  const h=chats.prepare(undefined,'a','demo').append('保留',{content})
  const {revision}=await f.api('chats/clear-preview',{scope:'all'})
  const broken=join(f.root,'chats','1999-01-01.json')
  await writeFile(broken,'{"broken"')
  await assert.rejects(f.api('chats/clear',{scope:'all',revision}),/原文件未改动/)
  assert.equal(await readFile(broken,'utf8'),'{"broken"')
  const link=join(f.root,'chats','1999-01-02.json')
  await symlink(broken,link)
  await assert.rejects(f.api('chats/clear',{scope:'day',day:'1999-01-02',revision}),/对话文件/)
  assert.equal(await readFile(link,'utf8'),'{"broken"')
  assert.deepEqual(chats.read(h.day),[h.active])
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

test('插画要求和年龄交给模型，生成、改名、保存时保留返回的完整提示词',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(JSON.parse(body).input)
    return reply({output_text:calls.length===1?content:JSON.stringify({title,pages:[{end:1,prompt:'一只小鹿走进月光里。'}]})})
  })
  const {id:textProvider}=await f.api('configure',writer)
  const prefix='从狐狸的视角看世界。'
  const input={story:'小鹿走进月光里。',prefix,audience:3,style:1,textProvider}
  await assert.rejects(f.api('plan',input),/AI 写提示词/)
  await assert.rejects(f.api('plan-ai',{...input,prefix:'甲'.repeat(301)}),/300/)
  await assert.rejects(f.api('plan-ai',{...input,audience:100}),/读者/)
  assert.equal(calls.length,0)
  await f.api('write',{title,textProvider,audience:3})
  assert.match(calls[0],/6 岁/)
  assert.deepEqual((await f.api('chats',{})).days,[])
  const preview=await f.api('plan-ai',input)
  assert(calls[1].includes(prefix))
  assert.match(calls[1],/6 岁/)
  assert.match(calls[1],/温柔水彩/)
  const changes={...input,outline:preview.outline,title:'改了书名'}
  const adjusted=await f.api('plan',changes)
  assert.equal(adjusted.title,changes.title)
  assert.equal(adjusted.pages[0].prompt,'一只小鹿走进月光里。')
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
  a.draft.text.prefix='只适合上一件作品的场景'
  a.draft.text.cast='上一稿的人物'
  a.importStory(title,content)
  const {draft,clearDraft}=await import('../frontend/src/features/draft.ts?reload')
  assert.deepEqual(draft.text,{title,story:content,style:2})
  assert.equal(draft.plan,undefined)
  clearDraft()
  assert.equal(data.size,0)
})

test('刷新仅恢复匹配的分镜和手改稿，改正文、设定或画幅后不能沿用旧提示词',async t=>{
  const data=new Map()
  globalThis.sessionStorage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}
  t.after(()=>{delete globalThis.sessionStorage})
  const editor=await import('../frontend/src/features/draft.ts?editing')
  editor.importStory(title,content,2)
  const input=editor.draft.text,size='1536x1024'
  const page={num:1,text:content,prompt:'AI 分镜原稿'}
  const book={title,outline:{pages:[{end:1,prompt:page.prompt}]},pages:[page]}
  editor.draft.plan={input,size,book,edits:[{...page,prompt:'手改的分镜'}]}
  editor.rememberDraft()
  const {draft,currentPreview,importStory}=await import('../frontend/src/features/draft.ts?review')
  const {plan,text}=draft
  for(const change of [{story:'其他故事'},{audience:3},{style:2},{layout:'float'},{prefix:'月光'},{cast:'小象'},{freedom:'creative'}]){
    assert.equal(currentPreview(plan,{...text,...change},size),undefined)
  }
  assert.equal(currentPreview(plan,text,'1024x1024'),undefined)
  assert.equal(currentPreview(plan,text,size).pages[0].prompt,'手改的分镜')
  assert.equal(currentPreview(plan,{...text,title:'新书名'},size).title,'新书名')
  assert.equal(plan.book.pages[0].prompt,'AI 分镜原稿')
  importStory('另一篇故事','小月亮，晚安。')
  assert.equal(draft.plan,undefined)
})

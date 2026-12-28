import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture,reply,config,picture,pixel} from './fixture.mjs'

const writer={...config,kind:'text',model:'writer'}
const sample=(textProvider,title='雨伞')=>({
  id:randomUUID(),text:{title,story:title+'落在草地上。',audience:2,style:1},
  choice:{size:'1536x1024',automatic:true,concurrency:20},target:{textProvider,textModel:'story-demo',effort:'high'}
})
const result=prompt=>reply({output_text:JSON.stringify({opening:'落在草地上',ending:'落在草地上。',pages:[{end:1,prompt}]})})
const open=(f,id)=>f.api('manuscripts/open',{id})
async function done(f,id){
  for(let i=0;i<100;i++){
    const record=await open(f,id)
    if(['ready','failed'].includes(record.task.state))return record
    await delay(10)
  }
  throw Error('书稿未结束')
}

test('两个同组分镜并行，第三本排队，切菜单可查，聊天独立，重复请求不重发',async t=>{
  const gates=[0,1,2].map(()=>Promise.withResolvers())
  let calls=0
  const f=await fixture(t,async(url,key,body)=>{
    const request=JSON.parse(body)
    if(request.model==='writer')return reply({output_text:'可以接着写。'})
    assert(!body.includes(pixel))
    const n=calls++
    await gates[n].promise
    return result('插画 '+n)
  })
  const {id}=await f.api('configure',writer)
  const drafts=['甲','乙','丙'].map(name=>sample(id,name))
  drafts[0].reference='data:image/png;base64,'+pixel
  try{
    for(const [index,d] of drafts.entries()){
      const receipt=await f.api('manuscripts/start',d)
      assert.equal(receipt.task.id,d.id)
      assert.equal(receipt.task.state,index===2?'queued':'running')
      assert(!JSON.stringify(receipt).includes(pixel))
    }
    await f.api('manuscripts/start',drafts[0])
    const {manuscripts}=await f.api('home')
    assert.equal(calls,2)
    assert.deepEqual(manuscripts.map(m=>m.state),['queued','running','running'])
    assert.deepEqual(manuscripts.map(m=>m.audience),[2,2,2])
    assert(!JSON.stringify(manuscripts).includes('草地'))
    assert(!JSON.stringify(manuscripts).includes(pixel))
    assert.equal((await f.api('chat',{textProvider:id,message:'你好'})).text,'可以接着写。')
    await assert.rejects(f.api('remove',{id,kind:'text'}),/有书稿/)
    await assert.rejects(f.api('manuscripts/remove',{id:drafts[2].id,revision:1}),/更新/)
    gates[1].resolve()
    assert.equal((await done(f,drafts[1].id)).plan.book.pages[0].prompt,'插画 1')
    assert.equal(calls,3)
    gates[2].resolve()
    gates[0].resolve()
    await done(f,drafts[0].id)
    await done(f,drafts[2].id)
    await f.restart()
    const a=await open(f,drafts[0].id)
    assert.equal(a.reference,drafts[0].reference)
    assert.equal(a.plan.book.pages[0].prompt,'插画 0')
    assert.equal(a.target.effort,'high')
    assert(!JSON.stringify(a).includes(config.key))
    assert.equal(calls,3)
    assert.equal((await f.api('home')).shelf.length,0)
  }finally{gates.forEach(g=>g.resolve())}
})

test('xhigh 截断只翻倍一次，仍失败保留原稿，手选上限只影响指定书稿的本次请求',async t=>{
  const limits=[]
  const f=await fixture(t,async(url,key,raw)=>{
    const body=JSON.parse(raw)
    limits.push(body.max_output_tokens)
    if(limits.length<=2)return reply({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},
      output_text:config.key,usage:{output_tokens:body.max_output_tokens,output_tokens_details:{reasoning_tokens:7112}}})
    return result('小雨伞')
  })
  const {id:textProvider}=await f.api('configure',writer)
  const first=sample(textProvider,'第一本')
  first.target.effort='xhigh'
  const second=sample(textProvider,'第二本')
  await f.api('manuscripts/start',first)
  const failed=await done(f,first.id)
  assert.equal(failed.task.state,'failed')
  assert.match(failed.error,/重试一次.*长度限制.*65536.*推理占 7112/)
  assert(!failed.error.includes(config.key))
  assert.equal(failed.text.story,first.text.story)
  await f.api('manuscripts/start',second)
  assert.equal((await done(f,second.id)).task.state,'ready')
  const retry={...first,revision:failed.task.revision}
  await assert.rejects(f.api('manuscripts/start',{...retry,retryLimit:9999999}),/上限/)
  await f.api('manuscripts/start',{...retry,retryLimit:16384})
  const ok=await done(f,first.id)
  assert.equal(ok.task.state,'ready')
  assert.equal(ok.error,undefined)
  await f.api('manuscripts/start',{...first,revision:ok.task.revision})
  await done(f,first.id)
  assert.deepEqual(limits,[32768,65536,16384,16384,32768])
})

test('分镜在原队列名额内重试，保留模型和提示词，丢弃截断文本，不自动生图',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers(),requests=[]
  const f=await fixture(t,async(url,key,raw)=>{
    requests.push(JSON.parse(raw))
    if(requests.length===1)return reply({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output_text:'残缺分镜'})
    started.resolve()
    await gate.promise
    return result('完整画面')
  })
  const draft=sample((await f.api('configure',writer)).id)
  try{
    await f.api('manuscripts/start',draft)
    await started.promise
    const {manuscripts:[task]}=await f.api('home')
    assert.equal(task.retrying,32768)
    assert.equal(task.state,'running')
    await f.api('manuscripts/start',draft)
    assert.equal(requests[0].max_output_tokens,16384)
    assert.deepEqual(requests[1],{...requests[0],max_output_tokens:32768})
  }finally{gate.resolve()}
  const saved=await done(f,draft.id)
  assert.equal(saved.plan.book.pages[0].prompt,'完整画面')
  const home=await f.api('home')
  assert.equal(home.manuscripts[0].retrying,undefined)
  assert.equal(home.shelf.length,0)
  assert.equal(requests.length,2)
})

test('分组固定上限可保存和清除，Chat 和 DeepSeek 仅在自动模式下响应 length',async t=>{
  const limits=[]
  const f=await fixture(t,async(url,key,raw)=>{
    const body=JSON.parse(raw)
    limits.push([body.max_completion_tokens,body.max_tokens])
    if(limits.length===1||limits.length===2||limits.length===4)return reply({choices:[{finish_reason:'length'}]})
    return reply({choices:[{finish_reason:'stop',message:{content:'{"pages":[{"end":1,"prompt":"好"}]}'}}]})
  })
  const chat={...writer,protocol:'chat'}
  await assert.rejects(f.api('configure',{...chat,planTokens:65537}),/分镜输出上限/)
  const {id}=await f.api('configure',{...chat,planTokens:8192})
  const other=await f.api('configure',{...writer,protocol:'deepseek'})
  await f.restart()
  assert.equal((await f.api('home')).textProviders.find(p=>p.id===id).planTokens,8192)
  const input={textProvider:id,story:'小鸭游来了。'}
  await assert.rejects(f.api('plan-ai',input),/长度限制.*8192/)
  await f.api('plan-ai',{...input,textProvider:other.id})
  await f.api('configure',{...chat,id,planTokens:null})
  await f.api('plan-ai',input)
  assert.deepEqual(limits,[[8192,undefined],[undefined,16384],[undefined,32768],[16384,undefined],[32768,undefined]])
})

test('分镜遭遇过滤、未说明的停止、格式不完整或网关故障时不重发',async t=>{
  const results=[
    reply({status:'incomplete',incomplete_details:{reason:'content_filter'}}),
    reply({status:'incomplete'}),reply({output_text:'{"pages":'}),reply({},502)
  ]
  let calls=0
  const f=await fixture(t,async()=>results[calls++])
  const {id}=await f.api('configure',writer)
  for(const pattern of [/内容过滤/,/未提供可识别/,/完整的分页数据/,/HTTP 502/]){
    const draft=sample(id)
    await f.api('manuscripts/start',draft)
    assert.match((await done(f,draft.id)).error,pattern)
  }
  assert.equal(calls,4)
})

test('文本服务未说明、内容过滤、Chat 长度中止分别提示，隐藏原始响应',async t=>{
  const responses=[
    {status:'incomplete',incomplete_details:{reason:config.key},output_text:config.key},
    {status:'incomplete',incomplete_details:{reason:'content_filter'}},
    {choices:[{finish_reason:'length',message:{content:config.key}}],usage:{completion_tokens:4096}}
  ]
  const f=await fixture(t,async()=>reply(responses.shift()))
  const first=(await f.api('configure',writer)).id
  const second=(await f.api('configure',{...writer,name:'其他服务',protocol:'chat'})).id
  for(const [textProvider,pattern] of [[first,/未提供可识别的停止原因/],[first,/内容过滤/],[second,/长度限制.*4096/]]){
    await assert.rejects(f.api('write',{title:'小雨伞',textProvider}),err=>pattern.test(err.message)&&!err.message.includes(config.key))
  }
  assert.equal(responses.length,0)
})

test('单页修改跨重启保留，过期操作拒绝，重写失败保留手稿，成功后整稿替换',async t=>{
  let calls=0
  const f=await fixture(t,async(url,key,body)=>{
    if(++calls===1)return result('初稿')
    if(calls===2)return reply({message:config.key},502)
    assert(JSON.parse(body).input.includes('手动修改'))
    return reply({output_text:JSON.stringify({pages:[{num:1,prompt:'全书重写'}]})})
  })
  const d=sample((await f.api('configure',writer)).id)
  const {id}=await f.api('manuscripts/start',d)
  const {plan}=await done(f,id)
  const edit={id,revision:1,num:1,text:plan.book.pages[0].text,prompt:'手动修改'}
  const next=await f.api('manuscripts/edit',edit)
  await assert.rejects(f.api('manuscripts/edit',edit),/更新/)
  await assert.rejects(f.api('manuscripts/start',{...d,revision:1}),/更新/)
  await f.restart()
  await f.api('manuscripts/start',{...d,revision:next.revision,rewrite:true})
  const failed=await done(f,id)
  assert.equal(failed.task.state,'failed')
  assert.match(failed.error,/502/)
  assert(!failed.error.includes(config.key))
  assert.deepEqual(failed.plan,next.plan)
  await f.api('manuscripts/start',{...d,revision:failed.task.revision,rewrite:true})
  const ok=await done(f,id)
  assert.equal(ok.plan.edits[0].prompt,'全书重写')
  await f.api('manuscripts/remove',{id,revision:ok.task.revision})
  assert.equal((await f.api('home')).manuscripts.length,0)
  await assert.rejects(open(f,id),/更新/)
  await assert.rejects(f.api('manuscripts/start',d),/更新/)
  assert.equal(calls,3)
})

test('确认成书与关闭书稿一同提交，同一书稿重复确认不重复绘制',async t=>{
  let paints=0
  const f=await fixture(t,async(url)=>{
    if(url.pathname.endsWith('/responses'))return result('一只黄雨伞')
    paints++
    return reply(picture)
  })
  const provider=(await f.api('configure',config)).id
  const d=sample((await f.api('configure',writer)).id)
  await f.api('manuscripts/start',d)
  const {task,plan}=await done(f,d.id)
  const body={...d.text,provider,draw:true,count:1,outline:plan.book.outline,manuscript:{id:d.id,revision:task.revision}}
  assert.equal(paints,0)
  await assert.rejects(f.api('create',{...body,count:2}),/页数/)
  assert.equal((await open(f,d.id)).task.state,'ready')
  const book=await f.api('create',body)
  await f.complete(book.id)
  assert.deepEqual(await f.api('create',body),book)
  const home=await f.api('home')
  assert.equal(home.shelf.length,1)
  assert.equal(home.manuscripts.length,0)
  assert.equal(paints,1)
})

test('仅有引文未匹配时不计入故事问题，可直接试画和成书，正文原样保留',async t=>{
  let plans=0
  const f=await fixture(t,async url=>{
    if(!url.pathname.endsWith('/responses'))return reply(picture)
    plans++
    return reply({output_text:JSON.stringify({opening:'雨伞',ending:'雨伞掉到草地上了',pages:[{end:1,prompt:'小雨伞'}]})})
  })
  const d=sample((await f.api('configure',writer)).id)
  const provider=(await f.api('configure',config)).id
  await f.api('manuscripts/start',d)
  const {plan,task}=await done(f,d.id)
  assert.equal(plan.book.storyNotes[0].unverified,true)
  const manuscript={id:d.id,revision:task.revision}
  const {manuscripts}=await f.api('home')
  assert.equal(manuscripts[0].storyIssues,0)
  assert(!JSON.stringify(manuscripts).includes('unverified'))
  const trial=await f.api('manuscripts/trial',{...manuscript,num:1,choice:{...d.choice,provider}})
  assert(trial.ticket)
  const {id}=await f.api('create',{...d.text,provider,size:d.choice.size,draw:true,count:1,outline:plan.book.outline,manuscript})
  assert.equal((await f.complete(id)).source,d.text.story)
  assert.equal(plans,1)
})

test('故事缺口在重写插画和重启后仍保留，试画和生成均须先处理，确认原文只对该版有效',async t=>{
  let plans=0
  const images=[]
  const addition='雨伞回到了主人的手里。'
  const f=await fixture(t,async(url,key,body)=>{
    if(url.pathname.endsWith('/responses')){
      if(++plans===1)return reply({output_text:JSON.stringify({opening:'雨伞',ending:{reason:'后来谁捡到了伞？',addition},
        pages:[{end:1,prompt:'小雨伞'}]})})
      return reply({output_text:JSON.stringify({pages:[{num:1,prompt:'画一把黄伞'}]})})
    }
    images.push(body)
    return reply(picture)
  })
  const d=sample((await f.api('configure',writer)).id)
  const provider=(await f.api('configure',config)).id
  await f.api('manuscripts/start',d)
  const original=await done(f,d.id)
  assert.equal(plans,1)
  assert.equal(original.plan.book.source,d.text.story)
  assert.equal(original.plan.book.storyNotes[0].addition,addition)
  const home=await f.api('home')
  assert.equal(home.manuscripts[0].storyIssues,1)
  assert(!JSON.stringify(home).includes(addition))
  const prior={id:d.id,revision:original.task.revision}
  await f.api('manuscripts/start',{...d,...prior,rewrite:true})
  await done(f,d.id)
  await f.restart()
  const {task,plan}=await open(f,d.id)
  assert.equal(task.state,'ready')
  assert.deepEqual(plan.book.storyNotes,original.plan.book.storyNotes)
  const ref={id:d.id,revision:task.revision}
  const body={...d.text,size:d.choice.size,provider,draw:true,count:1,outline:plan.book.outline,
    edits:plan.edits,manuscript:ref,storyNotes:[]}
  await assert.rejects(f.api('create',body),/检查故事/)
  await assert.rejects(f.api('manuscripts/trial',{...ref,num:1,choice:{...d.choice,provider}}),/检查故事/)
  await assert.rejects(f.api('manuscripts/confirm-story',prior),/更新/)
  assert.equal(images.length,0)
  const accepted=await f.api('manuscripts/confirm-story',ref)
  assert.equal(accepted.revision,ref.revision+1)
  assert.deepEqual(accepted.plan.book.storyNotes,[])
  assert.equal(accepted.plan.book.source,d.text.story)
  assert.equal((await f.api('home')).manuscripts[0].storyIssues,0)
  await assert.rejects(f.api('create',body),/书稿已变化/)
  body.manuscript={id:d.id,revision:accepted.revision}
  await assert.rejects(f.api('create',{...body,story:'雨伞挂在树梢上。'}),/重新分镜/)
  await assert.rejects(f.api('create',{...body,outline:{pages:[{end:2,prompt:'旧'}]}}),/重新分镜/)
  const {id}=await f.api('create',body)
  await f.complete(id)
  assert.equal(plans,2)
  assert.equal(images.length,1)
  assert(!images[0].includes(addition))
  assert(images[0].includes('画一把黄伞'))
})

test('批量删除时一并处理书稿关联，已结束的书稿不能重交生成',async t=>{
  const f=await fixture(t,async()=>result('小兔捧着花'))
  const {id:textProvider}=await f.api('configure',writer)
  const books=[],ids=[]
  for(const title of ['花园','草坡']){
    const d=sample(textProvider,title)
    await f.api('manuscripts/start',d)
    const {task,plan}=await done(f,d.id)
    const body={...d.text,outline:plan.book.outline,manuscript:{id:d.id,revision:task.revision}}
    const {id}=await f.api('create',body)
    books.push(body)
    ids.push(id)
  }
  assert.equal((await f.api('books/remove-batch',{ids})).count,2)
  await f.restart()
  const home=await f.api('home')
  assert.deepEqual([home.shelf,home.manuscripts],[[],[]])
  for(const book of books)await assert.rejects(f.api('create',book),/先确认书稿/)
  assert.equal(f.db.prepare('PRAGMA foreign_key_check').all().length,0)
})

test('参考图自动存入当前书稿，重启可取回，冲突与无效图片不覆盖',async t=>{
  let calls=0
  const f=await fixture(t,async()=>{calls++;return result('小鹿')})
  const d=sample((await f.api('configure',writer)).id)
  await f.api('manuscripts/start',d)
  const {task,plan}=await done(f,d.id)
  const data={id:d.id,revision:task.revision,reference:'data:image/png;base64,'+pixel}
  const update=changes=>f.api('manuscripts/reference',{...data,...changes})
  await assert.rejects(update({reference:'bad'}),/参考图/)
  await assert.rejects(update({reference:undefined}),/参考图/)
  const next=await update({})
  await f.restart()
  await assert.rejects(update({reference:null}),/更新/)
  const saved=await open(f,d.id)
  assert.equal(saved.reference,data.reference)
  assert.deepEqual(saved.plan,plan)
  await update({...next,reference:null})
  assert.equal((await open(f,d.id)).reference,undefined)
  assert.equal(calls,1)
})

test('意外退出留下的排队和发送记录只恢复书稿，绝不重试',async t=>{
  let calls=0
  const f=await fixture(t,async()=>{calls++;return result('文稿')})
  const d=sample((await f.api('configure',writer)).id)
  for(const state of ['running','queued']){
    const id=randomUUID()
    f.db.prepare('INSERT INTO manuscripts(id,title,revision,state,created,input) VALUES(?,?,?,?,?,?)')
      .run(id,d.text.title,1,state,Date.now(),JSON.stringify(d))
    await f.restart()
    const record=await open(f,id)
    assert.equal(record.task.state,'failed')
    assert.match(record.error,state==='running'?/核对/:/尚未发送/)
    assert.equal(record.text.story,d.text.story)
  }
  assert.equal(calls,0)
})

test('固定正文页数可用自然长短的场景，翻页点只在主动锁定后约束，跨页保存和生成都核对数量',async t=>{
  let calls=0
  const f=await fixture(t,async(url,key,body)=>{
    const request=JSON.parse(body).input
    calls++
    assert.match(request,/恰好返回 2 个分镜/)
    assert.doesNotMatch(request,/页数由情节决定|每页约|建议的 end/)
    assert.match(request,/书脊/)
    if(calls>1)assert.match(request,/锁定分页/)
    return reply({output_text:JSON.stringify({opening:'风停了',ending:'小船到岸了',cast:{},
      pages:[{end:1,roles:[],scene:'平静的湖面'},{end:4,link:'一束光穿过云层',roles:[],scene:'湖边的小船'}]})})
  })
  const {id}=await f.api('configure',writer)
  const d=sample(id)
  Object.assign(d.text,{story:'风停了。一束光穿过云层。彩虹架起了桥。小船到岸了。',targetPages:4,layout:'float'})
  d.choice.format={kind:'print',width:148,height:210,bleed:3,spread:true}
  await assert.rejects(f.api('manuscripts/start',{...d,text:{...d.text,targetPages:3}}),/偶数/)
  await assert.rejects(f.api('manuscripts/start',{...d,text:{...d.text,targetPages:12}}),/最多/)
  assert.equal(calls,0)
  await f.api('manuscripts/start',d)
  const first=await done(f,d.id)
  assert.equal(first.task.state,'ready')
  assert.equal(first.plan.book.pages[0].text,'风停了。')
  assert.match(first.plan.book.pages[0].prompt,/书脊/)
  assert.equal(first.plan.book.pages.map(p=>p.text).join(''),d.text.story)
  const changed={...d,text:{...d.text,pageEnds:[2,4]},revision:1}
  await f.api('manuscripts/start',changed)
  const failed=await done(f,d.id)
  assert.equal(failed.task.state,'failed')
  assert.match(failed.error,/锁定/)
  assert.equal(failed.plan.book.pages[0].text,'风停了。')
  await f.api('manuscripts/start',{...d,text:{...d.text,pageEnds:[1,4]},revision:2})
  await done(f,d.id)
  await f.restart()
  const restored=await open(f,d.id)
  assert.deepEqual(restored.text.pageEnds,[1,4])
  assert.equal(restored.text.targetPages,4)
  const input={...restored.text,...restored.choice,provider:undefined,manuscript:{id:d.id,revision:3},outline:restored.plan.book.outline}
  await assert.rejects(f.api('create',{...input,targetPages:6}),/分页要求/)
  const book=await f.api('create',input)
  assert.equal((await f.api('book/'+book.id)).book.format.spread,true)
  assert.equal(calls,3)
})

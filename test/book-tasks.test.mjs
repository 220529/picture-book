import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture,story,config,picture,pixel,reply,reviewed} from './fixture.mjs'
import {taskBooks,prepareRetries,submitRetries,taskResults,taskLabel,retryPlan} from '../frontend/src/features/bookTasks.ts'
import {shelfStatus} from '../frontend/src/shared/options.ts'
import {shelfPurpose} from '../frontend/src/shared/artPreferences.ts'
import {formatDuration,clockTime,subscribeClock} from '../frontend/src/shared/elapsed.ts'

test('任务用时统一按整秒显示，分钟补零，完成耗时先舍入再进位',()=>{
  assert.equal(formatDuration(-.1),'0 秒')
  assert.equal(formatDuration(59.999),'59 秒')
  assert.equal(formatDuration(60),'1 分 00 秒')
  assert.equal(formatDuration(66.3),'1 分 06 秒')
  assert.equal(formatDuration(3723),'1 小时 02 分 03 秒')
  assert.equal(formatDuration(59.99,1),'1 分 00 秒')
  assert.equal(formatDuration(66.27,2),'1 分 06.27 秒')
  assert.equal(formatDuration(NaN),'—')
})

test('并行任务共用一个时钟，隐藏暂停，切回按实际时间校准，最后一项结束后停止',t=>{
  const timers=new Set()
  let now=59000
  t.mock.method(Date,'now',()=>now)
  globalThis.document=Object.assign(new EventTarget(),{hidden:false})
  globalThis.window={
    setInterval(fn,delay){assert.equal(delay,1000);timers.add(fn);return fn},
    clearInterval(fn){timers.delete(fn)}
  }
  const first=[],second=[]
  const leave=subscribeClock(()=>first.push(clockTime()))
  const close=subscribeClock(()=>second.push(clockTime()))
  t.after(()=>{leave();close();delete globalThis.window;delete globalThis.document})
  assert.equal(timers.size,1)
  now+=1000
  for(const tick of timers)tick()
  assert.deepEqual(first,[59000,60000])
  assert.deepEqual(second,[60000])
  document.hidden=true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(timers.size,0)
  now+=6000
  document.hidden=false
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(first.at(-1),66000)
  assert.equal(second.at(-1),66000)
  leave()
  assert.equal(timers.size,1)
  close()
  assert.equal(timers.size,0)
  assert.equal(clockTime(),undefined)
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(timers.size,0)
})

test('待续画和异常绘本进入待办，未开始的草稿、绘制中、已完成的书不混入',()=>{
  const entry={total:2,ready:0,taskState:null,errors:0,reviewCount:0,exportPending:0}
  const shelf=[
    {...entry,id:'draft'}, {...entry,id:'partial',ready:1}, {...entry,id:'active',taskState:'running'},
    {...entry,id:'stopped',taskState:'stopped'}, {...entry,id:'failed',taskState:'failed'},
    {...entry,id:'interrupted',taskState:'interrupted'}, {...entry,id:'export',exportPending:1},
    {...entry,id:'review',ready:2,reviewCount:1}, {...entry,id:'finished',ready:2,taskState:'completed'},
    {...entry,id:'kept',ready:2,taskState:'failed'}
  ]
  const {issues,recent}=taskBooks({shelf,jobs:[{id:'active'}]})
  assert.deepEqual(issues.map(b=>b.id),['partial','stopped','failed','interrupted','export','review'])
  assert.deepEqual(recent.map(b=>b.id),['draft','finished','kept'])
  assert.equal(shelfStatus(recent[0]).state,'草稿')
})

test('正常分镜无需检查提示词，初次绘制、续画和失败重试按实际状态区分',()=>{
  const ready={state:'ready',pages:13}
  assert.equal(taskLabel(ready),'分镜完成 · 13 页')
  assert.equal(taskLabel({...ready,format:{spread:true}}),'分镜完成 · 13 幅跨页 · 26 页正文')
  assert.match(taskLabel({...ready,storyIssues:1}),/1 处待检查/)
  const draft={book:{pages:[{num:1},{num:2}]},reviews:[]}
  assert.equal(retryPlan(draft).label,'开始绘制 · 2 幅')
  assert.equal(retryPlan({...draft,task:{state:'stopped'}}).label,'继续绘制 · 2 幅')
  draft.book.pages[0].image='1.png'
  assert.equal(retryPlan(draft).label,'继续绘制 · 1 幅')
  assert.equal(retryPlan({...draft,reviews:[{num:1,job:1}]}).label,'一键重试')
  draft.book.pages[1].error='错误'
  assert.equal(retryPlan(draft).label,'一键重试')
})

test('一键重试同时补齐结果不明和明确失败的缺页，沿用各自设置、参考图和任务编号',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(url.pathname)
    if(calls.length===2)return reply({},502)
    if(calls.length===3)return reply({},403)
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id:partial}=await f.api('create',{...story,provider,title:'猴子捞月',reference:'data:image/png;base64,'+pixel})
  await f.api('draw',{id:partial,page:1,useReference:true})
  const first=(await f.complete(partial)).pages[0].image
  const {id:mixed}=await f.api('create',{...story,provider,size:'1152x2048',model:'other-image'})
  await f.api('draw',{id:mixed,page:1})
  await f.complete(mixed)
  await f.api('draw',{id:mixed,page:2})
  await f.complete(mixed)
  await f.api('create',{...story,provider,title:'尚未开始'})

  const data=await f.api('home')
  const {issues,recent}=taskBooks(data)
  assert.deepEqual(recent.map(b=>b.title),['尚未开始'])
  assert.equal((await prepareRetries(recent,data,f.api)).items.length,0)
  const entry=issues.find(b=>b.id===partial)
  assert.equal(entry.taskState,'completed')
  assert.equal(shelfStatus(entry).state,'待续画')
  const {items,skipped}=await prepareRetries(issues,data,f.api)
  assert.deepEqual(skipped,[])
  assert.deepEqual(items.map(({input,count})=>[input.id,count,input.useReference]),[[mixed,2,false],[partial,1,true]])
  assert.deepEqual(items[0].input.retryReviews.map(r=>r.num),[1])
  assert.equal(calls.length,3)
  assert.deepEqual(await submitRetries(items,f.api),{submitted:2,failed:[]})
  const resumed=await f.complete(partial)
  assert.equal(resumed.pages[0].image,first)
  assert(resumed.pages[1].image)
  await f.complete(mixed)
  const detail=await f.api('book/'+mixed)
  assert.deepEqual(detail.reviews,[])
  assert(detail.book.pages[0].image)
  assert.equal(detail.book.pages[1].model,'other-image')
  assert.equal(detail.drawing.size,'1152x2048')
  assert.deepEqual(calls.slice(3),['/v1/images/generations','/v1/images/generations','/v1/images/edits'])
  const next=await f.api('home')
  const {issues:remaining}=taskBooks(next)
  assert.deepEqual(remaining,[])
  assert.equal((await prepareRetries(remaining,next,f.api)).items.length,0)
  assert.equal((await submitRetries(items,f.api)).submitted,0)
  assert.equal(calls.length,6)
})

test('仅剩两页结果不明时，一次确认只请求这两页，过期、漏页或重复确认无效',async t=>{
  let calls=0
  const f=await fixture(t,async()=>{
    calls++
    if(calls===3||calls===13)throw Error('模拟中断')
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',{...config,limit:15})
  const input=reviewed(Array.from({length:15},(_,i)=>'小船来到第'+(i+1)+'站。').join('\n\n'))
  const {id}=await f.api('create',{...input,draw:true,provider,concurrency:15,count:15})
  const before=await f.complete(id)
  const data=await f.api('home')
  const {items}=await prepareRetries(taskBooks(data).issues,data,f.api)
  const [{input:retry,count}]=items
  assert.equal(count,2)
  assert.deepEqual(retry.retryReviews.map(r=>r.num),[3,13])
  const [a,b]=retry.retryReviews
  for(const change of [{after:undefined},{page:3},{redrawAll:true},{retryReviews:[a]},
    {retryReviews:[a,a]},{retryReviews:[a,{...b,job:b.job+1}]},{retryReviews:[a,{...b,num:14}]}])
    await assert.rejects(f.api('draw',{...retry,...change}),/核对|刷新/)
  assert.equal(calls,15)
  assert.deepEqual(await submitRetries(items,f.api),{submitted:1,failed:[]})
  const after=await f.complete(id)
  assert(after.pages.every(p=>p.image))
  assert.deepEqual(after.pages.filter((p,i)=>p.image!==before.pages[i].image).map(p=>p.num),[3,13])
  assert.deepEqual((await f.api('book/'+id)).reviews,[])
  await assert.rejects(f.api('draw',retry),/已有更新/)
  assert.equal(calls,17)
})

test('一键重试包含待核对的重画和其他缺页，某本状态变化时仍提交其余绘本',async t=>{
  let calls=0
  const f=await fixture(t,async()=>++calls===2?reply({},502):reply(picture))
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...story,provider})
  await f.api('draw',{id,page:1})
  const old=(await f.complete(id)).pages[0].image
  await f.api('draw',{id,page:1})
  await f.complete(id)
  const {id:changed}=await f.api('create',{...story,provider,title:'另一册'})
  await f.api('draw',{id:changed,page:1})
  await f.complete(changed)
  const data=await f.api('home')
  const {items}=await prepareRetries(taskBooks(data).issues,data,f.api)
  assert.deepEqual(items.map(item=>item.count),[1,2])
  const retry=items[1].input
  assert.deepEqual(items[1].replace,[1])
  assert.deepEqual(retry.retryPages,[1,2])
  assert.deepEqual(retry.retryReviews.map(r=>r.num),[1])
  for(const change of [{retryPages:[2]},{retryPages:[1,1]},{retryReviews:undefined},{after:undefined}]){
    await assert.rejects(f.api('draw',{...retry,...change}),/核对/)
  }
  await f.api('draw',{id:changed})
  await f.complete(changed)
  const result=await submitRetries(items,f.api)
  assert.equal(result.submitted,1)
  assert.match(result.failed[0],/另一册.*已有更新/)
  const book=await f.complete(id)
  assert.notEqual(book.pages[0].image,old)
  assert(book.pages[1].image)
  assert.equal(calls,6)
})

test('全书有图也可重试失败的重画，单并发遇到错误仍尝试其余页，成功页跳过',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,raw)=>{
    calls.push(JSON.parse(raw).prompt)
    if(calls.length===4||calls.length===6)return reply({},403)
    if(calls.length===5)return reply({},502)
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed('一。\n\n二。\n\n三。'),provider,draw:true,count:3,concurrency:1,automatic:false})
  const old=await f.complete(id)
  for(const page of [1,3]){
    await f.api('draw',{id,page})
    await f.complete(id)
  }
  async function planned(){
    const data=await f.api('home')
    assert.equal(data.shelf[0].ready,3)
    assert.ok(data.shelf[0].lastDrawn)
    return (await prepareRetries(taskBooks(data).issues,data,f.api)).items
  }
  const items=await planned()
  assert.deepEqual(items[0].replace,[1,3])
  assert.deepEqual(items[0].input.retryReviews.map(r=>r.num),[3])
  await assert.rejects(f.api('draw',{...items[0].input,retryPages:[1,2,3]}),/核对/)
  assert.equal((await submitRetries(items,f.api)).submitted,1)
  const after=await f.complete(id)
  assert.deepEqual(calls.slice(5),['测试分镜 1','测试分镜 3'])
  assert.equal(after.pages[0].image,old.pages[0].image)
  assert.equal(after.pages[1].image,old.pages[1].image)
  assert.notEqual(after.pages[2].image,old.pages[2].image)
  assert.equal((await f.api('book/'+id)).task.state,'failed')
  const last=await planned()
  assert.deepEqual(last[0].input.retryPages,[1])
  await submitRetries(last,f.api)
  await f.complete(id)
  assert.deepEqual(await planned(),[])
})

test('上次结果已经保留原图，即使任务编号未变也拒绝旧确认',async t=>{
  let n=0
  const f=await fixture(t,async()=>++n===2?reply({},502):reply(picture))
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...story,provider})
  for(let i=0;i<2;i++){await f.api('draw',{id,page:1});await f.complete(id)}
  const data=await f.api('home')
  const {items}=await prepareRetries(taskBooks(data).issues,data,f.api)
  await f.api('keep',{id,page:1,reviewJob:items[0].input.retryReviews[0].job})
  await assert.rejects(f.api('draw',items[0].input),/核对/)
  assert.equal(n,2)
})

test('用途独立于生图尺寸，未指定用途只显示画幅',()=>{
  assert.equal(shelfPurpose('1152x2048').label,'竖版 9∶16')
  assert.equal(shelfPurpose('1536x1024').label,'横版 3∶2')
  assert.equal(shelfPurpose('1024x1024').label,'方形 1∶1')
  for(const size of [undefined,'auto'])assert.equal(shelfPurpose(size).name,'默认画幅')
  assert.equal(shelfPurpose('1024x1024',{kind:'print',width:210,height:210,bleed:3}).label,'纸质印刷 · 210 × 210 mm')
  assert.equal(shelfPurpose('1024x1024',{kind:'custom',width:1200,height:1200}).label,'自定义 · 1200 × 1200 px')
  assert.equal(shelfPurpose('1024x1536',{kind:'video',width:1080,height:1920}).label,'竖屏短视频 · 9∶16')
})

test('站内提醒只在任务完成或需要核对时出现，重复轮询、初次加载和移除不提醒',()=>{
  const before={shelf:[],jobs:[{id:'a'},{id:'b'},{id:'gone'}],manuscripts:[{id:'c',state:'running'},{id:'d',state:'queued'}]}
  const after={jobs:[],shelf:[{id:'a',ready:2,total:2},{id:'b',reviewCount:1}],
    manuscripts:[{id:'c',state:'ready',pages:4},{id:'d',state:'failed'}]}
  assert.deepEqual(taskResults(undefined,after),[])
  assert.deepEqual(taskResults(before,before),[])
  assert.deepEqual(taskResults(before,after).map(r=>[r.href,r.warning]),[
    ['#new/c',false],['#new/d',true],['#book/a',false],['#book/b',true]
  ])
  assert.deepEqual(taskResults(after,after),[])
})

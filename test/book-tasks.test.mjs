import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture,story,config,picture,pixel,reply,reviewed} from './fixture.mjs'
import {taskBooks,prepareRetries,submitRetries,taskResults} from '../frontend/src/features/bookTasks.ts'
import {shelfStatus} from '../frontend/src/shared/options.ts'
import {shelfPurpose} from '../frontend/src/shared/artPreferences.ts'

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
  assert.deepEqual(recent.map(b=>b.id),['finished','kept'])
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
  assert.equal(recent.length,0)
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

test('重画待核对的原图不抵扣其他缺页，某本状态变化时仍提交其余绘本',async t=>{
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
  assert.deepEqual(items.map(item=>item.count),[1,1])
  await f.api('draw',{id:changed})
  await f.complete(changed)
  const result=await submitRetries(items,f.api)
  assert.equal(result.submitted,1)
  assert.match(result.failed[0],/另一册.*已有更新/)
  const book=await f.complete(id)
  assert.equal(book.pages[0].image,old)
  assert(book.pages[1].image)
  assert.equal(calls,5)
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

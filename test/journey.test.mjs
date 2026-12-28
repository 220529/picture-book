import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {designing,taskResults} from '../frontend/src/features/bookTasks.ts'
import {pageStages} from '../backend/continuity.mjs'
import {suggestPlan,prepareBook,rewriteBook,rewritePage} from '../backend/planning.mjs'
import {sceneKey,sceneSources,splitScene} from '../shared/scene.ts'
import {fixture,config,reply,reviewed,picture} from './fixture.mjs'

// 合成稿的第 4、8 幅从同一石头回拍，第 9 幅转身远望。用不同角色检验规则不依赖书名。
const moments=[
  '小鹿和小熊约好去远山的风车下。',
  '两人站到白线后面。',
  '小鹿一下子冲过白线。',
  '小鹿回头望见小熊还在远处便靠着石头睡着了。',
  '小熊慢慢翻过了第一道坡。',
  '小熊走了好久才经过睡着的小鹿。',
  '小熊离风车越来越近。',
  '小鹿醒来转头看向来路。',
  '小鹿向前一望发现小熊已经快到风车了。',
  '小熊摸到了风车的木门。'
]
const input={title:'去山那边',story:moments.join('\n\n'),adapt:false}
const plan={
  setting:{period:'当代乡间',wardrobe:'自然毛色',places:'青草覆盖的丘陵'},
  cast:{小鹿:'棕色斑点',小熊:'浅灰圆耳'},
  storyline:moments.map((event,i)=>({end:i+1,event})),
  routes:[{pages:[1,2,3,4,5,6,7,8,9],scale:'long',shape:'winding',path:'赭色土路沿缓坡起伏，去程先左弯再右弯。'}],
  views:[
    {pages:[1,2,3],sight:'far',space:'左弯没入坡后，两道坡外只露出风车叶尖。'},
    {pages:[4,8],sight:'back',space:'从白石旁回拍，来路在画面右侧绕出山坡。'},
    {pages:[5],sight:'hidden',space:'低机位，眼前土坡挡住远方。'},
    {pages:[6],sight:'hidden',space:'白石前侧，路绕到矮丛背后。'},
    {pages:[7],sight:'near',space:'下坡处可以看清风车的红瓦屋顶。'},
    {pages:[9],sight:'far',space:'白石处向前远眺，坡口远处看见风车。'},
    {pages:[10],sight:'here',space:'木门下方露出深褐色木纹。'}
  ],
  states:[{pages:[2,3],detail:'白线横跨路面。'},{pages:[4],detail:'树影在白石左边。'},
    {pages:[6],detail:'树影移到白石中间。'},{pages:[8,9],detail:'树影移到白石右边。'}],
  pages:moments.map((scene,i)=>({num:i+1,reading:null,roles:scene.includes('小鹿')?['小鹿']:['小熊'],
    motion:({2:'ready',3:'start',5:'forward',6:'forward',7:'forward'})[i+1],scene}))
}

test('跨坡行程按机位展开，回拍、遮挡与抵达分开，休息前后复用首图并更新树影',async()=>{
  let calls=0
  const complete=async request=>{
    calls++
    for(const hint of ['速度、领先距离、中途停留','长途自然小径','百米直道保持直路','视线通道','树影','脚下这段路','ready 和 start 共用一条 view','两侧路沿'])assert(request.includes(hint))
    assert.doesNotMatch(request,/全程保持直路|朝道路消失点|同一条前进线上/)
    return JSON.stringify(plan)
  }
  const preview=await suggestPlan(input,complete)
  assert.equal(calls,1)
  const confirmed={...input,outline:preview.outline}
  const pages=prepareBook(confirmed).pages
  const rows=pages.map(page=>splitScene(page.prompt))
  assert.equal(rows.length,10)
  assert.equal(new Set(rows.slice(0,9).map(row=>row.path)).size,1)
  assert.match(rows[0].path,/长途.*蜿蜒.*左弯再右弯/)
  assert.match(rows[1].sight,/远望.*转入遮挡后消失.*同一条路/)
  assert.doesNotMatch(rows[6].sight,/转入遮挡后消失/)
  assert.match(rows[2].details.join(''),/背向起跑线.*第一段路/)
  for(const n of [4,5,6,8])assert.doesNotMatch(pages[n-1].prompt,/风车|木门|白线/)
  assert.match(rows[3].sight,/回望/)
  assert.match(rows[5].sight,/遮挡/)
  assert.match(rows[6].sight,/前方已近/)
  assert.match(rows[8].sight,/远望/)
  assert.match(rows[9].sight,/机位在目的地/)
  assert.equal(rows[9].path,undefined)
  assert.deepEqual([...sceneSources(pages)],[[3,2],[8,4]])
  assert.deepEqual(rows[3].details,['树影在白石左边。'])
  assert.deepEqual(rows[7].details,['树影移到白石右边。'])
  const rewritten=await rewriteBook(confirmed,complete)
  assert.deepEqual(rewritten.edits.map(e=>splitScene(e.prompt).fixed),rows.map(row=>row.fixed))
  const edited=await rewritePage({...pages[5],next:pages[6]},async request=>{
    const data=JSON.parse(request.split('\n').at(-1))
    assert.match(data.stage,/遮挡/)
    assert.doesNotMatch(data.stage,/风车/)
    return '  【视野】伪造的近景\n【路线】错误路形\n小熊轻轻迈步。'
  })
  assert.equal(splitScene(edited.prompt).fixed,splitScene(pages[5].prompt).fixed)
  assert.doesNotMatch(edited.prompt,/伪造|错误路形/)
})

test('连续起步沿用预备时的机位、路沿与第一弯，保留各自动作，回拍和换路不强行合并',()=>{
  const ready='从后方略俯拍，左右两侧路沿从底边入画，第一弯在左侧矮篱后。'
  const other='右侧高坡，路从右边入画。'
  const sequence={
    pages:[{}, {motion:'ready'}, {motion:'start'}, {motion:'forward'}],
    routes:[{pages:[1,2,3,4],shape:'winding',path:'土路向左弯。'}],
    views:[{pages:[1,2],space:ready,sight:'far'},{pages:[3,4],space:other,sight:'far'}],
    states:[{pages:[2,3],detail:'白线一端紧挨灰石。'},{pages:[3],detail:'尘土飞起。'}]
  }
  const stages=pageStages(sequence)
  const [a,b,c,d]=stages.map(splitScene)
  assert.equal(b.layout,c.layout)
  assert.match(c.layout,/第一弯在左侧.*两端分别止于近处左右路沿/)
  assert.equal(a.layout,ready)
  assert.equal(d.layout,other)
  assert.doesNotMatch(stages[0]+stages[3],/白线|起跑线|尘土/)
  assert.match(stages[1],/白线.*灰石/)
  assert.doesNotMatch(stages[1],/尘土|已跨过/)
  assert.match(stages[2],/尘土飞起/)
  assert.doesNotMatch(stages[2],/并排等|右侧高坡/)
  assert.deepEqual([...sceneSources(stages.map((prompt,i)=>({num:i+1,prompt})))],[[3,2]])
  for(const change of [
    {views:[sequence.views[0],{...sequence.views[1],sight:'back'}]},
    {routes:[{pages:[1,2],path:'旧路'},{pages:[3,4],path:'新路'}]},
  ])assert.equal(splitScene(pageStages({...sequence,...change})[2]).layout,other)
})

test('明确的百米直道、笔直长路、无行程室内场景与旧提示词互不套用',()=>{
  const single={pages:[{}],views:[{pages:[1],space:'草地'}],states:[]}
  const straight=scale=>pageStages({...single,views:[{...single.views[0],sight:'far'}],
    routes:[{pages:[1],scale,shape:'straight',path:'两条平行的边线。'}]})[0]
  assert.match(straight('short'),/短程.*保持直路/)
  assert.match(straight('long'),/长途.*纵深.*保持直路/)
  assert.doesNotMatch(straight('long')+straight('short'),/蜿蜒|山坡|弧段|转入遮挡/)
  const [room]=pageStages({...single,routes:[],views:[{pages:[1],space:'餐桌居中',sight:null}]})
  for(const prompt of [room,'旧版的生日蛋糕']){
    assert.equal(splitScene(prompt).path,undefined)
    assert.equal(splitScene(prompt).sight,undefined)
  }
  assert.equal(splitScene('【路线】一条旧路\n【场景布局】草地').path,'一条旧路')
  const opposite=['far','back'].map((sight,i)=>({num:i+1,prompt:pageStages({...single,views:[{...single.views[0],sight}]})[0]}))
  assert.equal(sceneSources(opposite).size,0)
  const [reverse]=pageStages({...single,pages:[{motion:'forward'}],views:[{...single.views[0],sight:'back'}]})
  assert.match(reverse,/顺着路面.*面向镜头/)
  assert.doesNotMatch(reverse,/背面或侧背/)
  for(const bad of [{scale:'extra'},{shape:'constructor'},{scale:1}]){
    assert.throws(()=>pageStages({...single,routes:[{pages:[1],path:'山路',...bad}]}),/场景布局/)
  }
  assert.throws(()=>pageStages({...single,views:[{pages:[1],space:'草地',sight:'wrong'}]}),/场景布局/)
})

test('从详情留空重新设计只请求一次文本，自动规划视野并用于单幅试绘',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,raw)=>{
    const request=JSON.parse(raw)
    calls.push(request)
    if(!url.pathname.endsWith('responses'))return reply(picture)
    assert.match(request.input,/长途自然小径/)
    assert.equal(JSON.parse(request.input.split('\n').at(-1)).design,'')
    return reply({output_text:JSON.stringify(plan)})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed(input.story),provider})
  const next=await f.api('books/restyle',{id,textProvider,design:''})
  const {book}=await f.api('book/'+next.id)
  assert.equal(book.pages.length,10)
  assert(book.pages.every(page=>splitScene(page.prompt).sight))
  assert.equal(calls.length,1)
  const original=(await f.api('book/'+id)).book
  assert(original.pages.every(p=>!splitScene(p.prompt).sight&&!splitScene(p.prompt).path))
  await f.api('draw',{id:next.id,page:6})
  await f.complete(next.id)
  assert.equal(calls.length,2)
  assert.equal(calls[1].prompt,book.pages[5].prompt)
  assert.match(calls[1].prompt,/【视野】.*遮挡/)
  assert.doesNotMatch(calls[1].prompt,/风车/)
})

test('明确选择设计并绘制才连续生成新版，过期、重复或错误数量均不请求模型',async t=>{
  const calls=[]
  let broken=true
  const f=await fixture(t,async(url,key,raw)=>{
    calls.push(url.pathname)
    if(url.pathname.endsWith('responses'))return reply({output_text:JSON.stringify(broken?{pages:[]}:plan)})
    assert.match(JSON.parse(raw).prompt,/【视野】/)
    return reply(picture)
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed(input.story),provider,quality:'medium'})
  const before=await f.api('book/'+id)
  const render={latest:id,count:10,provider,model:config.model,quality:'medium'}
  const run=(patch={})=>f.api('books/restyle',{id,design:'',textProvider,render:{...render,...patch}})
  for(const invalid of [{count:11},{provider:'其他'},{model:'其他'},{quality:'high'},{latest:'旧版本'}]){
    await assert.rejects(run(invalid),/变化/)
  }
  assert.equal(calls.length,0)
  await assert.rejects(run(),/页数/)
  assert.deepEqual(calls,['/v1/responses'])
  assert.equal((await f.api('book/'+id)).editions.length,1)
  broken=false
  const next=await run()
  assert.equal(next.started,true)
  await assert.rejects(run(),/变化/)
  const book=await f.complete(next.id)
  assert.equal(book.pages.filter(p=>p.image).length,10)
  assert.deepEqual(book.pages.map(p=>p.text),before.book.pages.map(p=>p.text))
  assert.deepEqual((await f.api('book/'+id)).book,before.book)
  assert.deepEqual(calls.slice(1),['/v1/responses',...Array(10).fill('/v1/images/generations')])
})

async function waitForDesign(f,match){
  for(let i=0;i<100;i++){
    const home=await f.api('home')
    if(match(home.designs[0]))return home
    await delay(10)
  }
  assert.fail('设计进度未更新')
}

test('设计回执先于模型响应，刷新或重复提交不重发，后台完成后自动绘制新版',async t=>{
  const gate=Promise.withResolvers()
  const calls=[]
  const f=await fixture(t,async url=>{
    calls.push(url.pathname)
    if(!url.pathname.endsWith('responses'))return reply(picture)
    await gate.promise
    return reply({output_text:JSON.stringify(plan)})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed(input.story),provider})
  const request=crypto.randomUUID()
  const body={id,latest:id,request,textProvider,design:'合成画面要求',render:{latest:id,count:10,provider,model:config.model}}
  const start=()=>f.api('books/start-design',body)
  const safety=setTimeout(()=>gate.resolve(),3000)
  let running
  try{
    assert.deepEqual(await start(),{id:request})
    running=await f.api('home')
    const [task]=running.designs
    assert.equal(task.id,request)
    assert(designing(task)&&task.draw)
    assert.deepEqual(Object.keys(task).sort(),['draw','error','id','result','retrying','source','started'])
    assert.deepEqual(await start(),{id:request})
    await assert.rejects(f.api('books/start-design',{...body,request:crypto.randomUUID()}),/正在设计/)
    await assert.rejects(f.api('books/remove',{id,ids:[id]}),/尚未完成/)
    await assert.rejects(f.api('remove',{id:provider}),/新版设计/)
    await assert.rejects(f.api('configure',{id:provider,...config}),/新版设计/)
    assert.deepEqual((await f.api('home')).designs,running.designs)
    assert.equal(calls.length,1)
  }finally{clearTimeout(safety);gate.resolve()}
  const done=await waitForDesign(f,d=>d.result)
  const target=done.designs[0].result
  assert.notEqual(target,id)
  const notices=taskResults(running,done)
  assert.equal(notices[0].href,'#book/'+target)
  assert.equal(notices[0].warning,false)
  assert.deepEqual(taskResults(done,done),[])
  assert.equal((await f.complete(target)).pages.filter(p=>p.image).length,10)
  assert.equal((await f.api('book/'+id)).task,undefined)
  await f.restart()
  assert.deepEqual(await start(),{id:request})
  assert.equal((await f.api('home')).designs[0].result,target)
  assert.deepEqual(calls,['/v1/responses',...Array(10).fill('/v1/images/generations')])
})

test('设计并绘制沿用记住的同景偏好，起步仅使用新版预备图',async t=>{
  const edits=[]
  const f=await fixture(t,async(url,key,raw)=>{
    if(url.pathname.endsWith('responses'))return reply({output_text:JSON.stringify(plan)})
    if(url.pathname.endsWith('edits'))edits.push(Buffer.from(raw).toString())
    return reply(picture)
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed(input.story),provider})
  const group=(await f.api('home')).imageProviders.find(p=>p.id===provider)
  const useScenes=sceneKey(group.sceneScope,config.model)
  const render={latest:id,count:10,provider,model:config.model,useScenes}
  await assert.rejects(f.api('books/start-design',{id,latest:id,request:crypto.randomUUID(),textProvider,design:'',
    render:{...render,useScenes:sceneKey(group.sceneScope,'other')}}),/图片服务或模型已变化/)
  assert.deepEqual((await f.api('home')).designs,[])
  await f.api('books/start-design',{id,latest:id,request:crypto.randomUUID(),textProvider,design:'',render})
  const done=await waitForDesign(f,d=>d.result)
  const next=done.designs[0].result
  const {pages}=await f.complete(next)
  assert(pages.every(p=>p.image))
  assert.equal(edits.length,2)
  assert.equal(edits.filter(body=>body.includes('已跨过横线')&&body.includes('路沿、弯折处')).length,1)
  assert.equal(edits.filter(body=>body.includes('树影移到白石右边')).length,1)
  assert.equal((await f.api('book/'+id)).task,undefined)
})

test('后台失败有原因，未绘制也不自动重试，中断提醒可以关闭',async t=>{
  let calls=0
  const f=await fixture(t,async()=>{calls++;return reply({output_text:'{}'})})
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed(input.story),provider})
  const request=crypto.randomUUID()
  const before=await f.api('home')
  const render={latest:id,count:10,provider,model:config.model}
  await f.api('books/start-design',{id,latest:id,request,textProvider,design:'',render})
  const failed=await waitForDesign(f,d=>d.error)
  assert.match(failed.designs[0].error,/页数/)
  assert.equal(taskResults(before,failed)[0].warning,true)
  assert.equal(failed.shelf.length,1)
  f.db.prepare('UPDATE edition_tasks SET error=NULL WHERE id=?').run(request)
  await f.restart()
  assert.match((await f.api('home')).designs[0].error,/中断.*未自动重发/)
  await f.api('books/dismiss-design',{id:request})
  assert.deepEqual((await f.api('home')).designs,[])
  assert.equal(calls,1)
})

test('后台只存草稿遇到明确截断可看见重试状态，不请求图片服务',async t=>{
  let calls=0
  const gate=Promise.withResolvers()
  const f=await fixture(t,async()=>{
    if(++calls===1)return reply({status:'incomplete',incomplete_details:{reason:'max_output_tokens'}})
    await gate.promise
    return reply({output_text:JSON.stringify(plan)})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id}=await f.api('create',reviewed(input.story))
  try{
    await f.api('books/start-design',{id,latest:id,request:crypto.randomUUID(),textProvider,design:''})
    const {designs:[task]}=await waitForDesign(f,d=>d.retrying)
    assert(!task.draw&&designing(task))
  }finally{gate.resolve()}
  const {designs:[finished]}=await waitForDesign(f,d=>d.result)
  assert(!finished.retrying)
  assert.equal((await f.api('book/'+finished.result)).task,undefined)
  assert.equal(calls,2)
})

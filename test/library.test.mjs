import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {readFile,writeFile,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {fixture,story,config,pixel,picture,reply,reviewed} from './fixture.mjs'
import {illustration,renderBook} from '../backend/story.mjs'
import {prepareBook} from '../backend/planning.mjs'
import {settings,parseResult} from '../backend/provider.mjs'

async function waitUntil(check){
  const deadline=Date.now()+2500
  while(!check()&&Date.now()<deadline)await delay(5)
  assert(check(),'未在时限内观察到预期请求')
}

test('按原文分页，双引号不拆开，离线书转义标题与正文',()=>{
  const p=prepareBook(story)
  assert.equal(p.pages.length,2)
  assert.equal(p.pages.map(x=>x.text).join(''),story.story)
  assert(p.pages[0].text.includes('“蝴蝶！你要去哪儿？”'))
  assert(!p.pages[0].prompt.includes('蒲公英'))
  const html=renderBook(prepareBook({title:'</title><script>1</script>',...reviewed('<img src=a onerror=x>')}))
  assert(!html.includes('<img src=a'))
  assert(!html.includes('<script>1'))
  assert.throws(()=>prepareBook({...story,story:' '}),/故事/)
})
test('中转列表为空时可回退，明确禁止地址中的凭据',()=>{
  assert.deepEqual(parseResult({data:[{id:'text-only'}]},false),{models:[]})
  assert.equal(settings(config).base,'https://studio.invalid/v1')
  for(const base of ['https://127.0.0.1/v1','http://studio.invalid','https://u@studio.invalid','https://studio.invalid/?key=test'])assert.throws(()=>settings({...config,base}))
})
test('没有分镜时禁止用本地提示词预览、全书重写、保存或发图',async t=>{
  const requests=[]
  const f=await fixture(t,async url=>{requests.push(url.pathname);return reply(picture)})
  const {id:provider}=await f.api('configure',config)
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const raw={story:story.story,provider,textProvider}
  for(const [path,args] of [['plan',{}],['rewrite',{all:true}],['create',{}],['create',{count:2,draw:true}]]){
    await assert.rejects(f.api(path,{...raw,...args}),/生成分镜/)
  }
  assert.deepEqual(requests,[])
  assert.deepEqual((await f.api('home')).shelf,[])
})
test('页数跟随情节，长稿成书并导出保留全文，截断分镜和越界输入不会生成残稿',async t=>{
  const f=await fixture(t,()=>assert.fail())
  const long=reviewed('春天来了，小兔高兴地跑进了花园。'.repeat(320))
  assert.equal(prepareBook(long).pages[0].text,long.story)
  const extended=reviewed(Array.from({length:60},(_,i)=>'第'+(i+1)+'朵花开了。').join('\n\n'))
  const {id}=await f.api('create',{...extended,title:'花园'})
  await f.restart()
  const {book:{pages},folder}=await f.api('book/'+id)
  assert.equal(pages.length,60)
  assert.equal(pages.map(p=>p.text).join(''),extended.story)
  assert.equal(await readFile(join(f.root,'books',folder,'story.txt'),'utf8'),extended.story)
  assert.throws(()=>prepareBook({...extended,outline:{pages:extended.outline.pages.slice(0,48)}}),/AI 分页/)
  assert.throws(()=>prepareBook(reviewed('春'.repeat(6000)+'。')),/6000/)
  assert.throws(()=>prepareBook(reviewed(Array(1000).fill('花。').join('\n\n'))),/分册/)
})
test('手工配置和页面增删共用 auth.json，Key 不进接口、数据库或绘本导出',async t=>{
  const sent=[]
  const f=await fixture(t,async(url,key)=>{
    sent.push([url.hostname,key])
    return reply(picture)
  })
  const data={image:{default:'main',providers:[{id:'main',...config}]}}
  await writeFile(f.file,JSON.stringify(data))
  const {id:other}=await f.api('configure',{...config,base:'https://backup.invalid',name:'备用',key:'backup-fixture'})
  const saved=JSON.parse(await readFile(f.file,'utf8'))
  assert.equal(saved.image.providers.length,2)
  assert.equal(saved.image.default,'main')
  assert.equal(saved.image.providers[1].key,'backup-fixture')
  assert.equal((await stat(f.file)).mode&0o777,0o600)
  saved.image.default='main'
  await writeFile(f.file,JSON.stringify(saved))
  const state=await f.api('home')
  assert.equal(state.imageProviders[0].id,'main')
  assert.equal(state.imageProviders.filter(p=>p.current).length,1)
  assert(!JSON.stringify(state).includes('fixture'))
  assert.equal((await f.send('/auth.json')).status,404)
  assert.deepEqual(f.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(t=>t.name),
    ['book_context','book_drawing','book_editions','book_folders','book_formats','book_references','books','draw_jobs','draw_pages','edition_tasks','manuscript_trials','manuscripts','pages','pending_exports'])
  const {id}=await f.api('create',{...story,provider:'main',count:2,draw:true})
  await f.complete(id)
  assert.deepEqual(sent,Array(2).fill(['studio.invalid',config.key]))
  for(const path of ['books.sqlite','books/花园/book.json','books/花园/index.html']){
    assert(!(await readFile(join(f.root,path))).includes(config.key))
  }
  await f.api('remove',{id:'main'})
  const updated=JSON.parse(await readFile(f.file,'utf8'))
  assert.equal(updated.image.default,other)
  assert.deepEqual(updated.image.providers.map(p=>p.id),[other])
})
test('基础地址与完整生图地址指向同一服务，保留自定义路径，避免重复拼接',async t=>{
  const sent=[]
  const f=await fixture(t,async(url,key,body)=>{
    assert.equal(key,config.key)
    sent.push(url.href)
    return reply(body?picture:{data:[]})
  })
  const base=config.base+'/relay/v1'
  const endpoint=base+'/images/generations'
  const row={...config,id:'second',base:endpoint+'/'}
  await writeFile(f.file,JSON.stringify({image:{default:row.id,providers:[{...config,id:'first'},row]}}))
  const {imageProviders}=await f.api('home')
  assert.equal(imageProviders.length,2)
  const [saved]=imageProviders
  assert.equal(saved.id,row.id)
  assert.equal(saved.base,endpoint)
  assert.equal(saved.issue,undefined)
  await f.api('models',saved)
  await f.api('test',{...saved,base})
  const {id}=await f.api('create',{...story,provider:saved.id,count:2,draw:true})
  await f.complete(id)
  await assert.rejects(f.api('models',{...saved,base:config.base+'/other/v1/images/generations'}),/Key/)
  await f.api('configure',{...saved,base})
  await f.api('models',saved)
  await f.api('test',{...config,base:config.base+'/images/generations'})
  assert.deepEqual(sent,[base+'/models',endpoint,endpoint,endpoint,base+'/models',config.base+'/images/generations'])
})
test('单组地址、模型或 Key 有误时说明字段，保留其他服务，修正时不泄露凭据',async t=>{
  const sent=[]
  const f=await fixture(t,async url=>{sent.push(url.href);return reply(picture)})
  const rows=[
    {id:'good',...config,name:''},
    {...config,id:'address',base:config.base+'/?key=do-not-echo'},
    {...config,id:'model',model:'invalid model'},
    {...config,id:'key',key:'invalid key'}
  ]
  await writeFile(f.file,JSON.stringify({image:{providers:rows,default:'address'}}))
  const state=await f.api('home')
  assert.equal(state.configError,undefined)
  assert(!JSON.stringify(state).includes('do-not-echo'))
  assert(!JSON.stringify(state).includes('invalid key'))
  const [bad,good,model,key]=state.imageProviders
  assert.equal(bad.current,1)
  assert.equal(bad.base,'')
  assert.match(bad.issue,/第 2 组.*HTTPS/)
  assert.match(model.issue,/第 3 组.*模型/)
  assert.match(key.issue,/第 4 组.*Key/)
  assert.equal(key.needsKey,true)
  assert.equal(good.model,'gpt-image-2')
  assert.equal(good.name,'studio.invalid')
  const draw=provider=>f.api('create',{...story,provider,count:2,draw:true})
  await assert.rejects(draw(bad.id),/HTTPS/)
  await assert.rejects(draw(model.id),/模型/)
  await assert.rejects(draw(key.id),/Key/)
  assert.equal(sent.length,0)
  const {id}=await draw(good.id)
  await f.complete(id)
  assert.equal(sent.length,2)
  await f.api('configure',{...good,name:'更新'})
  assert.deepEqual(JSON.parse(await readFile(f.file,'utf8')).image.providers.slice(1),rows.slice(1))
  await f.api('configure',{id:bad.id,...config})
  assert.equal((await f.api('home')).imageProviders[0].issue,undefined)
})
test('auth.json 损坏或编号重复时仍能打开书架，禁止写回或发出请求',async t=>{
  const f=await fixture(t,()=>assert.fail())
  await f.api('create',story)
  const row={...config,id:'one'}
  for(const content of ['{"key":"do-not-echo"',JSON.stringify({image:{providers:[row,row]}}),JSON.stringify({image:{providers:[row],default:'none'}})]){
    await writeFile(f.file,content)
    const state=await f.api('home')
    assert.match(state.configError,/auth.json/)
    assert(!JSON.stringify(state).includes('do-not-echo'))
    assert.equal(state.shelf.length,1)
    await assert.rejects(f.api('configure',config),/auth.json/)
    assert.equal(await readFile(f.file,'utf8'),content)
  }
})
test('删除最后一组后重启，服务列表为空，已有绘本仍可阅读',async t=>{
  const f=await fixture(t,()=>assert.fail())
  const provider=await f.api('configure',config)
  const {id}=await f.api('create',story)
  await f.api('remove',provider)
  assert.deepEqual(JSON.parse(await readFile(f.file,'utf8')),{image:{default:null,providers:[]},text:{default:null,providers:[]}})
  await f.restart()
  assert.deepEqual((await f.api('home')).imageProviders,[])
  assert.equal((await f.send('/books/'+id+'/index.html')).status,200)
  await assert.rejects(f.api('draw',{id,provider:provider.id}),/添加中转/)
})
test('多组配置、切换、重启后读取、禁止旧 Key 发往其他地址',async t=>{
  const f=await fixture(t,async(url,key)=>{
    assert.equal(url.href,'https://studio.invalid/v1/models')
    assert.equal(key,config.key)
    return reply({data:[{id:'gpt-image-2'},{id:'other'}]})
  })
  const a=await f.api('configure',config)
  const b=await f.api('configure',{...config,name:'备用',base:'https://other.invalid',key:'other'})
  await f.restart()
  const state=await f.api('home')
  assert.equal(state.imageProviders.length,2)
  assert.equal(state.imageProviders[0].id,a.id)
  await f.api('default',b)
  assert.equal((await f.api('home')).imageProviders[0].id,b.id)
  assert(!JSON.stringify(state).includes(config.key))
  assert(!(await readFile(join(f.root,'books.sqlite'))).includes(config.key))
  const input={...a,base:config.base,key:'',model:'my-image'}
  assert.deepEqual((await f.api('models',input)).models,['gpt-image-2'])
  await assert.rejects(f.api('models',{...input,base:'https://another.invalid'}),/Key/)
  await f.api('configure',input)
  assert.equal((await f.api('home')).imageProviders[1].model,'my-image')
  assert.equal((await f.api('home')).imageProviders[0].id,b.id)
  await f.api('remove',a)
  assert(!JSON.parse(await readFile(f.file,'utf8')).image.providers.some(row=>row.id===a.id))
  assert.equal((await f.api('home')).imageProviders[0].current,1)
})
test('生成、403 暂停、重启续画、单页重画、原图保留、离线文件可读',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    assert.equal(url.pathname,'/v1/images/generations')
    assert.equal(key,config.key)
    const req=JSON.parse(body)
    calls.push(req)
    return calls.length===2?reply({error:'redacted'},403):reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  await assert.rejects(f.api('create',{...story,draw:true,provider,count:1}),/页数/)
  const {id}=await f.api('create',{...story,draw:true,provider,count:2})
  const first=await f.complete(id)
  assert(first.pages[0].image)
  assert.match(first.pages[1].error,/403/)
  assert.equal(calls.length,2)
  await f.restart()
  await f.api('draw',{id,provider})
  const second=await f.complete(id)
  assert.equal(second.pages[0].image,first.pages[0].image)
  assert.equal(calls.length,3)
  assert.equal((await f.api('home')).shelf[0].ready,2)
  await f.api('draw',{id,provider,page:1})
  const third=await f.complete(id)
  assert.notEqual(third.pages[0].image,first.pages[0].image)
  assert.equal(third.pages[1].image,second.pages[1].image)
  const folder=join(f.root,'books',story.title)
  assert.equal((await readFile(join(folder,first.pages[0].image))).toString('base64'),pixel)
  const html=await readFile(join(folder,'index.html'),'utf8')
  assert(html.includes(third.pages[0].image))
  assert.equal(await (await f.send('/books/'+id+'/index.html')).text(),html)
  assert.equal((await f.send('/books/'+id+'/'+third.pages[0].image)).status,200)
  assert.equal(await readFile(join(folder,'story.txt'),'utf8'),story.story)
  assert(!(await readFile(join(folder,'book.json'))).includes(config.key))
})
test('已有分镜可以离线保存草稿，跨站调用和读取数据库被拒绝',async t=>{
  const f=await fixture(t,async()=>assert.fail())
  assert.equal((await f.send('/api/create',story,'https://other.invalid')).status,403)
  assert.equal((await f.send('/data/books.sqlite')).status,404)
  const {id}=await f.api('create',story)
  const book=await f.complete(id)
  assert.equal(book.pages[0].image,null)
  assert.equal((await f.api('home')).shelf[0].ready,0)
})
test('重复提交被拒绝，停止所有在绘页面后不再发送请求',async t=>{
  let count=0
  const f=await fixture(t,async(url,key,body,signal)=>{
    count++
    await delay(2000,undefined,{signal})
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed(story.story+'\n\n第三页。'),provider,draw:true,count:3,concurrency:2})
  assert.deepEqual((await f.api('progress')).jobs[0].active.map(p=>p.num),[1,2])
  await assert.rejects(f.api('draw',{id,provider}),/已有任务/)
  await f.api('stop',{id})
  const {pages}=await f.complete(id)
  assert.match(pages[0].error,/已停止/)
  assert.match(pages[1].error,/已停止/)
  assert.equal(pages[2].error,null)
  assert.equal(count,2)
})

const scenes=count=>reviewed(Array.from({length:count},(_,i)=>'小兔遇见第'+(i+1)+'只蝴蝶。').join('\n\n'))
test('生图中可添加第二组，中途不切换服务，重启后两组配置和已画插图仍可用',async t=>{
  const hold=Promise.withResolvers()
  const calls=[]
  const f=await fixture(t,async(url,key)=>{
    calls.push([url.hostname,key])
    await hold.promise
    return reply(picture)
  })
  const first=await f.api('configure',config)
  const {id}=await f.api('create',{...scenes(3),draw:true,provider:first.id,count:3,concurrency:1})
  const second=await f.api('configure',{...config,name:'备用',base:'https://backup.invalid',key:'second-fixture'})
  assert.notEqual(first.id,second.id)
  await f.api('default',second)
  const {imageProviders,jobs:[progress]}=await f.api('home')
  assert.equal(progress.providerId,first.id)
  assert.deepEqual(imageProviders.map(p=>[p.id,p.current]),[[second.id,1],[first.id,0]])
  await assert.rejects(f.api('remove',first),/正在使用/)
  await assert.rejects(f.api('configure',{...config,...first}),/正在使用/)
  hold.resolve()
  const done=await f.complete(id)
  assert.deepEqual(calls,Array(3).fill(['studio.invalid',config.key]))
  await f.restart()
  assert.deepEqual((await f.api('home')).imageProviders,imageProviders)
  assert.deepEqual((await f.complete(id)).pages,done.pages)
  await f.api('draw',{id,provider:second.id,page:3})
  await f.complete(id)
  assert.deepEqual(calls[3],['backup.invalid','second-fixture'])
  await f.api('remove',second)
  assert.equal((await f.api('home')).imageProviders[0].id,first.id)
})
test('39 页自动绘制只需提交一次，任务在两批间保持运行并继续绘制后 19 页',async t=>{
  const first=Promise.withResolvers(),second=Promise.withResolvers()
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(JSON.parse(body).prompt)
    await (calls.length<=20?first:second).promise
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...scenes(39),draw:true,provider,count:39,automatic:true,concurrency:20})
  const start=(await f.api('home')).jobs[0]
  assert(Number.isFinite(start.started))
  assert.deepEqual(start.batch,{current:1,total:2,resting:false})
  first.resolve()
  await waitUntil(()=>f.db.prepare("SELECT COUNT(*) AS n FROM pages WHERE image IS NOT NULL").get().n===20)
  const {progress}=await f.api('book/'+id)
  assert.equal(progress.batch.resting,true)
  assert.equal(progress.started,start.started)
  assert.equal(progress.waiting,19)
  assert.equal(calls.length,20)
  await delay(3000)
  await waitUntil(()=>calls.length===39)
  const active=(await f.api('home')).jobs[0]
  assert.equal(start.task,active.task)
  assert.equal(active.started,start.started)
  assert.deepEqual(active.batch,{current:2,total:2,resting:false})
  second.resolve()
  const done=await f.complete(id)
  assert.deepEqual(calls,done.pages.map(p=>p.prompt))
  assert(done.pages.every(p=>p.image))
})
test('手动并发最多同时请求 20 页，乱序完成后立即补位，每页只绘制一次',async t=>{
  const hold=Promise.withResolvers(),twentieth=Promise.withResolvers()
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(JSON.parse(body).prompt)
    await (calls.length===20?twentieth:hold).promise
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...scenes(22),draw:true,provider,count:22,concurrency:20})
  assert.equal(calls.length,20)
  assert.equal((await f.api('home')).jobs[0].active.length,20)
  twentieth.resolve()
  await waitUntil(()=>calls.length===21)
  const {progress,book}=await f.api('book/'+id)
  assert.deepEqual(progress.active.map(p=>p.num),[...Array.from({length:19},(_,i)=>i+1),21])
  assert(book.pages[19].image.startsWith('020-'))
  assert.equal(book.pages[0].image,null)
  hold.resolve()
  const done=await f.complete(id)
  assert.deepEqual(calls,done.pages.map(p=>p.prompt))
  assert(done.pages.every(p=>p.image.startsWith(String(p.num).padStart(3,'0')+'-')))
})
test('429 后暂停派发，保留其他在绘页，降为串行时只续画缺图页',async t=>{
  const wait=Promise.withResolvers()
  let calls=0
  const f=await fixture(t,async()=>{
    calls++
    if(calls===1)return reply({},429)
    if(calls===2)await wait.promise
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...scenes(5)})
  await f.api('draw',{id,provider,concurrency:2})
  const {jobs:[progress]}=await f.api('progress')
  assert.equal(progress.paused,true)
  assert.deepEqual(progress.active.map(p=>p.num),[2])
  await assert.rejects(f.api('draw',{id,provider}),/已有任务/)
  wait.resolve()
  const {pages}=await f.complete(id)
  assert.match(pages[0].error,/429/)
  assert(pages[1].image)
  assert.equal(calls,2)
  await f.api('draw',{id,provider,concurrency:1})
  const done=await f.complete(id)
  assert.equal(calls,6)
  assert.equal(done.pages[1].image,pages[1].image)
  assert(done.pages.every(p=>p.image&&!p.error))
})
test('并发上限和非法值在创建绘本或请求生图前检查',async t=>{
  let calls=0
  const f=await fixture(t,async()=>{calls++;return reply(picture)})
  const {id:provider}=await f.api('configure',config)
  assert.deepEqual((await f.api('home')).drawLimits,{default:'auto',max:20,total:40})
  for(const concurrency of [0,21,1.5,'5',null]){
    await assert.rejects(f.api('create',{...story,provider,draw:true,count:2,concurrency}),/同时绘制/)
  }
  assert.equal((await f.api('home')).shelf.length,0)
  const {id}=await f.api('create',story)
  await assert.rejects(f.api('draw',{id,provider,concurrency:-1}),/同时绘制/)
  assert.equal(calls,0)
})
test('多本同时使用不同中转与模型，单独停止，重启后按书续画',async t=>{
  const hold=Promise.withResolvers(),calls=[]
  const f=await fixture(t,async(url,key,body,signal)=>{
    const {model,size}=JSON.parse(body)
    calls.push([url.hostname,key,model,size])
    await Promise.race([hold.promise,once(signal,'abort').then(()=>signal.throwIfAborted())])
    return reply(picture)
  })
  const a=await f.api('configure',config)
  const b=await f.api('configure',{...config,key:'second-fixture',base:'https://two.invalid'})
  const make=(title,provider,model,concurrency)=>f.api('create',{title,...scenes(6),count:6,draw:true,provider,model,concurrency,size:model==='gpt-image-1'?'1536x1024':'1024x640'})
  const first=await make('雨天',a.id,'gpt-image-1',3)
  const second=await make('月亮',b.id,'gpt-image-2',4)
  assert.deepEqual(calls,[...Array(3).fill(['studio.invalid',config.key,'gpt-image-1','1536x1024']),
    ...Array(4).fill(['two.invalid','second-fixture','gpt-image-2','1024x640'])])
  assert.equal((await f.api('home')).jobs.length,2)
  const draft=await f.api('create',{...story,provider:b.id,model:'gpt-image-1',concurrency:8})
  assert.equal((await f.api('book/'+draft.id)).progress,undefined)
  await assert.rejects(f.api('draw',{...first,provider:b.id}),/已有任务/)
  await f.api('stop',first)
  assert((await f.complete(first.id)).pages.every(p=>!p.image))
  assert.equal((await f.api('book/'+second.id)).progress.active.length,4)
  hold.resolve()
  const done=await f.complete(second.id)
  assert.equal(done.title,'月亮')
  assert(done.pages.every(p=>p.image&&p.model==='gpt-image-2'))
  assert.equal(calls.length,9)
  await f.restart()
  assert.deepEqual((await f.api('book/'+first.id)).drawing,{provider:a.id,model:'gpt-image-1',concurrency:3,size:'1536x1024'})
  const {reviews}=await f.api('book/'+first.id)
  assert.deepEqual(reviews.map(r=>r.num),[1,2,3])
  await f.api('draw',first)
  assert.deepEqual((await f.complete(first.id)).pages.map(p=>!!p.image),[false,false,false,true,true,true])
  for(const {num,job} of reviews){
    await f.api('draw',{...first,page:num,reviewJob:job})
    await f.complete(first.id)
  }
  assert((await f.complete(first.id)).pages.every(p=>p.model==='gpt-image-1'))
  assert.equal((await f.api('home')).imageProviders[0].model,'gpt-image-2')
  await f.api('remove',b)
  await assert.rejects(f.api('draw',draft),/重新选择/)
  await f.api('drawing',{...draft,provider:a.id,model:'gpt-image-2',concurrency:5})
  assert.equal((await f.api('book/'+draft.id)).drawing.concurrency,5)
  assert(!(await readFile(join(f.root,'books',story.title,'book.json'))).includes(a.id))
})

test('共享分组限流，其他分组可继续，排队的书可单独撤销',async t=>{
  const gates=[],calls=[]
  const f=await fixture(t,async(url,key)=>{
    const gate=Promise.withResolvers()
    gates.push(gate)
    calls.push(key)
    await gate.promise
    return reply(picture)
  })
  const a=await f.api('configure',{...config,limit:2})
  const b=await f.api('configure',{...config,key:'other-fixture',limit:2})
  const make=provider=>f.api('create',{provider,count:3,...scenes(3),draw:true,concurrency:20})
  const first=await make(a.id),second=await make(a.id),cancel=await make(a.id),parallel=await make(b.id)
  assert.deepEqual(calls,[config.key,config.key,'other-fixture','other-fixture'])
  assert.equal((await f.api('book/'+second.id)).progress.active.length,0)
  await assert.rejects(f.api('test',a),/并发已满/)
  await f.api('stop',cancel)
  assert.equal((await f.api('book/'+cancel.id)).progress,undefined)
  gates[0].resolve()
  await waitUntil(()=>gates.length===5)
  assert.equal((await f.api('book/'+second.id)).progress.active.length,1)
  while(gates.length<9){
    for(const gate of gates)gate.resolve()
    const before=gates.length
    await waitUntil(()=>gates.length>before)
  }
  gates.forEach(g=>g.resolve())
  for(const {id} of [first,second,parallel])assert((await f.complete(id)).pages.every(p=>p.image))
  assert.equal(calls.length,9)
})

test('内置画风可试画，多组并行测试，参考图用编辑接口，测试不改默认组',async t=>{
  const gates=Promise.withResolvers(),sent=[]
  const f=await fixture(t,async(url,key,body,signal,type)=>{
    sent.push({url,key,body,type})
    await gates.promise
    return reply(picture)
  })
  const a=await f.api('configure',config)
  const b=await f.api('configure',{...config,base:'https://other.invalid/custom/v1/images/generations',key:'second-fixture'})
  const {styles,samples}=await f.api('home')
  assert.equal(styles.length,12)
  assert.equal(samples.length,5)
  for(const [i,style] of styles.entries())assert.equal(illustration({style:i}).style,style)
  const text=f.api('test',{...a,prompt:'小熊和雨伞',style:3,layout:'space',freedom:'faithful',model:'gpt-image-1'})
  const image=f.api('test',{...b,prompt:'我画的小兔',style:4,reference:'data:image/png;base64,'+pixel})
  await waitUntil(()=>sent.length===2)
  assert.equal((await f.api('progress')).tests.length,2)
  await assert.rejects(f.api('test',a),/正在测试/)
  await assert.rejects(f.api('remove',b),/正在使用/)
  gates.resolve()
  await Promise.all([text,image])
  const first=sent.find(c=>c.key===config.key)
  assert.equal(first.url.pathname,'/v1/images/generations')
  assert.match(JSON.parse(first.body).prompt,/毛绒玩具/)
  assert.match(JSON.parse(first.body).prompt,/小熊和雨伞/)
  assert.match(JSON.parse(first.body).prompt,/右侧留出/)
  assert.match(JSON.parse(first.body).prompt,/忠于原文/)
  const second=sent.find(c=>c.key==='second-fixture')
  assert.equal(second.url.pathname,'/custom/v1/images/edits')
  const form=await new Response(second.body,{headers:{'content-type':second.type}}).formData()
  assert.match(form.get('prompt'),/立体动画.*我画的小兔/)
  assert.equal(form.get('model'),'gpt-image-2')
  assert.equal(Buffer.from(await form.get('image').arrayBuffer()).toString('base64'),pixel)
  await assert.rejects(f.api('test',{...a,style:styles.length}),/风格/)
  await assert.rejects(f.api('test',{...a,reference:'file:bad'}),/参考图/)
  assert.equal(sent.length,2)
  assert.equal((await f.api('home')).imageProviders[0].id,a.id)
  assert.equal((await f.api('progress')).tests.length,0)
})

test('三组各 20 页并发时整机最多 40 张，有空位后接收排队请求',async t=>{
  const hold=Promise.withResolvers(),first=Promise.withResolvers()
  let calls=0,active=0,peak=0
  const f=await fixture(t,async()=>{
    calls++
    peak=Math.max(peak,++active)
    await (calls===1?first:hold).promise
    active--
    return reply(picture)
  })
  const books=[]
  for(let group=1;group<=3;group++){
    const {id:provider}=await f.api('configure',{...config,base:'https://studio'+group+'.invalid'})
    books.push(await f.api('create',{...scenes(20),count:20,draw:true,provider,concurrency:20}))
  }
  assert.equal(active,40)
  assert.equal((await f.api('book/'+books[2].id)).progress.waiting,20)
  first.resolve()
  await waitUntil(()=>calls===41)
  assert.equal(calls,41)
  assert.equal((await f.api('book/'+books[2].id)).progress.active.length,1)
  hold.resolve()
  for(const {id} of books)assert((await f.complete(id)).pages.every(p=>p.image))
  assert.equal(peak,40)
  assert.equal(calls,60)
  assert.equal((await f.api('progress')).jobs.length,0)
})

test('网页构建产物由本机服务提供，配置、源码和数据库不公开',async t=>{
  const assets=new URL('../frontend/dist/assets/',import.meta.url)
  const {readdir}=await import('node:fs/promises')
  const names=await readdir(assets).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!names)return t.skip('请先执行 npm run build 后验证构建产物')
  const f=await fixture(t,()=>assert.fail())
  const page=await f.send('/')
  assert.equal(page.status,200)
  const html=await page.text()
  assert.match(html,/src="\/assets\/index-[\w-]+.js"/)
  for(const path of ['/logo.svg','/story-hill.svg',...names.map(n=>'/assets/'+n)]){
    const res=await f.send(path)
    assert.equal(res.status,200,path)
    assert((await res.arrayBuffer()).byteLength>0)
  }
  for(const path of ['/auth.json','/src/main.tsx','/assets/../auth.json','/data/books.sqlite']){
    assert.equal((await f.send(path)).status,404,path)
  }
})

test('文本与图片可共用一把 Key，各自选择默认服务，纯文本组不参与生图',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push([url.pathname,key])
    if(!body)return reply({data:[{id:'gpt-image-2'},{id:'my-text'}]})
    if(url.pathname.endsWith('/chat/completions'))return reply({choices:[{message:{content:'这是一个新故事。'}}]})
    if(url.pathname.endsWith('/responses'))return reply({output:[{content:[{type:'output_text',text:JSON.stringify({pages:[{sentence:1,prompt:'小兔看向桥下。'},{sentence:2,prompt:'小刺猬探头。'}]})}]}]})
    return reply(picture)
  })
  const both={id:'same'}
  await writeFile(f.file,JSON.stringify({credentials:{main:{base:config.base,key:config.key}},
    text:{providers:[{...both,credential:'main',model:'my-text'}]},
    image:{providers:[{...both,credential:'main',model:config.model}]}}))
  const writer=await f.api('configure',{...config,key:'fake-writer',kind:'text',model:'writer',protocol:'chat'})
  const image=await f.api('configure',{...config,key:'fake-image'})
  await f.api('default',{id:image.id,kind:'image'})
  let state=await f.api('home')
  assert.equal(state.textProviders.length,2)
  assert.equal(state.imageProviders.length,2)
  assert.equal(state.imageProviders[0].id,image.id)
  assert.equal(state.textProviders.find(p=>p.current).id,both.id)
  assert.equal(JSON.stringify(state).includes('fake-'),false)
  assert.deepEqual((await f.api('text-models',{...config,...both,key:''})).models,['my-text'])
  const trial=await f.api('text-test',{textProvider:both.id})
  assert.equal(trial.pages,2)
  assert.deepEqual(trial.examples,[
    {text:'小兔听见桥下有哭声。',prompt:'小兔看向桥下。'},
    {text:'小兔探头看见一只淋湿的小刺猬。',prompt:'小刺猬探头。'}
  ])
  await f.api('default',{id:writer.id,kind:'text'})
  await f.restart()
  const message='请讲一个故事'
  assert.equal((await f.api('chat',{message})).text,'这是一个新故事。')
  await assert.rejects(f.api('chat',{message,textProvider:image.id}),/文本模型/)
  await assert.rejects(f.api('create',{...story,draw:true,count:2,provider:writer.id}),/选择服务分组/)
  await f.api('remove',{...writer,kind:'text'})
  await assert.rejects(f.api('chat',{message}),/文本模型/)
  state=await f.api('home')
  assert.equal(state.imageProviders[0].id,image.id)
  assert.deepEqual(calls,[['/v1/models',config.key],['/v1/responses',config.key],['/v1/chat/completions','fake-writer']])
})

test('AI 自主决定翻页位置，逐字保留故事，生成时复用已预览的画面描述',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    const req=JSON.parse(body)
    calls.push([key,req])
    if(url.pathname.endsWith('responses')){
      assert.equal(req.model,'writer')
      assert(req.input.includes('桥下传来哭声'))
      return reply({output_text:JSON.stringify({title:'小红伞',cast:'小兔穿黄色雨衣。',pages:[
        {end:2,prompt:'穿黄色雨衣的小兔在桥头竖起耳朵。'},
        {end:3,prompt:'穿黄色雨衣的小兔把红伞挪到小刺猬头上。'}
      ]})})
    }
    return reply(picture)
  })
  const writer=await f.api('configure',{...config,kind:'text',model:'writer'})
  const image=await f.api('configure',{...config,key:'image-fixture'})
  const manuscript={story:'小兔走到桥边。桥下传来哭声。小兔把红伞挪到小刺猬头上。',textProvider:writer.id,style:4}
  await assert.rejects(f.api('plan',manuscript),/生成分镜/)
  assert.equal(calls.length,0)
  const preview=await f.api('plan-ai',manuscript)
  assert.equal(preview.pages.length,2)
  assert.equal(preview.pages.map(p=>p.text).join(''),manuscript.story)
  assert(!preview.pages[0].prompt.includes('刺猬'))
  assert.match(calls[0][1].input,/立体动画/)
  assert.equal(preview.pages[1].prompt,'穿黄色雨衣的小兔把红伞挪到小刺猬头上。')
  const input={...manuscript,provider:image.id,count:2,draw:true,outline:preview.outline}
  for(const ends of [[1,2],[2,2],[3,2],[2,4]]){
    const pages=ends.map(end=>({end,prompt:'温和的画面'}))
    await assert.rejects(f.api('create',{...input,outline:{pages}}),/AI 分页/)
  }
  assert.equal(calls.length,1)
  const {id}=await f.api('create',input)
  const done=await f.complete(id)
  assert.equal(done.title,'小红伞')
  assert.equal(calls.length,3)
  assert.deepEqual(calls.slice(1).map(([key,req])=>[key,req.prompt]),preview.pages.map(p=>['image-fixture',p.prompt]))
  assert.deepEqual(done.pages.map(p=>p.prompt),preview.pages.map(p=>p.prompt))
})

test('文本中转 502 不自动生成本地分镜，后续手动对话和 AI 分页可恢复',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,_key,body)=>{
    const input=JSON.parse(body)
    calls.push([url.pathname,input.model,input.reasoning.effort,input.service_tier])
    if(calls.length<=2)return reply({error:config.key},502)
    return reply({output_text:calls.length===3?'你好！':JSON.stringify({pages:[{end:1,prompt:'小兔看花'}]})})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'gpt-6-luna',reasoningEffort:'max',serviceTier:'fast'})
  const chat={textProvider,message:'你好'}
  const content={textProvider,story:'小兔看花。'}
  await assert.rejects(f.api('plan',content),/生成分镜/)
  assert.equal(calls.length,0)
  for(const [path,body] of [['plan-ai',content],['chat',chat]]){
    await assert.rejects(f.api(path,body),error=>{
      assert.match(error.message,/文本中转 .*responses.*502.*未自动重试/)
      assert(!error.message.includes(config.key))
      return true
    })
  }
  await assert.rejects(f.api('plan',content),/生成分镜/)
  assert.equal(calls.length,2)
  assert.equal((await f.api('chat',chat)).text,'你好！')
  assert.equal((await f.api('plan-ai',content)).pages[0].text,content.story)
  assert.deepEqual(calls,Array(4).fill(['/v1/responses','gpt-6-luna','max','fast']))
  assert.deepEqual((await f.api('home')).shelf,[])
})

test('同名绘本分目录，清理危险路径字符，重启后可继续读取图片',async t=>{
  const f=await fixture(t,async()=>reply(picture))
  const {id:provider}=await f.api('configure',config)
  const first=await f.api('create',{...story,provider,draw:true,count:2})
  const book=await f.complete(first.id)
  const second=await f.api('create',story)
  const safe=await f.api('create',{...story,title:'../../危险/书名:*?'})
  assert.equal((await f.api('book/'+first.id)).folder,story.title)
  assert.equal((await f.api('book/'+second.id)).folder,story.title+'（2）')
  assert.equal((await f.api('book/'+safe.id)).folder,'危险 书名')
  await f.restart()
  const image=book.pages[0].image
  const res=await f.send('/books/'+first.id+'/'+image)
  assert.equal(res.status,200)
  assert.equal(Buffer.from(await res.arrayBuffer()).toString('base64'),pixel)
  await f.restart()
  assert.equal((await f.api('book/'+first.id)).folder,story.title)
})

test('同名文本和图片分组分别修改、测试、删除，Luna max fast 只发给文本模型',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    const payload=JSON.parse(body)
    calls.push({url:url.pathname,key,payload})
    return reply(url.pathname.endsWith('/responses')?{model:'gpt-6-luna',reasoning:{effort:'max'},service_tier:'fast',
      output_text:JSON.stringify({pages:[{sentence:1,prompt:'小兔'},{sentence:2,prompt:'小刺猬'}]})}:picture)
  })
  const original={credentials:{main:{key:config.key,base:config.base}},
    image:{default:'main',providers:[{id:'main',name:'图片',credential:'main',model:'gpt-image-2'}]},
    text:{default:'main',providers:[{id:'main',name:'文本',credential:'main',model:'gpt-6-luna',protocol:'responses',reasoningEffort:'max',serviceTier:'fast'}]}}
  await writeFile(f.file,JSON.stringify(original))
  const {textProviders,imageProviders}=await f.api('home')
  assert.equal(textProviders.length,1)
  assert.equal(imageProviders.length,1)
  assert(!JSON.stringify({textProviders,imageProviders}).includes(config.key))
  await f.api('configure',{...textProviders[0],name:'故事助手',key:''})
  const updated=JSON.parse(await readFile(f.file,'utf8'))
  assert.deepEqual(updated.image.providers,original.image.providers)
  assert.equal(updated.text.providers[0].credential,'main')
  assert(!Object.hasOwn(updated.text.providers[0],'key'))
  const {actual}=await f.api('text-test',{textProvider:'main'})
  assert.deepEqual(actual,{model:'gpt-6-luna',tier:'fast',effort:'max'})
  assert.deepEqual(calls[0].payload.reasoning,{effort:'max'})
  assert.equal(calls[0].payload.service_tier,'fast')
  assert.equal(calls[0].payload.model,'gpt-6-luna')
  await f.api('remove',{id:'main',kind:'text'})
  const saved=JSON.parse(await readFile(f.file,'utf8'))
  assert.equal(saved.text.providers.length,0)
  assert.deepEqual(saved.image.providers,original.image.providers)
  assert.deepEqual(saved.credentials,original.credentials)
  await f.api('test',{id:'main'})
  assert.equal(calls[1].payload.model,'gpt-image-2')
  assert.equal(calls[1].payload.reasoning,undefined)
  assert.equal(calls[1].payload.service_tier,undefined)
})

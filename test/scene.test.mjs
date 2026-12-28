import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {mkdtemp,rm,writeFile,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture,config,reply,pixel,picture,reviewed} from './fixture.mjs'
import {suggestPlan,prepareBook,rewritePage,rewriteBook} from '../backend/planning.mjs'
import {pageStages,sleepingRoles} from '../backend/continuity.mjs'
import {sceneKey,sceneSources,splitScene} from '../shared/scene.ts'
import {saveSceneChoice,sceneChoice} from '../frontend/src/shared/scenePreference.ts'
import {prepareRetries} from '../frontend/src/features/bookTasks.ts'
import {formats,frameFor} from '../shared/bookFormat.ts'
import {testPrompt} from '../backend/story.mjs'
import {DrawQueue} from '../backend/drawing/queue.ts'
import {sceneReference,writeImage} from '../backend/books/files.mjs'

const text={title:'一场比赛',story:'小兔和乌龟相遇。狐狸画线。大家出发！乌龟摸到了树。',adapt:true,
  prefix:'比赛开始时画起跑线，终点在很远的地方。'}
const scene={setting:{period:'中国乡间',wardrobe:'动物保留自然体态',places:'浅色土路、绿草地'},
  cast:{小兔:'白毛粉耳',乌龟:'墨绿背甲',狐狸:'橙色长尾'},
  views:[{pages:[1,2,3],space:'花丛后方左侧一块灰石，路径收窄，地平线附近远树小如指甲。'},
    {pages:[4],space:'近处的粗树干占画面右边三分之一。'}],
  states:[{pages:[1],detail:'泥土地面平整连续。'},{pages:[2,3],detail:'一道起跑线横跨路面，与前进方向垂直。'}],
  storyline:[{end:1,event:'相遇'},{end:2,event:'画线'},{end:3,event:'出发'},{end:4,event:'到达'}],
  pages:[{roles:['小兔','乌龟'],scene:'小兔回头笑。'},{roles:['狐狸','乌龟','小兔'],scene:'狐狸爪子沾泥。'},
    {roles:['小兔','乌龟'],scene:'小兔蹬腿。'},{roles:['乌龟'],scene:'乌龟抬起前脚。'}]
    .map((p,i)=>({num:i+1,reading:null,...p}))}

test('同一机位固定远近和左右，临时道具只在指定画面出现，重写不泄露相邻页状态',async()=>{
  const plan=await suggestPlan(text,async request=>{
    for(const phrase of ['中国小朋友','作者国籍','欧洲宫廷','地平线','与行进方向垂直','每幅画恰好属于一个视角'])assert(request.includes(phrase))
    return JSON.stringify(scene)
  })
  function check(pages){
    assert.deepEqual([...sceneSources(pages)],[[2,1],[3,2]])
    const [a,b,c,d]=pages.map(p=>p.prompt)
    assert.match(a,/地面平整/)
    assert.doesNotMatch(a,/狐狸|起跑线|粗树干/)
    for(const s of [a,b,c]){
      assert.match(s,/白毛粉耳/)
      assert.match(s,/花丛后方左侧/)
    }
    for(const s of [b,c]){assert.match(s,/起跑线横跨/);assert.doesNotMatch(s,/地面平整/)}
    assert.doesNotMatch(d,/狐狸|起跑线|灰石|小兔/)
    assert.match(d,/粗树干/)
  }
  check(plan.pages)
  check(prepareBook({...text,outline:plan.outline}).pages)
  check((await rewriteBook({...text,outline:plan.outline},async()=>JSON.stringify(scene))).edits)
  await assert.rejects(rewriteBook({...text,outline:plan.outline},async()=>JSON.stringify({pages:scene.pages})),/场景布局/)
  const edit=await rewritePage({...plan.pages[0],next:plan.pages[1],setting:scene.setting},async req=>{
    const data=JSON.parse(req.split('\n').at(-1))
    assert.match(data.stage,/地面平整/)
    assert.doesNotMatch(data.stage,/起跑线/)
    return '【场景布局】错误站位\n【本页状态】起跑线\n小兔抬头看。'
  })
  assert.equal(splitScene(edit.prompt).fixed,splitScene(plan.pages[0].prompt).fixed)
  assert.doesNotMatch(edit.prompt,/起跑线|错误站位/)
})

test('连续状态按角色和页码展开，跨镜头保持，离场时隐藏，状态结束后不再带入',()=>{
  const room=pageStages({
    views:[{pages:[1,2,4],space:'窗边'},{pages:[3],space:'门边'}],
    states:[
      {role:'小猫',pages:[1,2,3],detail:'蜷成一团，双眼闭合。'},
      {role:'阿乐',pages:[2,3],detail:'手中拿着红积木。'},
      {role:null,pages:[1,2,3,4],detail:'夕阳洒在地板上。'}
    ],
    pages:[{roles:['小猫']},{roles:['阿乐']},{roles:['阿乐','小猫']},{roles:['小猫','阿乐']}]
  })
  assert.match(room[0],/小猫：蜷成一团，双眼闭合/)
  assert.doesNotMatch(room[0],/阿乐|积木/)
  assert.doesNotMatch(room[1],/小猫|闭合/)
  assert.match(room[2],/小猫：蜷成一团，双眼闭合/)
  for(const s of room.slice(1,3))assert.match(s,/阿乐：手中拿着红积木/)
  assert.doesNotMatch(room[3],/闭合|积木/)
  assert(room.every(s=>s.includes('夕阳洒在地板上')))
})

test('正文确认仍在睡时补上闭眼，后页才醒。分镜、定稿、改词和同景绘制使用相同状态',async t=>{
  const input={story:'小猫的耳尖动了动。\n\n“呼噜——”小猫还在睡呢！\n\n小猫睁开眼睛。',adapt:false}
  const outline={
    setting:scene.setting,cast:{小猫:'黑尾巴，大眼睛'},
    views:[{pages:[1,2,3],space:'窗边的小地毯'}],states:[],
    storyline:['耳朵轻动','仍在熟睡','醒过来'].map((event,i)=>({event,end:i+1})),
    pages:['小猫闭着眼，耳尖轻轻一抖。','小猫侧躺着，嘴巴微张。','小猫睁眼望向窗外。']
      .map((scene,i)=>({num:i+1,roles:['小猫'],scene}))
  }
  const complete=async request=>{
    assert.match(request,/角色持续的姿势/)
    assert.match(request,/前一幅突出引人猜测的细节/)
    return JSON.stringify(outline)
  }
  const plan=await suggestPlan(input,complete)
  const fixed={...input,outline:plan.outline}
  const second=plan.pages[1]
  assert.match(second.prompt,/小猫：仍在熟睡，双眼自然闭合/)
  assert.doesNotMatch(plan.pages[2].prompt,/熟睡|闭合/)
  assert.equal(prepareBook(fixed).pages[1].prompt,second.prompt)
  assert.equal((await rewriteBook(fixed,complete)).edits[1].prompt,second.prompt)
  const edited=await rewritePage(second,async()=> '小猫轻轻打着呼噜。')
  assert.equal(splitScene(edited.prompt).fixed,splitScene(second.prompt).fixed)
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(Buffer.from(body).toString())
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...fixed,provider,useScenes:true,draw:true,count:3})
  await f.complete(id)
  assert.equal(calls.length,3)
  assert.match(calls[1],/小猫：仍在熟睡，双眼自然闭合/)
  assert.match(calls[1],/沿用机位/)
  assert.doesNotMatch(calls[2],/熟睡|闭合/)
  outline.states=[{pages:[1,2],role:'小猫',detail:'双眼轻轻闭着。'}]
  const planned=await suggestPlan(input,complete)
  assert.deepEqual(splitScene(planned.pages[1].prompt).details,['小猫：双眼轻轻闭着。'])
})

test('熟睡提示不从疑问、猜测、对白、否定、未入画的角色或同页醒来推断',()=>{
  for(const text of ['小猫还在睡？','我猜小猫还在睡呢！','她说：“小猫还在睡呢！”','小猫没睡。','小猫还在睡。铃响了，它醒了！','小猫还在睡。小猫睁开眼睛。'])
    assert.deepEqual(sleepingRoles(text,['小猫']),[])
  assert.deepEqual(sleepingRoles('小猫仍在睡觉。',['小狗']),[])
  assert.deepEqual(sleepingRoles('小狗仍在睡觉。小猫往前走。',['小猫','小狗']),['小狗'])
})

test('同一条路跨机位保持路形，候场和起跑按各自拍摄时刻展开，静止和到达不带起跑动作',async()=>{
  const path='浅黄土路笔直穿过缓坡，两侧窄草带。'
  const result={...scene,routes:[{pages:[1,2,3,4],path}],
    pages:scene.pages.map((p,i)=>({...p,motion:[null,'ready','start',null][i]}))}
  const plan=await suggestPlan(text,async request=>{
    for(const phrase of ['routes','motion','保持直路','脚下这段路','只转头'])assert(request.includes(phrase))
    return JSON.stringify(result)
  })
  const pages=prepareBook({...text,outline:plan.outline}).pages
  const [a,b,c,d]=pages.map(p=>p.prompt)
  for(const s of [a,b,c,d])assert.equal(splitScene(s).path,path)
  assert.match(b,/脚尖朝向线另一侧/)
  assert.match(c,/背向起跑线.*脚尖.*顺着前方第一段路.*侧背/)
  for(const s of [a,d])assert.doesNotMatch(s,/起跑线|脚尖/)
  assert.deepEqual([...sceneSources(pages)],[[3,2]])
  const changed=await rewritePage({...pages[2],previous:pages[1],next:pages[3]},async req=>{
    assert.match(JSON.parse(req.split('\n').at(-1)).stage,/笔直穿过缓坡/)
    return '【路线】弯曲小道\n小兔后腿腾空。'
  })
  assert.equal(splitScene(changed.prompt).fixed,splitScene(c).fixed)
  const newAngle={...result,pages:result.pages.map((p,i)=>i===2?{...p,motion:'forward'}:p)}
  assert.match(pageStages(newAngle)[2],/躯干与脚尖顺着路面/)
  assert.throws(()=>pageStages({...result,routes:[{pages:[1,2],path},{pages:[2],path}]}),/场景布局/)
  assert.throws(()=>pageStages({...result,routes:[{pages:[0],path}]}),/场景布局/)
  assert.throws(()=>pageStages({...result,pages:result.pages.map(p=>({...p,motion:'invalid'}))}),/场景布局/)
})

test('各种用途在图上文下也影响分镜、最终插画、单页改写、整书重写和独立试画',async()=>{
  for(const [kind,rule] of [['screen',/横向展开场景/],['post',/小屏可辨/],['video',/平台操作区/],['print',/裁边和装订侧/],['custom',/纵向分层/]]){
    const format=formats[kind]
    const input={...text,size:frameFor(format),format,layout:'below'}
    const complete=async request=>{
      assert.match(request,rule)
      return JSON.stringify(scene)
    }
    const plan=await suggestPlan(input,complete)
    const revised=await rewriteBook({...input,outline:plan.outline},complete)
    const single=await rewritePage({...plan.pages[0],size:input.size,format},async req=>{
      assert.match(req,rule)
      return '新的动作'
    })
    for(const p of [...plan.pages,...revised.edits,single,{prompt:testPrompt(input)}]){
      assert.match(p.prompt,rule)
      assert.equal(p.prompt.match(/【用途构图】/g).length,1)
      if(kind!=='video')assert.doesNotMatch(p.prompt,/平台操作区/)
    }
  }
})

test('视角必须完整覆盖且不能重复，局部物件不能引用不存在的画面',()=>{
  for(const body of [{views:[]},{views:[...scene.views,scene.views[0]]},
    {states:[{pages:[0],detail:'道具'}]},{states:[{pages:[5],detail:'道具'}]},
    {states:[{pages:[1,1],detail:'道具'}]},{states:[{pages:[1],detail:' '}]},
    {views:undefined,states:undefined}]){
    assert.throws(()=>pageStages({...scene,...body},true),/场景布局/)
  }
})

test('重新设计从书名和正文出发，保留页序画风，不继承旧地域、角色、图片和参考图',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push(url.pathname)
    const {input}=JSON.parse(body)
    assert.doesNotMatch(input,/普罗旺斯|野兔|原有浅沟/)
    const data=JSON.parse(input.split('\n').at(-1))
    assert.equal(data.title,text.title)
    assert.equal(data.design,'乡村的小白兔')
    assert.equal(data.pages.map(p=>p.text.trim()).join(''),text.story)
    assert(data.pages.every(p=>!p.prompt))
    assert.equal(data.cast,undefined)
    assert.equal(data.setting,undefined)
    return reply({output_text:JSON.stringify(scene)})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const source=reviewed(text.story.replace(/。|！/g,'$&\n\n').trim())
  for(const p of source.outline.pages)p.prompt='原有浅沟'
  const {id}=await f.api('create',{...source,title:text.title,cast:'浅褐野兔',reference:'data:image/png;base64,'+pixel,
    outline:{...source.outline,setting:{...scene.setting,period:'普罗旺斯'}}})
  const before=await f.api('book/'+id)
  const options={id,textProvider,design:'乡村的小白兔'}
  await assert.rejects(f.api('books/restyle',{...options,design:'风'.repeat(501)}),/画面要求/)
  const made=await f.api('books/restyle',options)
  const after=await f.api('book/'+made.id)
  assert.equal(after.hasReference,false)
  assert.deepEqual(after.book.pages.map(p=>p.text),before.book.pages.map(p=>p.text))
  assert.equal(after.book.style,before.book.style)
  assert.match(after.book.cast,/白毛粉耳/)
  assert.deepEqual(after.book.setting,scene.setting)
  assert.equal(after.editions.length,2)
  assert.deepEqual((await f.api('book/'+id)).book,before.book)
  assert.deepEqual(calls,['/v1/responses'])
})

test('同场景仅在选择后发送参考图，单页重画可沿用本书对应插画',async t=>{
  const requests=[]
  const f=await fixture(t,async(url,key,body)=>{
    const edits=url.pathname.endsWith('/edits')
    if(edits){
      assert(Buffer.from(body).includes(Buffer.from(pixel,'base64')))
      assert(Buffer.from(body).includes('沿用机位'))
    }
    requests.push(edits)
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {outline}=await suggestPlan(text,async()=>JSON.stringify(scene))
  const {id}=await f.api('create',{...text,outline,provider,useScenes:true,draw:true,count:4})
  assert((await f.complete(id)).pages.every(p=>p.image))
  assert.equal(requests.filter(Boolean).length,2)
  await f.restart()
  for(const [page,useScenes,expected] of [[2,false,false],[2,true,true],[1,true,false],[4,true,false]]){
    await f.api('draw',{id,page,useScenes})
    await f.complete(id)
    assert.equal(requests.at(-1),expected)
  }
  assert.equal(requests.length,8)
})

test('旧书按上一幅重画只请求本页，拒绝跨页、整本或已失效的参考图',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    calls.push({path:url.pathname,body:Buffer.from(body)})
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...reviewed('见面。\n\n预备。\n\n起跑。'),provider,count:3,draw:true})
  const {pages}=await f.complete(id)
  const after=(await f.api('book/'+id)).task.id
  const redraw={id,after,page:3,previousImage:pages[1].image}
  for(const patch of [{page:1},{page:undefined},{previousImage:pages[0].image},{after:undefined},{useScenes:true}]){
    await assert.rejects(f.api('draw',{...redraw,...patch}),/上一幅/)
  }
  assert.equal(calls.length,3)
  await f.api('draw',redraw)
  const book=await f.complete(id)
  assert.equal(calls.length,4)
  assert.match(calls[3].path,/images\/edits$/)
  assert(calls[3].body.includes('测试分镜 3'))
  assert(!calls[3].body.includes('测试分镜 2'))
  assert(calls[3].body.includes('固定背景及构图以附图为准'))
  assert(calls[3].body.includes(Buffer.from(pixel,'base64')))
  assert.equal(book.pages[2].prompt,pages[2].prompt)
  assert.notEqual(book.pages[2].image,pages[2].image)
  assert.deepEqual(book.pages.slice(0,2),pages.slice(0,2))
  await writeFile(join(f.library.directory(id),pages[1].image),'不完整的图片')
  await assert.rejects(f.api('draw',{...redraw,after:(await f.api('book/'+id)).task.id}),/未发送/)
  assert.equal(calls.length,4)
})

test('同景偏好绑定服务地址、接口、分组和模型，重试沿用偏好，服务变动时不发图',async t=>{
  const local=new Map(),requests=[]
  globalThis.window=new EventTarget()
  globalThis.localStorage={getItem:key=>local.get(key),setItem:(key,v)=>local.set(key,v),removeItem:key=>local.delete(key)}
  t.after(()=>{delete globalThis.window;delete globalThis.localStorage})
  const f=await fixture(t,async url=>{requests.push(url.pathname);return reply(picture)})
  const {id:provider}=await f.api('configure',config)
  const current=async()=>(await f.api('home')).imageProviders.find(p=>p.id===provider)
  const group=await current()
  const useScenes=sceneKey(group.sceneScope,config.model)
  assert(useScenes)
  assert.equal(sceneChoice(group,config.model),undefined)
  assert.equal(saveSceneChoice(useScenes,true),true)
  assert.equal(sceneChoice(group,config.model),useScenes)
  assert.equal(sceneChoice(group,'other'),undefined)
  assert.doesNotMatch(JSON.stringify([...local]),/studio.invalid|fixture/)
  const {id:other}=await f.api('configure',{...config,name:'备用'})
  const another=(await f.api('home')).imageProviders.find(p=>p.id===other)
  assert.equal(sceneChoice(another,config.model),undefined)
  const {outline}=await suggestPlan(text,async()=>JSON.stringify(scene))
  const {id}=await f.api('create',{...text,outline,provider})
  await f.api('draw',{id,page:1,useScenes})
  await f.complete(id)
  await f.restart()
  const home=await f.api('home')
  const {items}=await prepareRetries(home.shelf,home,f.api)
  assert.equal(items[0].input.useScenes,useScenes)
  await f.api('draw',items[0].input)
  await f.complete(id)
  assert.equal(requests.length,4)
  assert.equal(requests.filter(s=>s.endsWith('/edits')).length,2)
  await assert.rejects(f.api('draw',{id,page:2,useScenes,model:'other'}),/图片服务或模型已变化/)
  for(const patch of [{protocol:'gemini'},{base:'https://studio.invalid/elsewhere',protocol:'images'}]){
    await f.api('configure',{id:provider,...config,...patch})
    assert.equal(sceneChoice(await current(),config.model),undefined)
    await assert.rejects(f.api('draw',{id,page:2,useScenes}),/图片服务或模型已变化/)
    await assert.rejects(f.api('create',{...text,outline,provider,useScenes,draw:true,count:4}),/图片服务或模型已变化/)
  }
  assert.equal(requests.length,4)
  assert.equal((await f.api('home')).shelf.length,1)
  assert.equal(saveSceneChoice(useScenes,false),true)
  assert.equal(sceneChoice(group,config.model),undefined)
})

test('连续三幅逐幅承接，返回原机位用首幅，机位切换和缺页不串图',async()=>{
  const pages=['窗边','窗边','窗边','门外','窗边','窗边',''].map((layout,i)=>({
    num:i+1,prompt:layout?'【场景布局】'+layout+'\n【本页状态】'+(i+1):'无布局'
  }))
  const sources=sceneSources(pages)
  assert.deepEqual([...sources],[[2,1],[3,2],[5,1],[6,5]])
  assert.equal(sceneSources(pages,n=>n!==2).get(3),1)
  assert.equal(sceneSources(pages,n=>n>1).get(5),2)
  const sent=[],saved=new Set(),hold=Promise.withResolvers()
  const queue=new DrawQueue({
    dispatch(task,n){sent.push(n);return String(n)},
    write(task,id,n){saved.add(n);return true},finish(){}
  },{generate:async({prompt})=>prompt===pages[0].prompt?hold.promise:'ok'})
  const loaded=[]
  queue.start('book',1,{id:'service',limit:7},7,pages,true,{sources,load:n=>{loaded.push([n,saved.has(n)]);return 'image'}})
  await tick()
  assert.deepEqual(sent,[1,4,7])
  hold.resolve('ok')
  await tick()
  assert.equal(sent.length,pages.length)
  assert.deepEqual(loaded.map(([n])=>n).sort(),[1,1,2,5])
  assert(loaded.every(([,ready])=>ready))
  assert.equal(queue.progress('book'),undefined)
})

test('场景首图只从对应页读取，不读取其他页、软链接、残缺图或超过 4 MB 的文件',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'picture-book-scene-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=writeImage(dir,1,{format:'png',data:Buffer.from(pixel,'base64')},randomUUID())
  assert.equal(sceneReference(dir,1,file),'data:image/png;base64,'+pixel)
  assert.equal(sceneReference(dir,2,file),undefined)
  assert.equal(sceneReference(dir,1,'../'+file),undefined)
  const alias='001-'+randomUUID()+'.png'
  assert.equal(sceneReference(dir,1,alias),undefined)
  await symlink(file,join(dir,alias))
  assert.equal(sceneReference(dir,1,alias),undefined)
  await writeFile(join(dir,file),Buffer.from(pixel,'base64').subarray(0,16))
  assert.equal(sceneReference(dir,1,file),undefined)
  const png=Buffer.from(pixel,'base64')
  await writeFile(join(dir,file),Buffer.concat([png,Buffer.alloc(4*1024*1024),png]))
  assert.equal(sceneReference(dir,1,file),undefined)
})

test('首图尚未落盘时同场景等待，其他机位可以并行，不能抢跑到下一批',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const sent=[],saved=new Set(),hold=Promise.withResolvers()
  const queue=new DrawQueue({
    dispatch(task,n){sent.push(n);return String(n)},
    write(task,id,n){saved.add(n);return true},
    finish(){}
  },{generate:async({prompt})=>prompt==='1'?hold.promise:'ok'})
  const pages=Array.from({length:21},(_,i)=>({num:i+1,prompt:String(i+1)}))
  const sources=new Map([[2,1],[3,1],[20,1],[21,1]])
  const loaded=[]
  queue.start('book',1,{id:'service',limit:4},4,pages,true,{sources,load:n=>{loaded.push(saved.has(n));return 'image'}})
  await tick()
  assert.deepEqual(sent,[1,...pages.slice(3,19).map(p=>p.num)])
  hold.resolve('ok')
  await tick()
  assert.deepEqual(sent.slice(-3),[2,3,20])
  t.mock.timers.tick(3000)
  await tick()
  assert.equal(sent.at(-1),21)
  assert.deepEqual(loaded,[true,true,true,true])
  assert.equal(queue.progress('book'),undefined)
})

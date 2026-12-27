import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {mkdtemp,rm,writeFile,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture,config,reply,pixel,picture,reviewed} from './fixture.mjs'
import {suggestPlan,prepareBook,rewritePage,rewriteBook} from '../backend/planning.mjs'
import {pageStages} from '../backend/continuity.mjs'
import {sceneSources,splitScene} from '../shared/scene.ts'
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
    assert.deepEqual([...sceneSources(pages)],[[2,1],[3,1]])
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

test('同场景参考首图仅在选择后发送，单页重画可沿用本书对应首图',async t=>{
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

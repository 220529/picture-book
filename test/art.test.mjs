import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture,config,picture,reply,pixel} from './fixture.mjs'
import {artPreferences,rememberArt,pinnedArt,setPin,newFormat,rememberSize} from '../frontend/src/shared/artPreferences.ts'
import {prepareBook,rewritePage,rewriteBook,suggestPlan} from '../backend/planning.mjs'
import {testPrompt,styles,layoutFor,illustration} from '../backend/story.mjs'
import {displayLayout,layoutChoices,layouts,styleChoices,styleFile,freedoms} from '../frontend/src/shared/artChoices.ts'
import {existsSync} from 'node:fs'

test('推荐画风只改变展示顺序，旧编号、可用示意图和换版本时禁选的画风保持一致',()=>{
  const choices=styleChoices(styles,styles[4])
  assert.deepEqual(choices.filter(c=>c.featured).map(c=>c.name),['可爱卡通','温柔水彩','立体动画','轻彩水墨'])
  assert.deepEqual(choices.map(c=>c.key).sort((a,b)=>a-b),styles.map((_,i)=>i))
  assert.deepEqual(choices.filter(c=>c.disabled).map(c=>c.key),[4])
  for(const {name,key,file,use} of choices){
    assert.ok(use)
    assert.equal(illustration({style:key}).style.split('，')[0],name)
    assert.equal(styleFile(styles[key]),file)
    for(const variant of ['','-float','-tall'])
      assert.ok(existsSync(new URL('../frontend/src/shared/illustrations/'+file+variant+'.webp',import.meta.url)))
  }
})

test('旧智能排版和气泡只展示一款，单段短对白、长对白、多段对白和旁白的实际规则一致',()=>{
  assert.deepEqual(layoutChoices.map(o=>o.key),['float','below','space','bubble'])
  assert.equal(layouts.auto,layouts.bubble)
  for(const layout of ['auto','bubble']){
    assert.equal(displayLayout(layout),'bubble')
    for(const [text,expected] of [['小鸟说：“'+'呀'.repeat(14)+'”','bubble'],['“'+'呀'.repeat(15)+'”','below'],['“来！”“好！”','below'],['小鸟飞走了。','below']])
      assert.equal(layoutFor(layout,text),expected)
  }
})

test('三档插画自由度分别传到分镜和试画，保留原文时正文一致',async()=>{
  const story='小鸟飞回家。'
  const intents=new Set()
  for(const {value:freedom} of freedoms){
    const intent=illustration({freedom}).intent
    intents.add(intent)
    assert.ok(testPrompt({freedom,prompt:story}).includes(intent))
    const result=await suggestPlan({story,freedom,adapt:false},async request=>{
      assert.ok(request.includes(intent))
      return JSON.stringify({
        setting:{period:'当代',wardrobe:'动物原貌',places:'树林'},cast:{小鸟:'黄羽毛'},
        views:[{pages:[1],space:'树枝上有一只鸟巢'}],states:[],
        storyline:[{end:1,event:'回家'}],pages:[{num:1,roles:['小鸟'],scene:'小鸟飞向鸟巢。'}]
      })
    })
    assert.equal(result.pages[0].text,story)
  }
  assert.equal(intents.size,3)
})

test('画风与版式可分别固定，导入新故事沿用偏好，恢复已有书稿不重设',async t=>{
  const local=new Map(),tab=new Map()
  const memory=map=>({getItem:key=>map.get(key),setItem:(key,v)=>map.set(key,v),removeItem:key=>map.delete(key)})
  globalThis.localStorage=memory(local)
  globalThis.sessionStorage=memory(tab)
  t.after(()=>{delete globalThis.localStorage;delete globalThis.sessionStorage})
  const print={kind:'print',width:180,height:180,bleed:3}
  rememberSize('1024x1024',print)
  setPin('purpose',{kind:'video',width:1080,height:1920})
  assert.equal(newFormat().size,'1152x2048')
  setPin('purpose',undefined)
  assert.equal(newFormat().size,'1024x1024')
  assert.deepEqual(newFormat().format,print)
  setPin('style',0)
  setPin('layout','auto')
  assert.equal(pinnedArt().layout,'auto')
  assert.equal(displayLayout(artPreferences().layout),'bubble')
  setPin('layout','float')
  rememberArt({style:3,layout:'bubble'})
  assert.deepEqual(artPreferences(),{style:0,layout:'float'})
  setPin('layout',undefined)
  assert.deepEqual(pinnedArt(),{style:0})
  const a=await import('../frontend/src/features/draft.ts?bookA')
  assert.equal(a.draft.text.style,0)
  a.draft.text.style=3
  a.draft.text.story='蓝色的小鸟'
  a.rememberDraft()
  const b=await import('../frontend/src/features/draft.ts?bookB')
  assert.equal(b.draft.text.style,3)
  b.draft.text.adapt=true
  b.importStory('','小鸭睡着了。',0,true)
  assert.equal(b.draft.text.adapt,false)
  assert.equal(b.draft.text.audience,0)
  b.importStory('春天','鹅妈妈回来了。',2)
  assert.equal(b.draft.text.adapt,undefined)
  assert.equal(b.draft.text.style,0)
  assert.equal(b.draft.text.layout,'bubble')
  setPin('style',undefined)
  b.clearDraft()
  assert.equal(b.draft.text.style,3)
})

test('竖屏故事试画采用 9∶16，切换下一次画幅不改已配图的标签',async t=>{
  const requests=[]
  const f=await fixture(t,async(url,key,raw)=>{
    requests.push(JSON.parse(raw))
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const settings={size:'1152x2048',layout:'float'}
  await f.api('test',{id:provider,prompt:'小牛低头',...settings})
  assert.equal(requests[0].size,settings.size)
  assert.match(requests[0].prompt,/自然留白/)
  assert.match(requests[0].prompt,/9∶16/)
  const {id}=await f.api('create',{provider,draw:true,count:1,story:'小牛低头。',outline:{pages:[{end:1,prompt:'小牛低头'}]},...settings})
  await f.complete(id)
  await f.api('drawing',{id,provider,size:'1024x1024'})
  const [entry]=(await f.api('home')).shelf
  assert.equal(entry.size,settings.size)
  assert.equal(entry.layout,settings.layout)
})

test('试画采用本书风格、画幅、角色和构图，单页重写只取相邻页文字与提示词',async()=>{
  const spec={cast:'小兔戴蓝帽',style:1,prefix:'河边的晚霞',layout:'space',size:'1024x1536'}
  const trial=testPrompt({...spec,prompt:'小兔向小鹿挥手。'})
  for(const part of ['小兔戴蓝帽','右侧留出','温柔水彩','竖版','河边的晚霞'])assert(trial.includes(part))
  const page={text:'小兔挥手。',prompt:'原稿'}
  const previous={text:'兔子来到河边。',prompt:'远景。',image:'do-not-send'}
  const next={text:'太阳下山。',prompt:'侧面。'}
  const result=await rewritePage({...spec,style:styles[1],...page,previous,next},async request=>{
    const data=JSON.parse(request.split('\n').at(-1))
    assert(!request.includes('do-not-send'))
    assert.equal(data.previous.prompt,previous.prompt)
    assert.equal(data.next.text,next.text)
    assert.match(data.composition,/右侧留出/)
    assert.equal(data.frame,'竖版')
    assert.equal(data.style,styles[1])
    return '新稿'
  })
  assert.equal(result.prompt,'新稿')
  await assert.rejects(rewritePage({...page,next:{text:'缺少提示词'}},()=>assert.fail()),/相邻/)
  await rewriteBook({...spec,story:page.text,outline:{pages:[{end:1,prompt:'原稿'}]}},async request=>{
    const data=JSON.parse(request.split('\n').at(-1))
    assert.equal(data.artDirection,spec.prefix)
    assert.equal(data.style,styles[1])
    assert.match(data.pages[0].composition,/右侧留出/)
    return JSON.stringify({pages:[{num:1,prompt:'新稿'}]})
  })
})

test('分镜只展开本页角色和画面要求，确认稿和正式生图一致，手改保持原样',async t=>{
  const images=[]
  const cast={小鸭:'灰羽毛、橙色脚掌',小鹅:'白羽毛、绿色围巾'}
  const f=await fixture(t,async(url,key,raw)=>{
    const request=JSON.parse(raw)
    if(url.pathname.endsWith('responses')){
      assert.match(request.input,/roles.*scene/)
      return reply({output_text:JSON.stringify({cast,pages:[
        {end:1,roles:['小鸭'],scene:'近景，小鸭在水面拍翅膀，上方天空留白。'},
        {end:2,roles:['小鹅'],scene:'小鹅歪头，看着脚边的水花。'},
        {end:3,roles:[],scene:'雨后的池面泛起一圈涟漪。'}]})})
    }
    images.push(request.prompt)
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const input={story:'小鸭拍翅膀。小鹅歪头。水面泛起涟漪。',textProvider,layout:'float',style:1,prefix:'初夏清晨',size:'1152x2048'}
  const preview=await f.api('plan-ai',input)
  const [first,second,third]=preview.pages
  for(const part of ['灰羽毛','拍翅膀','自然留白','温柔水彩','初夏清晨','9∶16'])assert(first.prompt.includes(part))
  assert(!first.prompt.includes('绿色围巾'))
  assert(!second.prompt.includes('灰羽毛'))
  assert.match(second.prompt,/绿色围巾/)
  assert.doesNotMatch(third.prompt,/出场角色|小鸭|小鹅/)
  const approved={...input,outline:preview.outline}
  assert.deepEqual(prepareBook(approved).pages,preview.pages)
  const edits=[{num:2,text:second.text,prompt:'手改，小鹅张开翅膀。'}]
  const {id}=await f.api('create',{...approved,provider,edits,count:3,draw:true,concurrency:1,automatic:false})
  const book=await f.complete(id)
  assert.deepEqual(images,[first.prompt,edits[0].prompt,third.prompt])
  assert.deepEqual(book.pages.map(p=>p.prompt),images)
  const revised=await rewriteBook(approved,async()=>JSON.stringify({cast,pages:[
    {num:1,roles:['小鸭'],scene:'小鸭向左划水。'},{num:2,roles:['小鹅'],scene:'小鹅歪头。'},{num:3,roles:[],scene:'雨后水面。'}]}))
  assert.match(revised.edits[0].prompt,/灰羽毛.*\n画面：小鸭向左划水/)
  assert.doesNotMatch(revised.edits[0].prompt,/绿色围巾/)
  await assert.rejects(suggestPlan(input,async()=>JSON.stringify({cast,pages:[{end:3,roles:['陌生角色'],scene:'歪头。'}]})),/角色表/)
})

async function sampleBook(t,count){
  const calls=[]
  const f=await fixture(t,async (url,key,body)=>{
    if(url.pathname.endsWith('responses')){
      const pages=Array.from({length:count},(_,i)=>({end:i+1,link:'扑通！',prompt:'插画 '+(i+1)}))
      return reply({output_text:JSON.stringify({opening:'扑通！',ending:'扑通！',pages})})
    }
    if(url.pathname.endsWith('/edits')){
      assert(Buffer.from(body).includes(Buffer.from(pixel,'base64')))
      calls.push('带参考图')
    }else calls.push(JSON.parse(body).prompt)
    return reply(picture)
  })
  const provider=(await f.api('configure',config)).id
  const textProvider=(await f.api('configure',{...config,kind:'text',model:'writer'})).id
  const id=randomUUID()
  const choice={provider,model:config.model,automatic:true,size:'1024x1024',quality:'medium'}
  const text={title:'鹅宝宝',story:'扑通！'.repeat(count)}
  const target={textProvider,textModel:'writer'}
  await f.api('manuscripts/start',{id,text,choice,target})
  let saved
  for(let i=0;i<100;i++){
    saved=await f.api('manuscripts/open',{id})
    if(saved.plan)break
    await delay(10)
  }
  const ref={id,revision:saved.task.revision}
  const trial=await f.api('manuscripts/trial',{...ref,num:1,choice})
  const ticket=trial.ticket
  const select=(adopted,change={})=>f.api('manuscripts/adopt',{...ref,ticket,choice,adopted,...change})
  const create=change=>f.api('create',{...text,...choice,manuscript:ref,outline:saved.plan.book.outline,
    count,draw:true,adopted:[ticket],...change})
  return {f,id,calls,choice,ref,trial,ticket,select,create}
}

test('采用试画跨重启复用，凭据和图片不进任务摘要，只生成未采用页，重发不重复创建',async t=>{
  const {f,id,calls,choice,ref,trial,ticket,select,create}=await sampleBook(t,3)
  assert.deepEqual(calls,['插画 1'])
  await assert.rejects(select(true,{choice:{...choice,model:'another-model'}}),/不符/)
  ref.revision=(await select(true)).revision
  await f.restart()
  const saved=await f.api('manuscripts/open',{id})
  assert.equal(saved.trials[0].adopted,1)
  assert(!JSON.stringify(saved.trials).includes(pixel))
  assert(!JSON.stringify(await f.api('home')).includes(config.key))
  assert.equal((await f.api('manuscripts/trial-image',{id,ticket})).src,trial.src)
  await assert.rejects(create({adopted:[]}),/不符/)
  await assert.rejects(create({quality:'low'}),/不符/)
  await assert.rejects(create({reference:trial.src}),/不符/)
  await assert.rejects(create({edits:[{num:1,text:'扑通！',prompt:'另一幅画'}]}),/不符/)
  await assert.rejects(f.api('manuscripts/edit',{...ref,num:1,prompt:'不一样',text:'扑通！'}),/取消采用/)
  assert.deepEqual(calls,['插画 1'])
  const book=await create()
  const pages=(await f.complete(book.id)).pages
  assert(pages.every(p=>p.image))
  assert.deepEqual(calls,['插画 1','插画 2','插画 3'])
  assert.deepEqual(await create(),book)
  const details=await f.api('book/'+book.id)
  assert.deepEqual(details.task.pages.map(p=>p.num),[2,3])
  assert.equal(details.imageDetails.length,3)
  const res=await f.send('/books/'+book.id+'/'+pages[0].image)
  assert.equal(Buffer.from(await res.arrayBuffer()).toString('base64'),pixel)
  await assert.rejects(f.api('manuscripts/trial-image',{id,ticket}),/试画已更新/)
})

test('第一张试画同时作为其余页参考图，原图不重画，后续使用参考图接口',async t=>{
  const {f,id,calls,ref,trial,select,create}=await sampleBook(t,2)
  await assert.rejects(select(true,{anchor:'data:image/png;base64,'+pixel.slice(0,14)}))
  ref.revision=(await select(true,{anchor:trial.src})).revision
  await f.restart()
  const saved=await f.api('manuscripts/open',{id})
  assert.equal(saved.reference,trial.src)
  await assert.rejects(f.api('manuscripts/reference',{...ref,reference:null}),/先取消/)
  const book=await create({reference:saved.reference})
  await f.complete(book.id)
  assert.equal((await f.api('book/'+book.id)).hasReference,true)
  assert.deepEqual(calls,['插画 1','带参考图'])
})

test('全部采用时零新请求，允许取消再采用，采用状态受修订号保护',async t=>{
  const {f,calls,ref,select,create}=await sampleBook(t,1)
  const first=await select(true)
  await assert.rejects(select(false),/更新/)
  ref.revision=first.revision
  ref.revision=(await select(false)).revision
  ref.revision=(await select(true)).revision
  const {id}=await create()
  assert.equal((await f.api('book/'+id)).task.state,'completed')
  assert.equal((await f.api('home')).shelf[0].ready,1)
  assert.deepEqual(calls,['插画 1'])
})

test('同名书稿用途和画幅独立，重启后保留，成书后不随绘图设置改变',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,raw)=>{
    calls.push(JSON.parse(raw))
    return reply({output_text:JSON.stringify({pages:[{end:1,prompt:'小鹅出门。'}]})})
  })
  const {id:provider}=await f.api('configure',config)
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const text={title:'小鹅',story:'小鹅从家里出来了。'}
  const choice={provider,model:config.model,size:'1024x1024'}
  const target={textProvider,textModel:'writer'}
  const paper={kind:'print',width:190,height:180,bleed:2.5}
  const custom={kind:'custom',width:1600,height:1600}
  await assert.rejects(f.api('manuscripts/start',{id:randomUUID(),text,target,choice:{...choice,format:{...paper,bleed:-1}}}),/尺寸/)
  for(const format of [paper,custom]){
    const id=randomUUID()
    await f.api('manuscripts/start',{id,text,target,choice:{...choice,format:{...format,private:'not-saved'}}})
    for(let i=0;i<100;i++){
      if((await f.api('manuscripts/open',{id})).plan)break
      await delay(10)
    }
  }
  await f.restart()
  const tasks=(await f.api('home')).manuscripts
  assert.deepEqual(tasks.map(t=>t.format),[custom,paper])
  assert.deepEqual(tasks.map(t=>t.size),[choice.size,choice.size])
  for(const task of tasks){
    const saved=await f.api('manuscripts/open',{id:task.id})
    assert.deepEqual(saved.choice.format,task.format)
    const input={...text,...saved.choice,outline:saved.plan.book.outline}
    await assert.rejects(f.api('create',{...input,format:{kind:'print'}}),/尺寸/)
    const {id}=await f.api('create',input)
    await f.api('drawing',{id,provider,size:'1152x2048'})
    assert.deepEqual((await f.api('book/'+id)).book.format,task.format)
  }
  await f.restart()
  assert.deepEqual((await f.api('home')).shelf.map(b=>b.format),[paper,custom])
  assert.equal(calls.length,2)
})

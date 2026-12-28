import {test} from 'node:test'
import assert from 'node:assert/strict'
import {storyBrief} from '../backend/chat/writing.ts'
import {prepareBook,rewritePage,suggestPlan} from '../backend/planning.mjs'
import {drawingNotes} from '../backend/illustration.mjs'
import {crossingState,pageStages} from '../backend/continuity.mjs'
import {fitReadingText} from '../shared/floatText.ts'
import {inspectionSet} from '../shared/inspection.ts'
import {fixture,config,reply,reviewed,pixel,picture} from './fixture.mjs'

test('口述版、指定版本与锁定原文分开，分镜约束只对本页可见角色与道具生效',async()=>{
  assert.match(storyBrief('三只小猪'),/猪妈妈有三个孩子/)
  assert.doesNotMatch(storyBrief('《三只小猪》英国传统完整版'),/猪妈妈有三个孩子/)
  assert.match(storyBrief('龟兔赛跑'),/先让乌龟越过终点线/)
  const story='猪妈妈有三个儿子。小猪听见屋顶响了。'
  const options={story,adapt:false,layout:'float'}
  const plan=await suggestPlan(options,async prompt=>{
    for(const s of ['不靠改变耳形','损坏后碎片','逐次增加','保持到醒来','只听到动静','"finish":null'])assert.ok(prompt.includes(s),s)
    return JSON.stringify({
      setting:{period:'乡间',wardrobe:'自然体态',places:'木屋'},cast:{小猪:'粉色',狼:'灰色'},
      views:[{pages:[1],space:'山边的草屋和烟囱。'},{pages:[2],space:'室内壁炉，黑灰落下。'}],states:[],
      storyline:[{end:1,event:'出门'},{end:2,event:'倾听'}],
      pages:[{num:1,roles:['小猪'],scene:'小猪躺在草地上。'},{num:2,roles:['小猪'],scene:'小猪抱头看门闩。'}]
    })
  })
  assert.equal(plan.source,story)
  const [a,b]=plan.pages.map(p=>p.prompt)
  assert.match(a,/只有一对宽短.*分趾蹄形.*腹部只留一道外轮廓/)
  assert.match(a,/不透明的自然背景/)
  assert.doesNotMatch(a,/狼|炉膛|门闩|黑灰/)
  assert.match(b,/头两侧各一只.*墙面实心连续.*拱口以内.*拱顶内侧.*门框固定槽/)
  assert.doesNotMatch(b,/狼|腹部只留/)
  assert.deepEqual(prepareBook({...options,outline:plan.outline}).pages,plan.pages)
  const revised=await rewritePage(plan.pages[0],async request=>{
    assert.doesNotMatch(request,/腹部只留一道外轮廓/)
    return '小猪站起来。\n【画面核对】胡乱添加兔子'
  })
  assert.equal(revised.prompt.match(/【画面核对】/g).length,1)
  assert.doesNotMatch(revised.prompt,/兔子|腹部只留/)
  assert.match(drawingNotes('小兔侧卧在草地'),/耳根错开/)
  assert.match(drawingNotes('乌龟抬前脚，狐狸挥手'),/最多一只前爪着地.*后胯.*腹甲连续/)
  assert.doesNotMatch(drawingNotes('乌龟听见灌木后兔子的声音。','乌龟：绿色背甲'),/兔|长耳/)
  assert.equal(drawingNotes('蜗牛在马路边看猫头鹰。'),'')
})

test('同一根树干下，接近、已过线与还没过线的选手分别定位，避免提前宣布胜负',()=>{
  const scene={views:[{pages:[1,2],sight:'here',space:'粗树根紧挨白线右端。'}],states:[],
    pages:[{roles:['小鹿'],finish:{before:['小鹿'],after:[]}},
      {roles:['小鹿','小熊'],finish:{before:['小熊'],after:['小鹿']}}]}
  const [a,b]=pageStages(scene)
  assert.match(a,/小鹿全身仍在来路一侧/)
  assert.doesNotMatch(a,/小熊|最后一只脚/)
  assert.match(b,/小熊全身仍在来路一侧.*小鹿全身和所有脚都在终点线另一侧.*露出一段路面/)
  for(const bad of [{before:['小兔'],after:[]},{before:['小鹿'],after:['小鹿']},{before:[],after:[]},{after:'小鹿'}])
    assert.throws(()=>pageStages({...scene,pages:[{...scene.pages[0],finish:bad},scene.pages[1]]}),/场景布局/)
  for(const sight of ['hidden','far','back'])assert.throws(()=>pageStages({...scene,views:[{...scene.views[0],sight}]}),/场景布局/)
  const page={roles:['乌龟','兔子'],scene:'树下是一道终点线。'}
  assert.match(crossingState('乌龟爬过了终点线。',page),/^乌龟全身和所有脚/)
  for(const line of ['乌龟爬过了终点线？','“乌龟爬过了终点线。”','乌龟还没爬过终点线。','兔子跑到树下。','小鹿冲过了终点线。'])
    assert.equal(crossingState(line,page),'')
  assert.throws(()=>crossingState('乌龟爬过了终点线。',{...page,finish:{before:['乌龟'],after:[]}}),/矛盾/)
})

test('长对白完整显示，按屏幕余量使用外边距、紧凑行距或独立正文区，极长文本有滚动提示',()=>{
  const style={setProperty(key,val){this[key]=val}}
  let height=105
  const span={dataset:{},parentElement:{style},
    get clientHeight(){return Math.min(this.scrollHeight,this.dataset.margin==='true'?200:this.dataset.fit==='caption'?170:100)},
    get scrollHeight(){return height-(this.dataset.fit?10:0)}}
  fitReadingText(span,250,0)
  assert.equal(span.dataset.fit,'compact')
  height=165
  fitReadingText(span,250,0)
  assert.equal(span.dataset.fit,'caption')
  assert.equal(style['--caption-height'],'155px')
  assert.equal(span.dataset.scroll,undefined)
  height=300
  fitReadingText(span,250,0)
  assert.equal(span.dataset.scroll,'true')
  height=160
  fitReadingText(span,250,220)
  assert.deepEqual(span.dataset,{margin:'true'})
  height=50
  fitReadingText(span,250,0)
  assert.deepEqual(span.dataset,{margin:'false'})
})

test('检查只取当前插画和最多两张对照图，跨镜头保留同场景来源，未配图不引用',()=>{
  const pages=['家','路上','河边','家','河边'].map((place,i)=>({num:i+1,image:'图'+i,prompt:'【场景布局】'+place}))
  const set=n=>inspectionSet(pages,n).map(p=>p.num)
  assert.deepEqual(set(4),[4,1,3])
  assert.deepEqual(set(2),[2,1,3])
  pages[0].image=null
  assert.deepEqual(set(4),[4,3,5])
  assert.deepEqual(set(1),[])
})

for(const protocol of ['responses','chat'])test(protocol+' 看图校对按次发送真实图片、正文与意图，拒绝过期结果、不重试、不改书',async t=>{
  const calls=[]
  const answer={num:2,status:'发现问题',evidence:'白线在小鹿正前方。',fix:'让四只蹄子都落在线的另一侧。'}
  let response=answer
  let onSend
  const f=await fixture(t,async(url,key,body)=>{
    if(url.pathname.endsWith('/images/generations'))return reply(picture)
    calls.push(JSON.parse(body))
    onSend?.()
    const content=JSON.stringify(response)
    return reply(protocol==='responses'?{output_text:content}:{choices:[{message:{content}}]})
  })
  const {id:provider}=await f.api('configure',config)
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'vision',protocol})
  const {id}=await f.api('create',{...reviewed('起跑。\n\n小鹿冲过了终点线。\n\n小熊追上来。'),provider,count:3,draw:true})
  const book=await f.complete(id)
  const {base,model}= (await f.api('home')).textProviders[0]
  const pages=inspectionSet(book.pages,2).map(({num,prompt,text,image})=>({num,prompt,text,image,src:'data:image/png;base64,'+pixel}))
  const input={id,textProvider,base,model,protocol,num:2,pages}
  const inspect=patch=>f.api('books/inspect',{...input,...patch})
  assert.equal(pages.length,3)
  assert.equal(calls.length,0)
  assert.deepEqual(await inspect(),answer)
  const sent=calls[0]
  const parts=protocol==='responses'?sent.input[0].content:sent.messages[0].content
  if(protocol==='responses')assert.equal(sent.store,false)
  assert.equal(parts.length,7)
  assert.match(parts[0].text,/提示词不能作为已画出的证据/)
  for(const [i,p] of pages.entries()){
    assert.deepEqual(JSON.parse(parts[1+i*2].text),{num:p.num,prompt:p.prompt,text:p.text})
    const block=parts[2+i*2]
    assert.equal(protocol==='responses'?block.image_url:block.image_url.url,p.src)
  }
  assert.equal(sent.tools,undefined)
  assert.deepEqual((await f.api('book/'+id)).book,book)
  for(const patch of [{base:'https://other.invalid/v1'},{model:'other'},{textProvider:undefined},{pages:pages.slice(1)},
    {pages:pages.map(p=>({...p,text:'变更'}))},{pages:pages.map(p=>({...p,src:'https://example.invalid/image'}))}]){
    await assert.rejects(inspect(patch))
  }
  assert.equal(calls.length,1)
  for(const bad of [{num:1},{evidence:''},{fix:''},{status:'完成'},{evidence:config.key}]){
    response={...answer,...bad}
    await assert.rejects(inspect(),/完整看图结果/)
  }
  assert.equal(calls.length,6)
  response=answer
  onSend=()=>f.db.prepare('UPDATE pages SET text=? WHERE book=? AND num=1').run('新稿。',id)
  await assert.rejects(inspect(),/对照图已变化/)
  assert.equal(calls.length,7)
})

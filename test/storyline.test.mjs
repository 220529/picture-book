import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fixture,config,reply,picture} from './fixture.mjs'
import {prepareBook,suggestPlan,rewritePage,rewriteBook} from '../backend/planning.mjs'
import {storyAnchors} from '../backend/storyline.mjs'
import {storyUnits} from '../shared/pagination.ts'
import {settingLine} from '../shared/visualSetting.ts'
import {currentPreview} from '../frontend/src/features/draft.ts'
import {storyNeedsReview} from '../shared/storyReview.ts'

const text={title:'风筝',story:'清早，阿乐带上风筝。\n\n邻居们一起帮他牵着长长的线。\n\n风筝飞上了天！',adapt:true,audience:1,style:0}
const setting={period:'海港小镇',wardrobe:'水手衫，远处路人也穿帆布衣',places:'只有木帆船与石码头'}
const alternate={period:'雪山脚下',wardrobe:'呢子大衣与手织围巾',places:'木屋和石道'}
const audit={opening:'邻居帮阿乐',ending:'飞上了天',setting,cast:{邻居们:'穿蓝色帆布衫的街坊'},
  views:[{pages:[1,2],space:'左侧木码头延伸向蓝色海面'}],states:[],
  storyline:[{end:2,event:'邻居帮忙放风筝'},{end:3,event:'飞起来了'}],
  pages:[{num:1,reading:'邻居帮阿乐放风筝。',roles:['邻居们'],scene:'街坊牵起长线。'},
    {num:2,reading:null,roles:[],link:'风筝飞上了天',scene:'风筝在空中高飞。'}]}
const complete=async()=>JSON.stringify(audit)
const checkSetting=(pages,s)=>pages.forEach(p=>{
  assert(p.prompt.startsWith(settingLine(s)))
  assert.equal(p.prompt.match(/【全书画面设定】/g).length,1)
})
test('先梳理情节再写共读稿，跨段翻页、原文断点和画面一一对应',async()=>{
  let called=0
  const book=await suggestPlan(text,async request=>{
    called++
    assert.match(request,/先分析故事线/)
    assert.match(request,/情节和翻页点定好以后/)
    assert.doesNotMatch(request,/连续的关键动作或转场就另起一页/)
    assert.match(request,/远景人物/)
    assert.deepEqual(JSON.parse(request.split('\n').at(-1)).units.map(([,s])=>s),['清早，阿乐带上风筝。','邻居们一起帮他牵着长长的线。','风筝飞上了天！'])
    return complete()
  })
  assert.equal(called,1)
  assert.deepEqual(book.outline.pages.map(p=>p.end),[3,4])
  assert.equal(book.original,text.story)
  assert.equal(book.pages.map(p=>p.original??p.text).join(''),text.story)
  assert.equal(book.source,'邻居帮阿乐放风筝。\n\n风筝飞上了天！')
  assert.equal(book.outline.pages[0].event,audit.storyline[0].event)
  assert.equal(storyNeedsReview(book),false)
  assert.deepEqual(prepareBook({...text,outline:book.outline}).pages,book.pages)
  assert.equal(currentPreview({book,input:text},{...text,adapt:false}),undefined)
  checkSetting(book.pages,setting)
  assert(!book.pages[1].prompt.includes('蓝色帆布衫'))
  const locked={...text,targetPages:2,pageEnds:[3,4]}
  const kept=await suggestPlan({...locked,adapt:false},async request=>{
    assert.match(request,/用户已锁定分页/)
    assert.doesNotMatch(request,/孩子翻页多看懂了什么/)
    return JSON.stringify({...audit,storyline:[{end:3,event:'出发'},{end:4,event:'飞上天'}]})
  })
  assert.equal(kept.source,text.story)
  assert.equal(kept.original,undefined)
  assert.equal(kept.pages[0].text.endsWith('线。\n\n'),true)
  assert.deepEqual(storyAnchors(storyUnits('一阵风\n一场雨\n彩虹出现'),text).ends,[1,2,3])
})

test('自动分页尊重情节安排，长场景能同页，短故事能分开尝试和揭晓，单段允许补清主语',async()=>{
  async function narrate(story,turns){
    const manuscript={...text,story,title:''}
    const book=await suggestPlan(manuscript,async request=>{
      assert.match(request,/像老师给孩子讲故事/)
      assert.match(request,/孩子翻页多看懂了什么.*合并.*可见的答案.*保留翻页/)
      assert.doesNotMatch(request,/每页约|每幅共读约|必须恰好返回|建议的 end/)
      return JSON.stringify({setting,cast:{},views:[{pages:turns.map((_,i)=>i+1),space:'花园'}],states:[],storyline:turns.map(([end,event])=>({end,event})),
        pages:turns.map(([,event,reading],i)=>({num:i+1,reading,scene:event,roles:[]}))})
    })
    assert.equal(book.pages.map(p=>p.original??p.text).join(''),story)
    assert.equal(prepareBook({...manuscript,outline:book.outline}).source,book.source)
    return book
  }
  const long=await narrate('小兔在一片花丛里睡着了。身边是金灿灿的花。一朵挨着一朵。花瓣上还有圆溜溜的露珠。小兔的小鼻尖也沾了一颗亮晶晶的露珠。',[
    [5,'小兔在花丛中睡着了','小兔睡在花丛里，鼻尖上还挂着一颗小露珠呢！']
  ])
  const short=await narrate('咚咚！是小熊吗？门外喵了一声。是小猫！',[
    [2,'听见敲门，猜是小熊','咚咚！小熊，是你吗？'],
    [3,'门外传来猫叫','门外传来一声“喵——”。'],
    [4,'小猫来了',null]
  ])
  assert(long.original.length>short.original.length)
  assert.equal(long.pages.length,1)
  assert.equal(short.pages.length,3)
  assert.equal(short.pages[1].text,'门外传来一声“喵——”。')
  assert.equal(short.pages[2].text,'是小猫！')
  const single=storyUnits('铃响了，小兔开门，门口没人。')
  assert(storyAnchors(single,text).ends.length>1)
})

test('拒绝故事线截断、错序、画面缺失和设定不完整，不会自动调用第二次',async()=>{
  for(const bad of [
    {storyline:undefined},{storyline:[audit.storyline[0]]},
    {storyline:[audit.storyline[0],audit.storyline[0]]},
    {storyline:[audit.storyline[1],audit.storyline[0]]},
    {pages:[audit.pages[0]]},{setting:{period:'山谷'}},
    {pages:[{...audit.pages[0],end:3},audit.pages[1]]},
    {pages:[{...audit.pages[0],num:2},audit.pages[1]]},
    {pages:[{...audit.pages[0],reading:undefined},audit.pages[1]]},
    {pages:[{...audit.pages[0],reading:'   '},audit.pages[1]]},
    {pages:[{...audit.pages[0],reading:'风筝'.repeat(3001)},audit.pages[1]]}
  ]){
    let count=0
    await assert.rejects(suggestPlan(text,async()=>{count++;return JSON.stringify({...audit,...bad})}),/故事线|画面设定|共读/)
    assert.equal(count,1)
  }
  await assert.rejects(suggestPlan({...text,adapt:'false'},()=>assert.fail()),/共读文字/)
})

test('保留全书设定，单页重写、整书重写、成书和试画使用相同的衣饰约束',async()=>{
  const book=await suggestPlan(text,complete)
  const next=await rewritePage({...book.pages[0],setting},async req=>{
    assert.deepEqual(JSON.parse(req.split('\n').at(-1)).setting,setting)
    return '孩子提着风筝。'
  })
  checkSetting([next],setting)
  const all=await rewriteBook({...text,outline:book.outline},async req=>{
    const data=JSON.parse(req.split('\n').at(-1))
    assert.deepEqual(data.setting,setting)
    assert(!data.pages[0].prompt.includes('【全书画面设定】'))
    return JSON.stringify({setting:alternate,views:audit.views,states:[],cast:audit.cast,
      pages:[{num:1,scene:'手中的线。',roles:['邻居们']},{num:2,scene:'高空的风筝。',roles:[]}]})
  })
  checkSetting(all.edits,setting)
})

test('书稿原文、共读稿与全书设定分别保存，旧设定不能覆盖新值，已配插图不被自动替换',async t=>{
  const requests=[]
  const f=await fixture(t,async(url,key,body)=>{
    if(url.pathname.endsWith('responses'))return reply({output_text:await complete()})
    requests.push(JSON.parse(body))
    return reply(picture)
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id:provider}=await f.api('configure',config)
  const id=randomUUID(),choice={provider,model:config.model,size:'1536x1024'}
  await f.api('manuscripts/start',{id,text,choice,target:{textProvider}})
  for(let tries=0;tries<80;tries++){
    const {task}=await f.api('manuscripts/open',{id})
    if(task.state==='ready')break
    await delay(10)
  }
  const updated=await f.api('manuscripts/setting',{id,revision:1,setting:alternate})
  checkSetting(updated.plan.book.pages,alternate)
  const reference={id,revision:updated.revision}
  const trial=await f.api('manuscripts/trial',{...reference,num:1,choice})
  assert.equal(requests[0].prompt,updated.plan.book.pages[0].prompt)
  assert(trial.ticket)
  const {outline}=updated.plan.book
  const body={...text,...choice,outline,manuscript:reference}
  const pages=structuredClone(outline.pages)
  pages[0].reading='完全不同。'
  await assert.rejects(f.api('create',{...body,outline:{...outline,pages}}),/正文或分页/)
  await assert.rejects(f.api('create',{...body,outline:{...outline,setting}}),/全书画面设定/)
  const made=await f.api('create',{...body,count:2,draw:true})
  const first=await f.complete(made.id)
  checkSetting(first.pages,alternate)
  assert.equal(requests.length,3)
  await f.api('books/setting',{id:made.id,setting,before:alternate})
  await assert.rejects(f.api('books/setting',{id:made.id,setting:alternate,before:alternate}),/设定已更新/)
  assert.equal(requests.length,3)
  await f.restart()
  const {book,folder}=await f.api('book/'+made.id)
  assert.deepEqual(book.pages.map(p=>p.image),first.pages.map(p=>p.image))
  assert.equal(book.original,text.story)
  assert.equal(book.source,book.pages.map(p=>p.text).join(''))
  assert.equal(await readFile(join(f.root,'books',folder,'story.txt'),'utf8'),book.source)
  checkSetting(book.pages,setting)
  assert.deepEqual(book.setting,setting)
})

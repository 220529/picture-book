import {test} from 'node:test'
import assert from 'node:assert/strict'
import {suggestPlan} from '../backend/planning.mjs'
import {writingGuide,storyUnits} from '../backend/story.mjs'
import {storyBrief} from '../backend/chat/writing.ts'
import {addPassages,reviewStory,storyIssueCount,storyNeedsReview} from '../shared/storyReview.ts'
import {currentPreview} from '../frontend/src/features/draft.ts'
import {fixture,config,reply} from './fixture.mjs'

const lines=['小兔想去河对岸。','树后传来一阵响声……','河狸放下了木板。','小兔点了点头。']
const cast={小兔:'白毛',河狸:'棕毛'}
const input={title:'过河',story:lines.join('\n\n'),cast:'小兔：白毛'}
const evidence=text=>({
  cast,opening:text[0],ending:text.at(-1),
  pages:text.map((line,i)=>({end:i+1,link:line,roles:[],scene:'河边的草地'}))
})
const positions=notes=>notes.map(n=>[n.kind,n.num])

test('聊天和按书名写故事按年龄控制篇幅，用户原文与明确改写要求优先',async t=>{
  const storyLengths=['80–200 字','200–400 字','400–800 字','600–1200 字']
  for(let age=0;age<4;age++){
    const rules=writingGuide(age)
    assert.doesNotMatch(rules,/全篇约|用一个可见的小动作收尾/)
    for(const phrase of ['不预设总字数和页数','忠于原版','按共读年龄安排原创和经典故事','第一次出场','高潮之后','最后怎么样了'])assert(rules.includes(phrase))
    assert(storyBrief('过河',age).includes(storyLengths[age]))
  }
  const prompts=[]
  const f=await fixture(t,async(url,key,body)=>{
    prompts.push(JSON.parse(body).input)
    return reply({output_text:prompts.length===1?input.story:JSON.stringify({kind:'story',title:input.title,text:input.story})})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const byTitle=await f.api('write',{title:input.title,textProvider})
  const {history,text}=await f.api('chat',{message:'讲过河的故事',textProvider})
  assert.equal(byTitle.text,input.story)
  assert.equal(text,input.story)
  assert.match(prompts[0],/400–800 字/)
  assert.match(prompts[1],/独立续篇仅在用户明确要求完整版时纳入/)
  await f.api('chat',{textProvider,message:'补上过河的过程',sourceIndex:1,
    conversation:{day:history.day,id:history.active.id,revision:2}})
  assert.equal(prompts.length,3)
  for(const prompt of prompts)assert(prompt.includes(writingGuide()))
  assert.doesNotMatch(prompts[2],/400–800 字/)
  assert.doesNotMatch(prompts[0],/全新中文/)
  assert.match(prompts[1],/默认保留原文/)
  assert.match(prompts[1],/无法核实.*提供原文/)
  assert.match(prompts[2],/主动选择的改写/)
  assert.equal(JSON.parse(prompts[2].split('\n').at(-1)).story,input.story)
})

test('即使模型照抄正文表示通过，翻页后新角色凭空行动、末页只有回应动作也会提醒',async()=>{
  let requests=0
  const book=await suggestPlan(input,async prompt=>{
    requests++
    assert.match(prompt,/每页内部和翻页处/)
    assert.match(prompt,/对照开头的处境/)
    assert.match(prompt,/页数由情节决定/)
    assert.doesNotMatch(prompt,/最多\s*48/)
    return JSON.stringify(evidence(lines))
  })
  assert.equal(requests,1)
  assert.deepEqual(positions(book.storyNotes),[['衔接',3],['结尾',4]])
  assert.match(book.storyNotes[0].reason,/河狸/)
  assert.equal(book.pages.map(p=>p.text).join(''),input.story)
  assert(storyNeedsReview(book))
})

test('交代过出场与结果，允许留悬念、重复称呼和安静的末页',async()=>{
  for(const middle of [['树后传来一阵响声……','河狸从树后跑出来了。'],['河狸也来了。','树后传来一阵响声……']]){
    const text=[lines[0],...middle,lines[2],'小兔踩着木板过了河。',lines[3]]
    const book=await suggestPlan({...input,story:text.join('\n')},async()=>JSON.stringify({...evidence(text),ending:text.at(-2)}))
    assert.deepEqual(book.storyNotes,[])
    assert(!storyNeedsReview(book))
  }
})

test('缺少核对、错页、图中才有的事件和半途停止均不当作完整故事',()=>{
  const pages=['早晨小狗出门，','它走到了湖边。','对岸有人在喊……'].map((text,i)=>({num:i+1,text}))
  const audit={opening:'画面里有一封信',pages:[{},{link:pages[1].text},{link:pages[0].text}],ending:pages[2].text}
  const notes=reviewStory(pages,'',audit)
  assert.deepEqual(positions(notes),[['开头',1],['衔接',2],['衔接',3],['结尾',3]])
  assert.match(notes[1].reason,/半句话/)
  assert.match(notes.at(-1).reason,/悬念/)
  assert.equal(storyIssueCount(notes),2)
  assert.equal(reviewStory(pages,'',{pages:[]}).length,4)
  assert(storyNeedsReview({}))
})

test('引文只差空白、引号和全半角可核对，漏引、概括和错页只在详情注明',()=>{
  const pages=['小蝌蚪想找妈妈。','“找到了！”\n\n小蝌蚪们高兴地叫。','他们天天跟着妈妈去捉虫。']
    .map((text,i)=>({num:i+1,text}))
  const audit={opening:'小蝌蚪',pages:[{},{link:'"找到了!" 小蝌蚪们高兴地叫。'},{link:'天天跟着妈妈'}],ending:'跟着妈妈去捉虫'}
  assert.deepEqual(reviewStory(pages,'',audit),[])
  const notes=reviewStory(pages,'',{...audit,pages:[{},{},{link:'小蝌蚪想找妈妈'}],ending:'小蝌蚪笑了。'})
  assert.deepEqual(positions(notes),[['衔接',2],['衔接',3],['结尾',3]])
  assert(notes.every(n=>n.unverified))
  assert(!storyNeedsReview({storyNotes:notes}))
  assert.equal(storyIssueCount([{kind:'结尾',num:3,reason:'分镜缺少可核实的原句。开头的愿望有了什么结果？'}]),0)
  assert.equal(storyIssueCount([...notes,{kind:'开头',num:1,reason:'谁要找妈妈？'}]),1)
})

test('补句只在明确采用后按页插入，保留相同原句和段落，正文变更后须重新分镜',async()=>{
  const text=['快回来！','快回来！']
  const draft={title:'风筝',story:text.join('\n\n')}
  assert.equal(storyUnits(draft.story).length,2)
  const audit=evidence(text)
  audit.opening={reason:'谁在叫？',addition:'风筝飞走了。'}
  audit.pages[1].link={reason:'这次是谁？',addition:'弟弟也喊。'}
  audit.ending={reason:'风筝呢？',addition:'风筝落回手心。'}
  const book=await suggestPlan(draft,async()=>JSON.stringify(audit))
  const plan={input:draft,book}
  assert.equal(book.source,draft.story)
  assert.equal(addPassages(book.pages,[]),draft.story)
  assert.equal(currentPreview(plan,draft).storyNotes.length,3)
  assert(!JSON.stringify(book.outline).includes('弟弟也喊'))
  assert.equal(addPassages(book.pages,book.storyNotes),'风筝飞走了。\n\n快回来！\n\n弟弟也喊。\n\n快回来！\n\n风筝落回手心。')
  const story=addPassages(book.pages,[{...book.storyNotes[1],addition:'妹妹也喊。'},{...book.storyNotes[2],addition:'  '}])
  assert.equal(story,'快回来！\n\n妹妹也喊。\n\n快回来！')
  assert.equal(currentPreview(plan,{...draft,story}),undefined)
  assert.equal(book.source,draft.story)
})

test('指定分镜数不裁减原文，不沿用旧分镜，错误页数不当作成功', async()=>{
  const text={...input,targetPages:2}
  const plan={input,book:{pages:[]}}
  assert.equal(currentPreview(plan,text),undefined)
  for(const invalid of [0,-1,1.1,1000,null,'2']){
    await assert.rejects(suggestPlan({...input,targetPages:invalid},()=>assert.fail()),/整数/)
  }
  await assert.rejects(suggestPlan(text,async()=>JSON.stringify(evidence(lines))),/指定了 2 幅.*返回 4 幅/)
  const {storyUnits,suggestEnds}=await import('../shared/pagination.ts')
  const units=storyUnits('小羊问：“去哪儿？”\n妈妈说：“去河边。”\n\n第二天，小羊醒了。')
  const ends=suggestEnds(units,2)
  assert.equal(units.slice(0,ends[0]).join('').trim(),'小羊问：“去哪儿？”\n妈妈说：“去河边。”')
  for(let i=1;i<=units.length;i++){
    const cuts=suggestEnds(units,i)
    assert.equal(cuts.length,i)
    assert.equal(cuts.at(-1),units.length)
    assert(cuts.every((n,j)=>n>(cuts[j-1]??0)))
  }
})

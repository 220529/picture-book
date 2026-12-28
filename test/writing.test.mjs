import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chatPrompt} from '../backend/chat/replies.ts'
import {storyBrief} from '../backend/chat/writing.ts'
import {hasStoryText} from '../frontend/src/shared/storyText.ts'
import {writingHint} from '../shared/storyLength.ts'
import {config,fixture,reply} from './fixture.mjs'

const pair=(title,content)=>[{role:'user',content:title},{role:'assistant',title,content}]
const history=[...pair('晨露','晨露落在荷叶上，像一颗小小的钻石。'),...pair('晚风','小狐狸第一次勇敢地走过了木桥。')]
const payload=prompt=>JSON.parse(prompt.split('\n').at(-1))
const ref=h=>({day:h.day,id:h.active.id,revision:h.active.messages.length})

test('连续输入四个故事名，历史完整可回看，聊天与按书名写作使用同一主线，每次仅请求一次',async t=>{
  const calls=[]
  const f=await fixture(t,async(url,key,body)=>{
    const request=JSON.parse(body)
    calls.push(request)
    const data=payload(request.input)
    const title=data.title??data.at(-1).content
    const text='模拟成稿标记，故事主角安然回家。'
    return reply({output_text:data.title?text:JSON.stringify({kind:'story',title,text})})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'demo'})
  let chat
  for(const [title,cue] of [['龟兔赛跑','反超'],['灰姑娘','试鞋相认'],['海的女儿','空气的女儿'],['三只小猪','两个哥哥逃进弟弟的砖房']]){
    const result=await f.api('chat',{message:title,textProvider,search:true,conversation:chat&&ref(chat)})
    chat=result.history
    assert.equal(chat.active.messages.length,calls.length*2)
    const {input,tools}=calls.at(-1)
    assert.deepEqual(tools,[{type:'web_search'}])
    assert.deepEqual(payload(input),[{role:'user',content:title}])
    assert.ok(input.includes(cue))
    assert.match(input,/400–800 字/)
    assert.doesNotMatch(input,/模拟成稿标记/)
  }
  await f.api('write',{title:'三只小猪',textProvider})
  assert.equal(calls.length,5)
  for(const {input} of calls.slice(-2)){
    assert.ok(input.includes(storyBrief('三只小猪',2)))
    assert.match(input,/兄弟合力赶走狼/)
    assert.doesNotMatch(input,/试鞋相认|空气的女儿/)
  }
  const saved=await f.api('chats',ref(chat))
  assert.deepEqual(saved.active.messages,chat.active.messages)
})

test('年龄提示与两处写作约定一致，原创、经典和未列入示例的故事均适用',()=>{
  for(const [age,range] of ['80–200 字','200–400 字','400–800 字','600–1200 字'].entries()){
    assert.ok(writingHint(age).includes(range))
    for(const title of ['龟兔赛跑','小红帽','请写一篇有标题、有结尾的原创绘本故事，主题是大雨后的森林']){
      const prompt=chatPrompt(history,title,age)
      assert.ok(prompt.includes(storyBrief(title,age)))
      assert.ok(prompt.includes(range))
      assert.match(prompt,/复杂故事为讲清因果可稍长/)
      assert.doesNotMatch(prompt,/木桥/)
    }
  }
  assert.doesNotMatch(chatPrompt(history,'请写一个关于《三只小猪》的原创故事'),/两个哥哥逃进/)
})

test('明确要求传统完整版、作者版本、篇幅、时长或提供正文时不加冲突的默认要求',()=>{
  for(const question of ['三只小猪，讲一下英国传统完整版','请按雅各布斯原版讲《三只小猪》','《三只小猪》，指定译本','按英国传统完整版讲三只小猪','《三只小猪》英国传统完整版']){
    const prompt=chatPrompt(history,question)
    assert.match(prompt,/按指定版本核对/)
    assert.doesNotMatch(prompt,/两个哥哥逃进|400–800 字|木桥/)
    assert.deepEqual(payload(prompt),[{role:'user',content:question}])
  }
  for(const question of ['灰姑娘，适合睡前讲，五分钟左右。','请讲一下《灰姑娘》，1100 字以内']){
    const prompt=chatPrompt(history,question)
    assert.match(prompt,/试鞋相认/)
    assert.doesNotMatch(prompt,/400–800 字|木桥/)
  }
  const original='请保留原文。\n\n风从山顶来。\n\n树叶在沙沙响。'
  const prompt=chatPrompt([],original)
  assert.equal(payload(prompt)[0].content,original)
  assert.doesNotMatch(prompt,/400–800 字/)
})

test('本轮指定听众年龄优先，角色年龄不改变共读年龄',()=>{
  const young=chatPrompt(history,'请讲一个适合三岁孩子听的三只小猪',2)
  assert.match(young,/适合 3 岁亲子共读/)
  assert.match(young,/200–400 字/)
  assert.match(young,/弟弟的砖房/)
  assert.doesNotMatch(young,/木桥|400–800 字/)
  const role=chatPrompt(history,'写一个关于三岁小熊的故事',2)
  assert.match(role,/400–800 字/)
  assert.doesNotMatch(role,/200–400 字/)
})

test('新作品只沿用用户明确的后续偏好，助手自己承诺的篇幅不会成为规则',()=>{
  const prior=[...history,{role:'user',content:'以后都写得幽默一点。'},{role:'assistant',content:'以后只写130字。'}]
  for(const q of ['《星桥》','另写《月光火车》','再讲一个灰姑娘','我想听三只小猪','狼来了','请按当前共读年龄讲一个经典故事。故事名是三只小猪']){
    const prompt=chatPrompt(prior,q)
    assert.deepEqual(payload(prompt),[{role:'user',content:q}])
    assert.match(prompt,/幽默一点/)
    assert.match(prompt,/400–800 字/)
    assert.doesNotMatch(prompt,/130字|木桥|荷叶/)
  }
  const limit=[...history,{role:'user',content:'今后都写300字左右。'},{role:'assistant',content:'好的。'}]
  const prompt=chatPrompt(limit,'《星桥》')
  assert.match(prompt,/300字/)
  assert.doesNotMatch(prompt,/400–800 字/)
})

test('追问、自然语言改稿和类似推荐沿用当前稿，指名修改可回看旧稿，多篇比较保留多轮',()=>{
  for(const q of ['这个故事太长了','它为何变勇敢？','把结尾改得温馨一点','再给我推荐几个类似的','再短一点','短一些','按原版写','再讲一遍','讲得太长了','故事太长了','我想听短一点的','要300字','主角是谁']){
    const prompt=chatPrompt(history,q)
    assert.deepEqual(payload(prompt),[...history.slice(2),{role:'user',content:q}],q)
    assert.doesNotMatch(prompt,/400–800 字/)
  }
  const change='《晨露》改成儿歌版，60字'
  assert.deepEqual(payload(chatPrompt(history,change)),[...history.slice(0,2),{role:'user',content:change}])
  const compare='这两篇有什么区别？'
  assert.deepEqual(payload(chatPrompt(history,compare)),[...history,{role:'user',content:compare}])
})

test('单个书名不显示用原文制作，粘贴正文可直接带入',()=>{
  for(const input of ['小红帽','《三只小猪》','帮我找三只小猪。','《龟兔赛跑》，讲 3 分钟',''])assert.equal(hasStoryText(input),false)
  for(const input of ['小猫回家了。','太阳落山了。\n小猫也回家了。','熊'.repeat(61)])assert.equal(hasStoryText(input),true)
})

test('自然语言找书会换故事，追查出处和版本仍能看到当前稿',()=>{
  for(const q of ['帮我找一下《三只小猪》','请帮我搜三只小猪','查一下龟兔赛跑','找找小红帽','帮我查《小红帽》，讲 3 分钟']){
    const prompt=chatPrompt(history,q,2,undefined,true)
    assert.deepEqual(payload(prompt),[{role:'user',content:q}],q)
    assert.match(prompt,/优先联网查找可靠来源/)
    assert.match(prompt,/找不到对应故事.*请用户补充作者/)
    if(q.includes('三只小猪'))assert.match(prompt,/砖房/)
  }
  for(const q of ['帮我查一下出处','查一下原文','查一下这本的来源','它是哪个版本？','帮我找类似的故事']){
    const prompt=chatPrompt(history,q)
    assert.deepEqual(payload(prompt),[...history.slice(2),{role:'user',content:q}],q)
    assert.match(prompt,/本次无法搜索网页/)
  }
})

test('讲述、创作和改稿与搜索来源分开记录，旧回复不补猜版本',async t=>{
  const answers=['retell','create','create','unknown'].map(storyMode=>JSON.stringify({
    kind:'story',title:'风车',storyMode,text:'小猪搭好了风车，风车在山坡上转了起来。'
  }))
  const f=await fixture(t,async()=>reply({output_text:answers.shift()}))
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'demo'})
  let chat
  for(const [message,mode,sourceIndex] of [['风车','retell'],['请创作关于一座风车的故事','create'],['改写','revise',1],['再讲一遍',undefined]]){
    const result=await f.api('chat',{message,textProvider,search:false,conversation:chat&&ref(chat),sourceIndex})
    chat=result.history
    assert.equal(result.storyMode,mode)
    assert.equal(result.searched,sourceIndex===undefined?false:undefined)
    assert.equal(chat.active.messages.at(-1).sources,undefined)
  }
  const saved=await f.api('chats',ref(chat))
  assert.deepEqual(saved.active.messages.filter(m=>m.title).map(m=>m.storyMode),['retell','create','revise',undefined])
  assert.equal(answers.length,0)
})

test('按书名查找时只填故事正文，澄清、无匹配和误创作均不写入',async t=>{
  const content='山坡上，小狐狸推开了小木门。'
  const outputs=[
    JSON.stringify({kind:'story',storyMode:'retell',title:'小木门',text:content}),
    JSON.stringify({kind:'chat',text:'同名的故事有几篇，请问作者是谁？'}),
    JSON.stringify({kind:'story',storyMode:'create',title:'小木门',text:content}),
    '暂时没有找到这个故事。'
  ]
  const f=await fixture(t,async()=>reply({output_text:outputs.shift()}))
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'demo'})
  const find=()=>f.api('write',{title:'小木门',textProvider})
  assert.equal((await find()).text,content)
  for(let i=0;i<3;i++)await assert.rejects(find,/补充作者、版本/)
  assert.equal(outputs.length,0)
})

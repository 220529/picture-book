import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {fixture,config,picture,pixel,reply,story,reviewed} from './fixture.mjs'
import {createHttpServer} from '../backend/http/server.mjs'
import {renderBook} from '../backend/story.mjs'
import {materialize,prepareBook} from '../backend/planning.mjs'

test('默认 4–5 岁，各年龄分页要求交给模型，保留对白和原文',async t=>{
  const requests=[]
  const f=await fixture(t,async(url,key,body)=>{
    const {input}=JSON.parse(body)
    requests.push(input)
    const {units}=JSON.parse(input.split('\n').at(-1))
    assert(units[0][1].includes('你醒了吗？太阳公公！'))
    return reply({output_text:JSON.stringify({pages:[
      {end:1,prompt:'公鸡抬头。'},{end:units.length,prompt:'阳光洒在树上。'}]})})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const home=await f.api('home')
  assert.equal(home.audiences[home.defaultAudience],'4–5 岁')
  const story='小公鸡问：“你醒了吗？太阳公公！”风没有回答。树叶轻轻摇晃。\n\n太阳终于出来了。'
  for(const [i,age] of home.audiences.entries()){
    const {pages}=await f.api('plan-ai',{story,textProvider,audience:i===home.defaultAudience?undefined:i,layout:'auto'})
    assert(requests[i].includes(age)&&requests[i].includes(home.ageHints[i]))
    assert.equal(pages.map(p=>p.text).join(''),story)
    assert.equal(pages[0].prompt,'公鸡抬头。')
  }
})

test('目录识别输出类型和服务档位，DeepSeek 单次改模型与推理不更改分组',async t=>{
  const sent=[]
  const f=await fixture(t,async(url,key,body)=>{
    if(!body)return reply({data:[
      {id:'sketch-pro',output_modalities:['image']},
      {id:'writer',output_modalities:['text'],effort:{supported_levels:['low','max']}},
      {id:key},{id:'other',output_modalities:['audio']}
    ]})
    sent.push([url.pathname,JSON.parse(body)])
    return reply({choices:[{message:{content:'小兔子蹦呀蹦。'}}]})
  })
  const {id}=await f.api('configure',{...config,kind:'text',model:'writer',protocol:'deepseek',reasoningEffort:'low'})
  const image=await f.api('configure',config)
  assert.deepEqual(await f.api('catalog',{kind:'text',id}),{models:['writer'],levels:{writer:['low','max']}})
  assert.deepEqual((await f.api('catalog',image)).models,['sketch-pro'])
  await f.api('write',{textProvider:id,textModel:'writer-two',effort:'max',title:'小兔'})
  await f.api('write',{textProvider:id,title:'小兔'})
  assert.equal(sent[0][0],'/v1/chat/completions')
  assert.equal(sent[0][1].model,'writer-two')
  assert.equal(sent[0][1].reasoning_effort,'max')
  assert.equal(sent[0][1].max_tokens,3200)
  assert.match(sent[0][1].messages[0].content,/4–5 岁/)
  assert.equal(sent[1][1].model,'writer')
  assert.equal(sent[1][1].reasoning_effort,'low')
  assert.deepEqual(sent[0][1].thinking,{type:'enabled'})
  await f.api('write',{textProvider:id,effort:'none',title:'小兔'})
  assert.deepEqual(sent[2][1].thinking,{type:'disabled'})
  assert.equal(sent[2][1].reasoning_effort,undefined)
  assert.equal(JSON.parse(await readFile(f.file,'utf8')).text.default,id)
})

test('分镜仅展示模型返回的本页角色和提示词，长对白回退到图下',()=>{
  const book=materialize({story:'小兔跑了。小鹿来了。',layout:'space'},{
    cast:'小兔：绿色围巾；小鹿：红色毛衣',
    pages:[{end:1,prompt:'戴绿色围巾的小兔在跑，右侧留出空白。',question:'你跑起来是什么样？'},{end:2,prompt:'小鹿在跑。'}]})
  assert(!('question' in book.pages[0]))
  assert.match(book.pages[0].prompt,/绿色围巾/)
  assert(!book.pages[0].prompt.includes('红色毛衣'))
  assert.match(book.pages[0].prompt,/留出/)
  assert.equal(book.pages[0].prompt,'戴绿色围巾的小兔在跑，右侧留出空白。')
  const example=prepareBook(reviewed('小兔问：“你好呀！”小鹿点头。\n\n小兔说：“这是一个有点长的故事，大家都来听听好不好？”'))
  assert.equal(example.pages[0].layout,'bubble')
  assert.equal(example.pages[1].layout,'below')
  assert(!renderBook(example).includes('class="layer"'))
  example.pages[0].image='page.png'
  example.pages[0].question='<script>bad()</script>'
  const html=renderBook(example)
  assert.match(html,/class="layer" hidden>你好呀！/)
  assert.match(html,/class="short">小兔问。小鹿点头。/)
  assert(!html.includes('一起想一想'))
  assert(!html.includes('<script>bad()'))
})

test('单页编辑只更新本书原文和提示词，旧页面拒绝覆盖，不发图',async t=>{
  const requests=[]
  const f=await fixture(t,async(u,k,body)=>{
    requests.push(JSON.parse(body).prompt)
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const original=await f.api('plan',story)
  const edits=[{num:1,text:original.pages[0].text,prompt:'安静的森林。'}]
  const {id}=await f.api('create',{...story,provider,edits})
  const first=(await f.complete(id)).pages[0]
  assert.equal(first.prompt,edits[0].prompt)
  const edit={id,page:1,before:first,text:'小鹿跑来。\n\n',prompt:'修改过的插画。',question:'你会怎么做？'}
  await f.api('edit',edit)
  await assert.rejects(f.api('edit',edit),/状态已变/)
  assert.deepEqual(requests,[])
  await f.restart()
  const folder=join(f.root,'books',story.title)
  assert.equal(await readFile(join(folder,'story.txt'),'utf8'),edit.text+original.pages[1].text)
  assert(!(await readFile(join(folder,'index.html'),'utf8')).includes(edit.question))
  assert(!('question' in (await f.complete(id)).pages[0]))
  await f.api('draw',{id,page:1})
  const page=(await f.complete(id)).pages[0]
  assert.deepEqual(requests,[edit.prompt])
  await f.api('edit',{...edit,before:page,prompt:'换一片草地。'})
  assert.equal((await f.complete(id)).pages[0].image,page.image)
  assert.equal(requests.length,1)
})

test('全书重写按页数和页码验收，单页优化只请求文本',async t=>{
  const results=[
    {pages:[{num:2,prompt:'错页'},{num:1,prompt:'顺序错了'}]},
    {pages:[{num:1,prompt:'第一幅'},{num:2,prompt:'第二幅'}]},
    '第三个版本'
  ]
  const f=await fixture(t,async u=>{
    assert.equal(u.pathname,'/v1/responses')
    const item=results.shift()
    return reply({output_text:typeof item==='string'?item:JSON.stringify(item)})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const input={...story,textProvider,all:true}
  await assert.rejects(f.api('rewrite',input),/顺序/)
  const {edits}=await f.api('rewrite',input)
  const {pages}=await f.api('plan',{...story,edits})
  assert.deepEqual(pages.map(p=>p.prompt),['第一幅','第二幅'])
  assert.equal(pages.map(p=>p.text).join(''),story.story)
  assert.equal((await f.api('rewrite',{...pages[0],textProvider})).prompt,'第三个版本')
  assert.equal(results.length,0)
})

test('Gemini 全屏试画发送 9:16 和画质，提示词要求为正文留白',async t=>{
  let payload
  const f=await fixture(t,async(url,key,body)=>{
    payload=JSON.parse(body)
    return reply({candidates:[{content:{parts:[{inlineData:{data:pixel,mimeType:'image/png'}}]}}]})
  })
  const {id}=await f.api('configure',{...config,model:'illustrator',protocol:'gemini'})
  await f.api('test',{id,size:'1152x2048',quality:'2K',layout:'float',prompt:'小熊在池塘边。'})
  assert.deepEqual(payload.generationConfig.imageConfig,{aspectRatio:'9:16',imageSize:'2K'})
  assert.match(payload.contents[0].parts[0].text,/自然留白/)
})

test('Gemini 原生图片使用参考图和原生尺寸，自动并发受组限额约束，私有信息不导出',async t=>{
  const gate=Promise.withResolvers()
  const calls=[]
  const f=await fixture(t,async(url,key,body,signal,type,google)=>{
    calls.push({url,request:JSON.parse(body),google})
    await gate.promise
    return reply({candidates:[{content:{parts:[{inlineData:{data:pixel,mimeType:'image/png'}}]}}]})
  })
  const {id:provider}=await f.api('configure',{...config,model:'illustrator',protocol:'gemini',limit:1})
  const reference='data:image/png;base64,'+pixel
  const {id}=await f.api('create',{...story,provider,size:'1024x1536',quality:'2K',reference,draw:true,count:2})
  const pending=await f.api('book/'+id)
  assert.equal(pending.hasReference,true)
  assert(!JSON.stringify(pending).includes(pixel))
  assert.equal(pending.progress.concurrency,2)
  assert.equal(pending.progress.active.length,1)
  gate.resolve()
  await f.complete(id)
  assert.equal(calls.length,2)
  for(const {url,request,google} of calls){
    assert(google)
    assert.equal(url.pathname,'/v1/models/illustrator:generateContent')
    assert.deepEqual(request.generationConfig.imageConfig,{aspectRatio:'2:3',imageSize:'2K'})
    assert.equal(request.contents[0].parts[1].inlineData.data,pixel)
  }
  await f.restart()
  const {imageDetails,hasReference}=await f.api('book/'+id)
  assert(hasReference)
  assert.equal(imageDetails.length,2)
  assert.equal(imageDetails[0].origin,config.base)
  assert.equal(imageDetails[0].bytes,Buffer.from(pixel,'base64').length)
  assert(imageDetails[0].finished>=imageDetails[0].started)
  const exported=await readFile(join(f.root,'books',story.title,'book.json'),'utf8')
  for(const forbidden of [config.key,config.base,pixel,provider])assert(!exported.includes(forbidden))
  await f.api('draw',{id,page:1,useReference:false})
  await f.complete(id)
  assert.equal(calls[2].request.contents[0].parts.length,1)
})

test('试画按原提示词，正式任务和试画传递一致的尺寸、画质及角色参考图',async t=>{
  const requests=[]
  const f=await fixture(t,async(url,key,body,signal,type)=>{
    const form=await new Response(body,{headers:{'content-type':type}}).formData()
    requests.push([url.pathname,form.get('prompt'),form.get('size'),form.get('quality'),form.get('image').size])
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const input={size:'1536x864',quality:'medium',reference:'data:image/png;base64,'+pixel}
  const prompt='一只在打招呼的小兔。'
  await f.api('test',{...input,id:provider,exact:true,prompt})
  const {id}=await f.api('create',{...input,...reviewed('你好。'),edits:[{num:1,text:'你好。',prompt}],provider,draw:true,count:1})
  await f.complete(id)
  assert.deepEqual(requests,[...Array(2).fill(['/v1/images/edits',prompt,input.size,input.quality,Buffer.from(pixel,'base64').length])])
})

test('localhost 和 IPv4 本机地址分别允许同源写入，拒绝未知 Host 和交叉来源',async()=>{
  const server=createHttpServer({post:{'/api/plan':()=>({ok:true})}})
  const status=(host,origin)=>new Promise(resolve=>{
    const req={socket:{localPort:47821},headers:{host,origin,'content-type':'application/json'},method:'POST',
      url:'/api/plan',setEncoding(){},async *[Symbol.asyncIterator](){yield '{}'}}
    const res={setHeader(){},once(){},writeHead(code){this.code=code;return this},end(){resolve(this.code)}}
    server.emit('request',req,res)
  })
  for(const name of ['localhost','127.0.0.1']){
    const host=name+':47821'
    assert.equal(await status(host,'http://'+host),200)
    assert.equal(await status(host,'http://other.invalid'),403)
  }
  assert.equal(await status('other.invalid:47821','http://other.invalid:47821'),403)
})

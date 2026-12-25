import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {build} from '../backend/server.mjs'
import {plan,renderBook} from '../backend/story.mjs'
import {settings,parseResult} from '../backend/provider.mjs'

const story={title:'花园',story:'小兔坐在树下，问：“蝴蝶！你要去哪儿？”\n\n蝴蝶停在一朵蒲公英上。“我在等你。”'}
const config={name:'画室',base:'https://studio.invalid',key:'fake-fixture-only',model:'gpt-image-2'}
const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const picture={data:[{b64_json:pixel}],quality:'medium'}
const reply=(body,statusCode=200)=>Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{statusCode})

async function fixture(t,connect){
  const root=await mkdtemp(join(tmpdir(),'picture-book-test-'))
  const secrets=new Map()
  const keys={get(id,base){const item=secrets.get(id);assert.equal(base,item.base);return item.key},
    set(id,base,key){secrets.set(id,{base,key})}, remove(id){secrets.delete(id)}}
  let server,origin
  async function close(){
    if(server?.listening)await new Promise(r=>server.close(r))
  }
  async function restart(){
    await close()
    server=build({root,keys,connect}).server.listen(0,'127.0.0.1')
    await once(server,'listening')
    origin='http://127.0.0.1:'+server.address().port
  }
  await restart()
  t.after(async()=>{await close();await rm(root,{recursive:true,force:true})})
  const send=(url,body,source=origin)=>fetch(origin+url,body?{method:'POST',
    headers:{'Content-Type':'application/json',origin:source},body:JSON.stringify(body)}:{})
  const api=async(path,body)=>{
    const res=await send('/api/'+path,body)
    const json=await res.json()
    if(!res.ok)throw Error(json.error)
    return json
  }
  async function complete(id){
    for(let n=0;n<80;n++){
      const state=await api('book/'+id)
      if(!state.progress)return state.book
      await delay(10)
    }
    throw Error('任务未结束')
  }
  return {api,send,restart,root,complete,secrets}
}
test('按原文分页，双引号不拆开，离线书转义标题与正文',()=>{
  const p=plan(story)
  assert.equal(p.pages.length,2)
  assert.equal(p.pages.map(x=>x.text).join(''),story.story)
  assert(p.pages[0].text.includes('“蝴蝶！你要去哪儿？”'))
  assert(!p.pages[0].prompt.includes('蒲公英'))
  const html=renderBook(plan({title:'</title><script>1</script>',story:'<img src=a onerror=x>'}))
  assert(!html.includes('<img src=a'))
  assert(!html.includes('<script>1'))
  assert.throws(()=>plan({story:' '}))
})
test('中转列表为空时可回退，明确禁止地址中的凭据',()=>{
  assert.deepEqual(parseResult({data:[{id:'text-only'}]},false),{models:[]})
  assert.equal(settings(config).base,'https://studio.invalid/v1')
  for(const base of ['https://127.0.0.1/v1','http://studio.invalid','https://u@studio.invalid','https://studio.invalid/?key=test'])assert.throws(()=>settings({...config,base}))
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
  assert.equal(state.providers.length,2)
  assert.equal(state.providers[0].id,b.id)
  assert(!JSON.stringify(state).includes(config.key))
  assert(!(await readFile(join(f.root,'books.sqlite'))).includes(config.key))
  const input={...a,base:config.base,key:'',model:'my-image'}
  assert.deepEqual((await f.api('models',input)).models,['gpt-image-2'])
  await assert.rejects(f.api('models',{...input,base:'https://another.invalid'}),/Key/)
  await f.api('configure',input)
  assert.equal((await f.api('home')).providers[0].model,'my-image')
  await f.api('remove',a)
  assert(!f.secrets.has(a.id))
  assert.equal((await f.api('home')).providers[0].current,1)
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
  const folder=join(f.root,'books',id)
  assert.equal((await readFile(join(folder,first.pages[0].image))).toString('base64'),pixel)
  const html=await readFile(join(folder,'index.html'),'utf8')
  assert(html.includes(third.pages[0].image))
  assert.equal(await (await f.send('/books/'+id+'/index.html')).text(),html)
  assert.equal((await f.send('/books/'+id+'/'+third.pages[0].image)).status,200)
  assert.equal(await readFile(join(folder,'story.txt'),'utf8'),story.story)
  assert(!(await readFile(join(folder,'book.json'))).includes(config.key))
})
test('无 Key 可离线保存草稿，跨站调用和读取数据库被拒绝',async t=>{
  const f=await fixture(t,async()=>assert.fail())
  assert.equal((await f.send('/api/create',story,'https://other.invalid')).status,403)
  assert.equal((await f.send('/data/books.sqlite')).status,404)
  const {id}=await f.api('create',story)
  const book=await f.complete(id)
  assert.equal(book.pages[0].image,null)
  assert.equal((await f.api('home')).shelf[0].ready,0)
})
test('重复提交被拒绝，终止等待后没有自动重试',async t=>{
  let count=0
  const f=await fixture(t,async(url,key,body,signal)=>{
    count++
    await delay(2000,undefined,{signal})
    return reply(picture)
  })
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...story,provider,draw:true,count:2})
  await assert.rejects(f.api('draw',{id,provider}),/已有任务/)
  await f.api('stop',{id})
  assert.match((await f.complete(id)).pages[0].error,/已停止/)
  assert.equal(count,1)
})

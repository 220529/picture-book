import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { DrawQueue } from '../backend/drawing/queue.ts'
import { ModelService } from '../backend/models/service.ts'
import { createImageClient } from '../backend/provider.mjs'

const provider = { id: 'shared', limit: 1, base: 'https://studio.invalid/v1', model: 'demo', key: 'fixture' }
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const page = { num: 1, prompt: '一朵花' }

test('自动绘制等本批全部落盘，间隔 3 秒自动续画，等待中允许其他任务使用名额',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const events=[],hold=Promise.withResolvers()
  const queue=new DrawQueue({
    dispatch(task,num){events.push(num);return 'image-'+num},
    write(){return true},
    finish(task){events.push('done'+task)},
  },{generate:async({prompt})=>prompt==='1'?hold.promise:'image'})
  const pages=Array.from({length:41},(_,i)=>({num:i+1,prompt:String(i+1)}))
  queue.start('book',1,{...provider,limit:3},20,pages)
  assert.equal(queue.progress('book').active.length,3)
  await nextTurn()
  assert.equal(queue.progress('book').done,19)
  assert.equal(queue.progress('book').active[0].num,1)
  t.mock.timers.tick(5000)
  assert.equal(events.length,20)
  hold.resolve('image')
  await nextTurn()
  assert.deepEqual(queue.progress('book').batch,{current:1,total:3,resting:true})
  assert.throws(()=>queue.start('book',2,provider,1,[page]),/已有任务/)
  queue.start('other',2,provider,1,[{...page,num:99}])
  await nextTurn()
  assert.deepEqual(events.slice(20),[99,'done2'])
  queue.whenIdle(()=>events.push('idle'))
  t.mock.timers.tick(2999)
  assert.equal(events.length,22)
  t.mock.timers.tick(1)
  assert.deepEqual(queue.progress('book').batch,{current:2,total:3,resting:false})
  await nextTurn()
  assert.equal(queue.progress('book').done,40)
  assert.equal(queue.progress('book').waiting,1)
  t.mock.timers.tick(3000)
  await nextTurn()
  assert.deepEqual(events,[...pages.slice(0,20).map(p=>p.num),99,'done2',...pages.slice(20).map(p=>p.num),'done1','idle'])
  assert.equal(queue.progress('book'),undefined)
})

test('整批重试中远程失败计入批次进度，停止和本地写入异常仍暂停',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for(const mode of ['continue','stop','disk']){
    const calls=[]
    const queue=new DrawQueue({
      dispatch(task,num){calls.push(num);return 'id'},
      write(){return true},pause(){},finish(){},
      fail(task,num,reason,rejected,proceed){assert.equal(proceed,true);return mode!=='disk'}
    },{generate:async({prompt})=>{if(prompt==='1')throw Error('timeout');return 'image'}})
    const pages=Array.from({length:21},(_,i)=>({num:i+1,prompt:String(i+1)}))
    queue.start('book',1,provider,1,pages,true,undefined,true)
    await nextTurn()
    if(mode==='disk'){assert.equal(calls.length,1);continue}
    assert.equal(queue.progress('book').batch.resting,true)
    assert.equal(queue.progress('book').failed,1)
    assert.equal(queue.progress('book').done,19)
    assert.equal(calls.length,20)
    if(mode==='stop')queue.stop('book')
    t.mock.timers.tick(3000)
    await nextTurn()
    assert.equal(calls.length,mode==='stop'?20:21)
    assert.equal(queue.progress('book'),undefined)
  }
})

test('批次间停止或本批发生异常时不再发送剩余页',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for(const stop of [true,false]){
    const calls=[],events=[]
    const queue=new DrawQueue({
      dispatch(task,num){calls.push(num);return 'id'},
      write(){return true},
      pause(job,status){events.push(status)},
      fail(){events.push('failed')},
      finish(){events.push('finished')},
    },{generate:async({prompt})=>{
      if(!stop&&prompt==='20')throw Error('timeout')
      return 'image'
    }})
    const pages=Array.from({length:39},(_,i)=>({num:i+1,prompt:String(i+1)}))
    queue.start('book',1,{...provider,limit:20},20,pages)
    await nextTurn()
    if(stop)queue.stop('book')
    t.mock.timers.tick(10000)
    await nextTurn()
    assert.equal(calls.length,20)
    assert.deepEqual(events,[stop?'stopped':'failed','finished'])
    assert.equal(queue.progress('book'),undefined)
  }
})

test('试画占用分组名额，释放后绘制排队页，书库在最后一页写入后关闭', async () => {
  const gate = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const events = []
  const queue = new DrawQueue({
    dispatch(job, num) { events.push(['dispatch',job,num]); return 'file-id' },
    write(job, id, num, image, token) { events.push(['write', job, id, num, image, token]); return true },
    finish(job) { events.push(['finish',job]) },
    fail() { events.push('unexpected failure') },
  }, {
    trial: () => gate.promise,
    async generate(input) { events.push(input.prompt); return '画好了' },
  })
  const trial = queue.trial(provider.id, provider, new AbortController())
  queue.start('book', 1, provider, 1, [page])
  assert.equal(queue.progress('book').waiting, 1)
  assert.equal(queue.status().tests.length, 1)
  queue.whenIdle(() => { events.push('closed'); closed.resolve() })
  assert.deepEqual(events, [])
  gate.resolve('试画完成')
  assert.equal(await trial, '试画完成')
  await closed.promise
  assert.deepEqual(events, [['dispatch',1,1], page.prompt, ['write',1,'book',1,'画好了','file-id'], ['finish',1], 'closed'])
  assert.deepEqual(queue.status(), {jobs: [], tests: []})
})

test('同一文本组互斥，异常后释放，图片同名分组仍可单独修改', async () => {
  const gate = Promise.withResolvers()
  const providers = { text: () => provider, configure: input => input.id }
  const queue = { inUse: () => false }
  const models = new ModelService(providers, queue, {}, {check: () => gate.promise})
  const pending = models.testText({})
  const text = {id: provider.id, kind: 'text'}
  await assert.rejects(models.testText({}), /正在处理文本/)
  assert.throws(() => models.configure(text), /正在使用/)
  assert.deepEqual(models.configure({...text, kind: 'image'}), {id: provider.id})
  gate.reject(Error('离线模拟异常'))
  await assert.rejects(pending, /模拟异常/)
  assert.deepEqual(models.configure(text), {id: provider.id})
})

test('图片分批解析，正式页直接传二进制，试画返回 data URL，单次解析失败不影响后续请求', async () => {
  const body = Buffer.from(JSON.stringify({data: [{b64_json: png}]}))
  let calls = 0
  const images = createImageClient(async () => {
    const parts = ++calls === 1 ? [Buffer.from('{')] : [body.subarray(0, 7), body.subarray(7)]
    return Object.assign(Readable.from(parts), {statusCode: 200})
  })
  const args = [{...provider, prompt: page.prompt}, new AbortController(), () => {}]
  const invalid = assert.rejects(images.generate(...args), /完整的 JSON/)
  let saved = false
  const generated = images.generate(...args).then(result => { saved = true; return result })
  const preview = images.trial(...args)
  await invalid
  assert.equal(saved, false)
  await nextTurn()
  const image = await generated
  assert.equal(image.format, 'png')
  assert.equal(image.data.toString('base64'), png)
  assert.equal((await preview).src, 'data:image/png;base64,' + png)
  assert.equal(calls, 3)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readFile, writeFile, rename, mkdir, rmdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { Library } from '../backend/library.mjs'
import { config, fixture, picture, pixel, reply, story } from './fixture.mjs'

function interrupt(phase, count) {
  return root => {
    const worker = fileURLToPath(new URL('./crash-worker.mjs', import.meta.url))
    const result = spawnSync(process.execPath, [worker, root, phase], {timeout:10000, encoding:'utf8', env:{}})
    assert.equal(result.signal, 'SIGKILL', result.stderr)
    assert.equal(result.stdout, String(count))
  }
}

test('进程在排队时退出，重启不派发，手动续画恢复原分组、模型和并发数', async t => {
  let calls = 0
  const f = await fixture(t, async()=>{calls++;return reply(picture)}, interrupt('queued',0))
  const {shelf:[entry], jobs} = await f.api('home')
  const {id} = entry
  assert.equal(entry.taskState, 'interrupted')
  assert.equal(entry.reviewCount, 0)
  assert.deepEqual(jobs, [])
  const {task,drawing,reviews} = await f.api('book/'+id)
  assert.deepEqual(task.pages, [{num:1,state:'queued',started:null,finished:null}])
  assert.deepEqual(drawing, {provider:task.provider,model:config.model,concurrency:1})
  assert.deepEqual(reviews, [])
  await f.restart()
  assert.equal(calls,0)
  await f.api('draw',{id,after:task.id})
  assert((await f.complete(id)).pages[0].image)
  assert.equal(calls,1)
})

test('进程在第二页请求中退出，续画只发第三页，跨任务核对且拒绝重复确认', async t => {
  const prompts = []
  const f = await fixture(t, async(_url,_key,body)=>{
    prompts.push(JSON.parse(body).prompt)
    return reply(picture)
  }, interrupt('sending',2))
  const {shelf:[{id,reviewCount,ready}]} = await f.api('home')
  assert.equal(ready,1)
  assert.equal(reviewCount,1)
  const {task,book,reviews} = await f.api('book/'+id)
  assert.equal(task.state,'interrupted')
  assert.deepEqual(task.pages.map(p=>p.state), ['saved','unknown','queued'])
  assert.deepEqual(reviews.map(r=>[r.num,r.job,r.provider]),[[2,task.id,task.provider]])
  await f.restart()
  assert.deepEqual((await f.api('book/'+id)).task, task)
  await assert.rejects(f.api('draw',{id,page:2}),/核对/)
  await assert.rejects(f.api('draw',{id,reviewJob:task.id}),/核对/)
  await assert.rejects(f.api('keep',{id,page:2,reviewJob:task.id}),/状态/)
  assert.deepEqual(prompts,[])
  await f.api('draw',{id,after:task.id})
  const partial = await f.complete(id)
  assert.deepEqual(prompts,[book.pages[2].prompt])
  assert.equal(partial.pages[0].image,book.pages[0].image)
  assert.equal(partial.pages[1].image,null)
  await f.restart()
  const current = await f.api('book/'+id)
  assert.deepEqual(current.reviews,reviews)
  await assert.rejects(f.api('draw',{id}),/核对/)
  await assert.rejects(f.api('draw',{id,page:2,reviewJob:current.task.id}),/核对/)
  await assert.rejects(f.api('draw',{id,page:1,after:task.id}),/更新的绘制/)
  const retry = {id,page:2,reviewJob:task.id}
  await f.api('draw',retry)
  assert((await f.complete(id)).pages.every(p=>p.image&&!p.error))
  await assert.rejects(f.api('draw',retry),/核对/)
  assert.deepEqual(prompts,[book.pages[2].prompt,book.pages[1].prompt])
  assert.equal((await f.api('home')).shelf[0].reviewCount,0)
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[])
})

for (const [phase,label] of [['renamed','图片改名后、数据库提交前'],['committed','数据库提交后、离线导出前']]) {
  test(label+'退出，重启补齐原结果与离线文件，零次重发', async t => {
    let calls = 0
    const f = await fixture(t, async()=>{calls++;return reply(picture)}, interrupt(phase,1))
    const {id} = (await f.api('home')).shelf[0]
    const {book,task,reviews,folder,exportPending} = await f.api('book/'+id)
    const file = book.pages[0].image
    assert.equal(task.state,'completed')
    assert.equal(task.pages[0].state,'saved')
    assert.deepEqual(reviews,[])
    assert.equal(exportPending,false)
    const dir = join(f.root,'books',folder)
    assert.equal((await readFile(join(dir,file))).toString('base64'),pixel)
    const json = await readFile(join(dir,'book.json'),'utf8')
    assert.equal(JSON.parse(json).pages[0].image,file)
    assert(!json.includes(task.provider))
    assert(!json.includes('reviewed'))
    assert((await readFile(join(dir,'index.html'),'utf8')).includes(file))
    await f.restart()
    assert.equal((await f.complete(id)).pages[0].image,file)
    await assert.rejects(f.api('draw',{id}),/没有待画/)
    assert.equal(calls,0)
  })
}

test('中断后只找到残缺文件和完整临时文件，仍需核对且不重发', async t => {
  let calls = 0
  const f = await fixture(t,async()=>{calls++;return reply(picture)},async root=>{
    interrupt('renamed',1)(root)
    const db = new DatabaseSync(join(root,'books.sqlite'))
    const {file_id} = db.prepare("SELECT file_id FROM draw_pages WHERE state='sending'").get()
    db.close()
    const file = join(root,'books','临时花园','001-'+file_id+'.png')
    await rename(file,file+'.tmp')
    await writeFile(file,Buffer.from(pixel,'base64').subarray(0,20))
  })
  const {id} = (await f.api('home')).shelf[0]
  const {reviews,book} = await f.api('book/'+id)
  assert.equal(book.pages[0].image,null)
  assert.equal(reviews.length,1)
  await assert.rejects(f.api('draw',{id}),/核对/)
  assert.equal(calls,0)
})

test('重画遇到 502，保留原图，不受分组删除和重启影响，可关闭提醒', async t => {
  let calls = 0
  const f = await fixture(t,async()=>++calls===1?reply(picture):reply({error:config.key},502))
  const {id:provider} = await f.api('configure',config)
  const {id} = await f.api('create',{story:'小花开了。',draw:true,count:1,provider})
  const old = (await f.complete(id)).pages[0]
  await f.api('draw',{id,page:1,model:'other-image'})
  const page = (await f.complete(id)).pages[0]
  assert.equal(page.image,old.image)
  assert.equal(page.model,old.model)
  assert.match(page.error,/502/)
  await f.api('remove',{id:provider})
  await f.restart()
  const current = await f.api('book/'+id)
  assert(!JSON.stringify(current).includes(config.key))
  assert.equal(current.reviews[0].model,'other-image')
  assert.equal(current.reviews[0].provider,provider)
  const keep = {id,page:1,reviewJob:current.task.id}
  await f.api('keep',keep)
  await assert.rejects(f.api('keep',keep),/状态/)
  await f.restart()
  assert.deepEqual((await f.complete(id)).pages[0],old)
  assert.equal((await f.api('home')).shelf[0].reviewCount,0)
  assert.equal(calls,2)
})

test('离线文件写入失败时保留已提交的图片，可单独修复导出', async t => {
  let calls = 0
  const f = await fixture(t,async()=>{calls++;return reply(picture)})
  const {id:provider} = await f.api('configure',config)
  const {id} = await f.api('create',{...story,provider,concurrency:1})
  const file = join(f.root,'books',story.title,'index.html')
  await rename(file,file+'.bak')
  await mkdir(file)
  await f.api('draw',{id})
  const {pages} = await f.complete(id)
  assert(pages[0].image && !pages[0].error)
  assert(!pages[1].image)
  assert.equal((await f.api('book/'+id)).exportPending,true)
  await assert.rejects(f.api('draw',{id}),/离线文件/)
  await assert.rejects(f.api('export',{id}),/离线文件/)
  await rmdir(file)
  await f.api('export',{id})
  assert((await readFile(file,'utf8')).includes(pages[0].image))
  assert.equal((await f.api('book/'+id)).exportPending,false)
  assert.equal(calls,1)
})

test('旧版书库按原编号升级，重复打开不接管正在运行的任务', async t => {
  const f = await fixture(t,()=>assert.fail(),root=>{
    const db = new DatabaseSync(join(root,'books.sqlite'))
    db.exec(`CREATE TABLE books(id TEXT PRIMARY KEY,title TEXT,source TEXT,style TEXT,cast TEXT,created TEXT);
      CREATE TABLE pages(book TEXT,num INTEGER,text TEXT,prompt TEXT,image TEXT,model TEXT,error TEXT,PRIMARY KEY(book,num));
      INSERT INTO books VALUES('11111111-2222-3333-4444-555555555555','老书','原文','水彩','','2026-01-01');
      INSERT INTO pages VALUES('11111111-2222-3333-4444-555555555555',1,'原文','示例',NULL,NULL,NULL);
      PRAGMA user_version=3;`)
    db.close()
  })
  const id='11111111-2222-3333-4444-555555555555'
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version,4)
  assert.equal((await f.complete(id)).pages[0].prompt,'示例')
  assert.throws(()=>new Library(f.root),/正在使用/)
  assert.equal((await f.api('book/'+id)).task,undefined)
  assert.equal((await f.api('home')).shelf.length,1)
})

test('任务登记失败整体回滚，发送标记失败零请求，恢复后可以再手动续画', async t => {
  let calls = 0
  const f = await fixture(t,async()=>{calls++;return reply(picture)})
  const {id:provider} = await f.api('configure',config)
  f.db.exec(`CREATE TEMP TRIGGER block_insert BEFORE INSERT ON draw_pages WHEN NEW.num=2
    BEGIN SELECT RAISE(ABORT,'fixture only'); END`)
  await assert.rejects(f.api('create',{...story,draw:true,count:2,provider}),/操作中断/)
  assert.deepEqual((await f.api('home')).shelf,[])
  assert.equal(f.db.prepare('SELECT count(*) n FROM draw_jobs').get().n,0)
  const {id} = await f.api('create',{...story,provider,concurrency:2})
  await assert.rejects(f.api('draw',{id,concurrency:1}),/操作中断/)
  assert.equal((await f.api('book/'+id)).drawing.concurrency,2)
  f.db.exec(`DROP TRIGGER block_insert;
    CREATE TEMP TRIGGER block_send BEFORE UPDATE ON draw_pages WHEN NEW.state='sending'
    BEGIN SELECT RAISE(ABORT,'fixture only'); END`)
  await f.api('draw',{id})
  const {task,progress,reviews} = await f.api('book/'+id)
  assert(!progress)
  assert.deepEqual(task.pages.map(p=>p.state),['queued','queued'])
  assert.deepEqual(reviews,[])
  await f.restart()
  assert.equal(calls,0)
  await f.api('draw',{id})
  assert((await f.complete(id)).pages.every(p=>p.image))
  assert.equal(calls,2)
})

test('图片落盘后 SQLite 更新失败，禁止重复生图，重开书库后接回图片', async t => {
  let calls = 0
  const f = await fixture(t,async()=>{calls++;return reply(picture)})
  const {id:provider} = await f.api('configure',config)
  f.db.exec(`CREATE TEMP TRIGGER block_image BEFORE UPDATE OF image ON pages
    BEGIN SELECT RAISE(ABORT,'fixture only'); END`)
  const {id} = await f.api('create',{story:'小花开了。',draw:true,count:1,provider})
  assert.equal((await f.complete(id)).pages[0].image,null)
  const {task} = await f.api('book/'+id)
  assert.equal(task.finished,null)
  assert.equal(task.pages[0].state,'sending')
  await assert.rejects(f.api('draw',{id}),/重启服务/)
  await f.restart()
  const result = await f.api('book/'+id)
  assert(result.book.pages[0].image)
  assert.equal(result.task.state,'completed')
  assert.deepEqual(result.reviews,[])
  assert.equal(calls,1)
})

test('网络中断后手动重发仍在排队，停止这次排队不会解除原提醒', async t => {
  let calls = 0
  const hold = Promise.withResolvers()
  const f = await fixture(t,async()=>{
    if (++calls===1) throw Error(config.key)
    await hold.promise
    return reply(picture)
  })
  const {id:provider} = await f.api('configure',{...config,limit:1})
  const make = () => f.api('create',{story:'小花开了。',provider,count:1,draw:true})
  const {id} = await make()
  await f.complete(id)
  const {reviews} = await f.api('book/'+id)
  assert.equal(reviews.length,1)
  assert(!JSON.stringify(reviews).includes(config.key))
  const busy = await make()
  await f.api('draw',{id,page:1,reviewJob:reviews[0].job})
  assert.equal((await f.api('book/'+id)).progress.waiting,1)
  await f.api('stop',{id})
  hold.resolve()
  await f.complete(busy.id)
  await f.restart()
  assert.deepEqual((await f.api('book/'+id)).reviews,reviews)
  await assert.rejects(f.api('draw',{id}),/核对/)
  assert.equal(calls,2)
})

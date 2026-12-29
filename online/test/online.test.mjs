import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash,randomUUID as id } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { readdir,stat,rm,rename } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { Unzip,unzipSync,strFromU8 } from 'fflate'
import { PNG } from 'pngjs'
import { Database,migrate,environment,hash } from '../dist/adapters/db.js'
import { LocalFiles } from '../dist/adapters/storage.js'
import { backupDirectory,BackupVault } from '../dist/adapters/backup.js'
import { backup,restore } from '../dist/modules/backup.js'
import { Identity } from '../dist/modules/identity.js'
import { dispatchMinimum } from '../dist/modules/queue.js'
import { start } from '../dist/api/app.js'
import { claim,finish,tick,mockImage,ModelBusy } from '../dist/worker/runner.js'
import { readingImage } from '../dist/worker/images.js'
import { coversStory,exampleStory,paginate,shiftBoundary,startDraft } from '../../frontend/online/story.ts'

assert.equal(environment().stage,'test')
const db=new Database(),files=new LocalFiles()
const get=(sql,...args)=>db.tx(q=>q.one(sql,...args))
const exec=(sql,...args)=>db.tx(q=>q.exec(sql,...args))
const draft={title:'石桥边',style:'水彩',pages:[
  {body:'清晨。',prompt:'PRIVATE-a'},{body:'夜里。',prompt:'PRIVATE-b'}]}
const command=(revision=1)=>({operation:id(),model:'mock',revision})
const user=(name)=>({login:name,password:id()})
const adminData=user('owner'), aliceData=user('alice'), bobData=user('bob')

test('工作台分页边界、原文覆盖、移动相邻片段及自定义提示词保护',()=>{
  for(const [story,count] of [[exampleStory,1],[exampleStory,24],[exampleStory.repeat(2),48],['小船向前。'.repeat(2400),48]]){
    const pages=paginate(story,count)
    assert.equal(pages.length,count)
    assert(coversStory({story,pages}))
  }
  assert.throws(()=>paginate('一页。',2),/减少页数/)
  assert.throws(()=>paginate('甲'.repeat(1501),1),/1500/)
  assert.throws(()=>paginate(exampleStory,49),/48/)
  const pages=paginate('一。二。三。四。',2)
  pages[1].prompt='保留手写描述'
  const changed=shiftBoundary(pages,0,'push')
  assert.equal(changed[1].prompt,pages[1].prompt)
  assert.equal(changed[0].prompt,changed[0].body)
  assert.deepEqual(shiftBoundary(changed,0,'pull'),pages)
  assert.throws(()=>shiftBoundary(changed,0,'push'),/只有一段/)
  const legacy=startDraft({...draft,pages:draft.pages.map((p,i)=>({...p,num:i+1}))})
  assert.equal(legacy.frame,'landscape')
  assert.equal(legacy.story,'')
  assert.equal(legacy.pages[1].from,2)
})

test('流式存储限制字节数，中断后保留旧文件，校验和下载使用同一份内容',async t=>{
  const key=id(),source=Buffer.alloc(3*1024*1024,92)
  t.after(()=>files.delete(key))
  const chunks=[source.subarray(0,65536),source.subarray(65536)]
  const stored=await files.putStream(key,Readable.from(chunks),source.length)
  assert.deepEqual(stored,{checksum:hash(source),bytes:source.length})
  await assert.rejects(files.putStream(key,Readable.from(chunks),source.length-1),/超过大小/)
  await assert.rejects(files.putStream(key,Readable.from([]),1),/空资源/)
  async function* broken() {
    yield chunks[0]
    throw Error('传输中断')
  }
  await assert.rejects(files.putStream(key,Readable.from(broken()),source.length),/传输中断/)
  const names=await readdir('.runtime/test-'+process.env.PB_TEST_RUN)
  assert.deepEqual(names.filter(name=>name.startsWith(key)),[key])
  await assert.rejects(files.getStream(key,hash('错误摘要')),/校验失败/)
  await assert.rejects(files.getStream(key,stored.checksum,1024),/大小异常/)
  const opened=await files.getStream(key,stored.checksum)
  await files.put(key,Buffer.from('新内容'))
  assert.deepEqual(await buffer(opened),source)
  await files.delete(key)
  await assert.rejects(files.getStream(key),{code:'ENOENT'})
})

test('线上服务隔离集成',async t=>{
  let server
  t.after(async()=>{
    await server?.close()
    await db.close()
    await files.disposeTest()
  })
  await migrate(db)
  await migrate(db)
  assert.equal((await get('SELECT count(*)::int AS n FROM migrations')).n,10)
  const service=new Identity()
  const pendingLibrary=id(),pendingAdmin=id()
  await exec('INSERT INTO libraries(id,daily_images) VALUES ($1,100)',pendingLibrary)
  await exec('INSERT INTO accounts(id,login,manages_models) VALUES ($1,$2,true)',pendingAdmin,'admin')
  await exec("INSERT INTO memberships(library_id,user_id,role,daily_images) VALUES ($1,$2,'admin',100)",pendingLibrary,pendingAdmin)
  await exec('INSERT INTO invitations(digest,library_id,user_id) VALUES ($1,$2,$3)',hash('exposed-setup-token'),pendingLibrary,pendingAdmin)
  await db.tx(q=>service.bootstrap(q,adminData.login,adminData.password))
  assert.equal((await get('SELECT count(*)::int AS n FROM invitations')).n,0)
  assert((await get('SELECT password_hash FROM accounts WHERE id=$1',pendingAdmin)).password_hash)
  await assert.rejects(db.tx(q=>service.bootstrap(q,'again',adminData.password)),{status:409})
  server=await start(db,files)
  await t.test('同源提供 React 工作台和本地静态资源',async()=>{
    const html=await fetch(server.origin)
    assert.equal(html.status,200)
    const markup=await html.text()
    assert.match(markup,/id="root"/)
    assert.match(markup,/src="\/app.js"/)
    assert.match(markup,/href="\/app.css"/)
    for(const [file,type] of [['app.js','text/javascript'],['app.css','text/css'],['watercolor.webp','image/webp']]){
      const res=await fetch(server.origin+'/'+file)
      assert.equal(res.status,200)
      assert(res.headers.get('content-type').startsWith(type))
      const bytes=await res.arrayBuffer()
      assert(bytes.byteLength>100)
      if(file==='app.js')assert.match(Buffer.from(bytes).toString(),/watercolor\.webp/)
    }
  })
  function client(endpoint=server) {
    let cookie='',csrf=''
    const send=async(method,path,status,body,extra={})=>{
      const headers={cookie,origin:endpoint.origin,'x-book-request':'1','x-book-csrf':csrf,...extra}
      if(body)headers['content-type']='application/json'
      const response=await fetch(endpoint.origin+'/api/'+path,{method,headers,body:body?JSON.stringify(body):undefined})
      assert.equal(response.status,status,method+' '+path+' received '+response.status+' expected '+status)
      const set=response.headers.get('set-cookie')
      if(set) {
        assert.match(set,/^__Host-picture=/)
        for(const field of ['HttpOnly','Secure','SameSite=Lax','Path=/'])assert(set.includes(field))
        cookie=set.split(';')[0]
      }
      if(!response.headers.get('content-type')?.includes('json'))return Buffer.from(await response.arrayBuffer())
      const data=await response.json()
      if(data.csrf)csrf=data.csrf
      return data
    }
    return {
      get:(path,status=200)=>send('GET',path,status),
      post:(path,body={},status=200,extra)=>send('POST',path,status,body,extra),
      put:(path,body,status=200)=>send('PUT',path,status,body),
      remove:(path,rev,status=202)=>send('DELETE',path,status,{}, {'if-match':String(rev)}),
      send, copy:()=>({cookie,'x-book-csrf':csrf})
    }
  }
  const admin=client(),alice=client(),bob=client(),anon=client()
  await anon.get('me',401)
  await admin.post('login',{...adminData,password:'incorrect-password'},401)
  await admin.post('login',{...adminData,otp:'123456'},400)
  await admin.post('login',adminData)
  const manager=await admin.get('me')
  assert.equal(manager.managesModels,true)
  assert.equal(manager.enabled,false)
  await admin.put('models/mock',{enabled:true})
  await admin.post('invites',{},403,{'x-book-csrf':'no'})
  await admin.post('invites',{},403,{origin:'https://elsewhere.invalid'})
  const invitation=await admin.post('invites',{dailyImages:20},201)
  const attempts=await Promise.all([alice,anon].map(async()=>fetch(server.origin+'/api/activate',{
    method:'POST',headers:{'content-type':'application/json','x-book-request':'1',origin:server.origin},
    body:JSON.stringify({...aliceData,code:invitation.code})})))
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400])
  for(const response of attempts)await response.arrayBuffer()
  await alice.post('login',aliceData)
  const author=await alice.get('me')
  const {code:bcode}=await admin.post('invites',{},201)
  await bob.post('activate',{...bobData,code:bcode})
  const buser=await bob.get('me')
  await bob.put('models/mock',{enabled:false},403)
  await bob.get('admin/works',403)
  await bob.post('works',{...draft,role:'admin'},400)
  const {id:bk}=await bob.post('works',draft,201)
  await bob.post('works/'+bk+'/draws',command(),429)
  const library=(await get('SELECT library_id FROM memberships WHERE user_id=$1',author.id)).library_id
  const foreign=id()
  await exec('INSERT INTO libraries(id) VALUES ($1)',foreign)
  await exec("INSERT INTO memberships(library_id,user_id,role) VALUES ($1,$2,'admin')",foreign,buser.id)
  await exec("UPDATE sessions SET library_id=$1 WHERE id=$2",foreign,buser.session)
  await bob.get('works/'+bk,404)
  await bob.put('models/mock',{enabled:false},403)
  await exec("UPDATE sessions SET library_id=$1 WHERE id=$2",library,buser.session)

  const {id:work}=await alice.post('works',draft,201)
  const path='works/'+work
  await bob.get(path,404)
  const preview=await admin.get(path)
  assert.equal(preview.editable,false)
  assert(!JSON.stringify(preview).includes('PRIVATE'))
  await admin.put(path+'/draft',{...draft,revision:1},404)
  await admin.put(path+'/progress',{revision:1,page:1},404)
  assert.equal(preview.position,undefined)
  await admin.post(path+'/draws',command(),404)
  await admin.remove(path,1,404)
  assert((await get("SELECT 1 FROM audit_events WHERE action='work.preview' AND target_id=$1",work)))
  const second=client()
  await second.post('login',aliceData)
  await second.get('me')
  await t.test('保存回执丢失后双会话重试取回同一作品和修订，异参冲突，删除后禁止重建',async()=>{
    const headers={'x-book-operation':id()}
    const [first,replayed]=await Promise.all([alice,second].map(c=>c.post('works',draft,201,headers)))
    assert.deepEqual(first,replayed)
    await second.post('works',{...draft,title:'其他书'},409,headers)
    const url='works/'+first.id
    const editHeaders={'x-book-operation':id()}
    const edit={...draft,title:'已修改',revision:1}
    await alice.send('PUT',url+'/draft',200,edit,editHeaders)
    assert.deepEqual(await second.send('PUT',url+'/draft',200,edit,editHeaders),{id:first.id,revision:2})
    await alice.send('PUT',url+'/draft',409,{...edit,title:'冲突'},editHeaders)
    assert.equal((await second.get(url)).revision,2)
    await alice.remove(url,2)
    await second.post('works',draft,409,headers)
    assert.equal((await get('SELECT fingerprint FROM save_receipts WHERE operation_id=$1',headers['x-book-operation'])).fingerprint,null)
  })
  const competing=await Promise.all([alice,second].map(c=>fetch(server.origin+'/api/'+path+'/draft',{
    method:'PUT',headers:{...c.copy(),origin:server.origin,'x-book-request':'1','content-type':'application/json'},
    body:JSON.stringify({...draft,revision:1})})))
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,409])
  for(const response of competing)await response.arrayBuffer()
  const payload=command(2)
  const draws=await Promise.all([alice,second].map(c=>c.post(path+'/draws',payload,202)))
  assert.equal(draws[0].id,draws[1].id)
  assert.equal((await second.get(path)).job.id,draws[0].id)
  assert.equal((await admin.get(path)).job,undefined)
  await admin.get('jobs/'+draws[0].id,404)
  await alice.post(path+'/draws',command(2),409)
  assert.equal((await get("SELECT count(*)::int AS n FROM usage_ledger WHERE state='reserved'")).n,2)
  async function runWorker(waitFor) {
    const proc=spawn(process.execPath,['dist/worker/main.js'],{stdio:'inherit'})
    const exited=once(proc,'exit')
    try {
      for(let i=0;i<100;i++) {
        if(await waitFor())return
        await sleep(100)
      }
      assert.fail('Worker timeout')
    } finally {
      proc.kill('SIGTERM')
      const [code]=await exited
      assert.equal(code,0)
    }
  }
  await runWorker(async()=> (await alice.get('jobs/'+draws[0].id)).state==='done')
  const result=await alice.get(path)
  assert.equal(result.job,undefined)
  const assets=result.pages.map(p=>p.reading_id)
  assert(assets.every(Boolean))
  const revision=result.revision
  assert.equal(revision,3)
  await alice.post(path+'/confirm',{revision,assets:[...assets].reverse()},409)
  await alice.post(path+'/confirm',{revision,assets})
  await alice.put(path+'/sample',{revision,sample:true})
  const settings={title:'新故事',revision,pages:[{body:'新内容',prompt:'新提示'}]}
  const saveHeaders={'x-book-operation':id()}
  const other=await alice.post(path+'/apply-settings',settings,201,saveHeaders)
  assert.deepEqual(await second.post(path+'/apply-settings',settings,201,saveHeaders),other)
  const copy=await alice.get('works/'+other.id)
  assert.equal(copy.style,draft.style)
  assert.equal(copy.pages[0].reading_id,null)
  assert(!JSON.stringify(copy).includes('PRIVATE'))
  const imagePath=path+'/images/'+assets[0]
  const wholeFile=t.mock.method(files,'get',()=>{throw Error('下载必须走流式接口')})
  const original=await alice.get(imagePath)
  assert.equal(original.subarray(1,4).toString(),'PNG')
  await admin.get(imagePath)
  await bob.get(imagePath,404)
  await admin.post('exports',{work,revision},404)
  const pack=await alice.post('exports',{work,revision},202)
  const redraw=await alice.post(path+'/draws',{...command(revision),redraw:{page:1,previous:assets[0]}},202)
  const url='exports/'+pack.id
  await runWorker(async()=> (await alice.get(url)).state==='done'&&(await alice.get('jobs/'+redraw.id)).state==='done')
  const changed=await alice.get(path)
  assert.equal(changed.sample,false)
  assert.notEqual(changed.pages[0].reading_id,assets[0])
  const zip=unzipSync(await alice.get(url+'/download'))
  assert.equal(wholeFile.mock.callCount(),0)
  wholeFile.mock.restore()
  assert.deepEqual(Buffer.from(zip['pages/1.png']),original)
  assert(!strFromU8(zip['book.json']).includes('PRIVATE'))
  assert(!strFromU8(zip['index.html']).includes('PRIVATE'))
  await admin.get(url+'/download',404)
  const savedSession=second.copy()
  await second.post('logout')
  await second.send('GET',url+'/download',401,undefined,savedSession)
  await alice.get('me')

  const free='works/'+other.id
  const pending=await alice.post(free+'/draws',command(),202)
  const ticket=await db.tx(claim)
  assert.equal(ticket.job,pending.id)
  await exec("UPDATE job_items SET lease_until=now()-interval '1 minute' WHERE id=$1",ticket.id)
  let extraCalls=0
  assert(await tick(db,files,()=>{extraCalls++;throw Error('不能重复绘图')}))
  assert.equal(extraCalls,0)
  assert.equal((await alice.get('jobs/'+pending.id)).state,'review')
  assert.equal(await db.tx(q=>finish(q,ticket)),false)
  const [review]=await admin.get('admin/reviews')
  await admin.post('admin/reviews/'+review.attempt_id,{charged:false})
  await admin.post('admin/reviews/'+review.attempt_id,{charged:false},404)
  const retry=await alice.post(free+'/draws',command(),202)
  const staged=await db.tx(claim)
  assert.equal(staged.job,retry.id)
  // 模拟升级前已发出的绘制，旧任务仍使用单一的 480×320 阅读图。
  await exec('UPDATE job_items SET original_id=null WHERE id=$1',staged.id)
  const ready=readingImage(PNG.sync.read(mockImage(staged)))
  await files.put(staged.id,ready)
  await exec("UPDATE job_items SET lease_until=now()-interval '1 minute' WHERE id=$1",staged.id)
  await tick(db,files,()=>{extraCalls++;throw Error('已有文件不能重画')})
  assert.equal(extraCalls,0)
  assert.equal((await alice.get('jobs/'+retry.id)).state,'done')
  assert.deepEqual(await alice.get(free+'/images/'+staged.id),ready)
  await alice.remove(path,revision,409)
  const {cleanup}=await alice.remove(path,changed.revision)
  await alice.get(path,404)
  await alice.get(url+'/download',404)
  assert((await alice.get('cleanups/'+cleanup)).pending)
  for(let i=0;i<12 && await tick(db,files);i++){}
  assert.equal((await alice.get('cleanups/'+cleanup)).pending,false)
  await assert.rejects(files.get(pack.id),{code:'ENOENT'})
  await alice.get(free)
  assert.equal((await get("SELECT count(*)::int AS n FROM usage_ledger WHERE state='settled'")).n,4)
  await exec('UPDATE libraries SET daily_images=5 WHERE id=$1',library)
  const single={...draft,pages:[draft.pages[0]]}
  const books=await Promise.all([alice.post('works',single,201),alice.post('works',single,201)])
  const race=await Promise.all(books.map(book=>fetch(server.origin+'/api/works/'+book.id+'/draws',{
    method:'POST',headers:{...alice.copy(),origin:server.origin,'x-book-request':'1','content-type':'application/json'},
    body:JSON.stringify(command())})))
  assert.deepEqual(race.map(r=>r.status).sort(),[202,429])
  const final=await race.find(r=>r.status===202).json()
  await race.find(r=>r.status===429).arrayBuffer()
  assert.equal((await get("SELECT count(*)::int AS n FROM usage_ledger WHERE state='reserved'")).n,1)
  await admin.put('models/mock',{enabled:false})
  assert.equal(await db.tx(claim),undefined)
  assert.equal((await alice.get('jobs/'+final.id)).state,'cancelled')
  await admin.put('models/mock',{enabled:true})
  const beforeDisable=await alice.post('works/'+books[0].id+'/draws',command(),202)
  await admin.post('members/'+author.id+'/disable')
  await alice.get('me',401)
  assert.equal((await get('SELECT state FROM jobs WHERE id=$1',beforeDisable.id)).state,'cancelled')
  assert.equal(await db.tx(claim),undefined)
  await admin.post('logout')
  await admin.post('login',adminData)
  await admin.get('me')

  await exec('UPDATE libraries SET daily_images=100 WHERE id=$1',library)
  async function drain(maxSteps=20) {
    for(let i=0;i<maxSteps;i++)if(!await tick(db,files))return
    assert.fail('后台清理未结束')
  }
  async function submit() {
    const {id:work}=await admin.post('works',single,201)
    const path='works/'+work
    const job=await admin.post(path+'/draws',command(),202)
    const item=await get('SELECT id,stage_id,original_id FROM job_items WHERE job_id=$1',job.id)
    return {work,path,job:job.id,item}
  }
  async function expireLease(item) {
    await exec("UPDATE job_items SET lease_until=now()-interval '1 second' WHERE id=$1",item.id)
  }
  const queue=()=>admin.get('admin/queue')
  const usage=async item=>(await get('SELECT state FROM usage_ledger WHERE item_id=$1',item.id)).state
  async function assertNoTransaction() {
    const row=await get(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database()
      AND pid<>pg_backend_pid() AND state='idle in transaction'`)
    assert.equal(row.n,0)
  }
  for(const droppedReceipt of [false,true]) {
    await t.test(droppedReceipt?'原图上传成功后回执丢失，只补阅读图':'上传中断后从暂存补传，读取暂时失败时保留现场',async()=>{
      const {path,job,item}=await submit()
      let calls=0,writes=0
      const draw=ticket=>{calls++;return mockImage(ticket)}
      class Interrupted extends LocalFiles {
        async putStream(...args) {
          writes++
          await assertNoTransaction()
          if(droppedReceipt)await super.putStream(...args)
          else args[1].destroy()
          throw Error('模拟掉线')
        }
      }
      await assert.rejects(tick(db,new Interrupted(),draw),/模拟掉线/)
      const staged=await files.get(item.stage_id)
      const manifest=await get('SELECT upload_checksum,upload_bytes FROM job_items WHERE id=$1',item.id)
      assert.deepEqual(manifest,{upload_checksum:hash(staged),upload_bytes:staged.length})
      assert.equal((await admin.get(path)).pages[0].reading_id,null)
      const delay=()=>get(`SELECT failures,extract(epoch FROM lease_until-upload_wait_at)::int AS seconds
        FROM job_items WHERE id=$1`,item.id)
      const first=await delay()
      assert.equal(first.failures,1)
      assert(first.seconds>=5)
      const pending=await submit()
      await exec(`UPDATE job_items SET upload_wait_at=now()-interval '1 minute',
        lease_until=now()+interval '1 minute' WHERE id=$1`,item.id)
      await tick(db,files,draw)
      const state=await queue()
      assert.equal(state.pause,'storage')
      assert.equal(state.queued,1)
      assert.equal(state.retrying,1)
      assert.equal(state.uploading,1)
      assert(state.upload_seconds>=60)
      assert.equal((await admin.get('jobs/'+pending.job)).pages[0].waiting,'storage')
      assert.equal(calls,1)
      assert.equal(await usage(pending.item),'reserved')
      await expireLease(item)
      class Offline extends LocalFiles {
        async getStream() { throw Error('存储暂不可用') }
      }
      await assert.rejects(tick(db,new Offline(),draw),/存储暂不可用/)
      const retry=await admin.get('jobs/'+job)
      assert.equal(retry.state,'active')
      assert.equal(retry.pages[0].waiting,'storage')
      assert(retry.pages[0].retry_at)
      const second=await delay()
      assert.equal(second.failures,2)
      assert(second.seconds>=70)
      assert.equal(await usage(item),'reserved')
      assert.deepEqual(await files.get(item.stage_id),staged)
      await expireLease(item)
      class Recovered extends LocalFiles {
        async putStream(...args) { writes++;return super.putStream(...args) }
      }
      await tick(db,new Recovered(),draw)
      assert.equal(calls,1)
      assert.equal(writes,droppedReceipt?2:3)
      assert.equal((await admin.get('jobs/'+job)).state,'done')
      assert.equal((await queue()).pause,null)
      assert.equal((await queue()).upload_seconds,0)
      assert.deepEqual(await files.get(item.original_id),staged)
      assert.deepEqual(await admin.get(path+'/images/'+item.id),readingImage(PNG.sync.read(staged)))
      await admin.get(path+'/images/'+item.original_id,404)
      assert.equal((await get('SELECT state FROM usage_ledger WHERE item_id=$1',item.id)).state,'settled')
      await drain()
      assert.equal(await usage(pending.item),'settled')
      await admin.remove(pending.path,2)
      await drain()
      await assert.rejects(files.get(item.stage_id),{code:'ENOENT'})
    })
  }

  await t.test('强制结束写入中的 Worker，重启后只补传并清掉中断片段',async()=>{
    const {path,job,item}=await submit()
    const partial='.runtime/test-'+process.env.PB_TEST_RUN+'/'+item.original_id+'.parts'
    const proc=spawn(process.execPath,['test/partial-upload.mjs',item.original_id],{stdio:'inherit'})
    const exited=once(proc,'exit')
    try {
      let size=0
      for(let i=0;i<100&&proc.exitCode===null;i++) {
        try {
          const [name]=await readdir(partial)
          if(name)size=(await stat(partial+'/'+name)).size
        } catch(error) {
          if(error.code!=='ENOENT')throw error
        }
        if(size)break
        await sleep(50)
      }
      assert.equal(size,32)
      await assertNoTransaction()
      assert.equal(await tick(db,files),false)
      await assert.rejects(files.get(item.original_id),{code:'ENOENT'})
    } finally {
      proc.kill('SIGKILL')
      await exited
    }
    assert.equal(proc.signalCode,'SIGKILL')
    const staged=await files.get(item.stage_id)
    assert.equal((await admin.get(path)).pages[0].reading_id,null)
    await expireLease(item)
    await runWorker(async()=>{
      const state=await admin.get('jobs/'+job)
      return state.state==='done'&&!await get('SELECT 1 FROM pending_cleanup WHERE asset_id=$1',item.stage_id)
    })
    assert.deepEqual(await files.get(item.original_id),staged)
    assert.deepEqual(await admin.get(path+'/images/'+item.id),readingImage(PNG.sync.read(staged)))
    await assert.rejects(readdir(partial),{code:'ENOENT'})
    await assert.rejects(files.get(item.stage_id),{code:'ENOENT'})
    assert.equal((await get('SELECT state FROM usage_ledger WHERE item_id=$1',item.id)).state,'settled')
  })

  await t.test('已上传文件与登记的摘要不符，从暂存恢复正确内容',async()=>{
    const {path,item}=await submit()
    const ticket=await db.tx(claim)
    const original=mockImage(ticket)
    const different=mockImage({...ticket,prompt:'另一幅画'})
    assert.notEqual(hash(different),hash(original))
    await files.put(item.stage_id,original)
    await files.put(item.original_id,different)
    await exec('UPDATE job_items SET upload_checksum=$1,upload_bytes=$2 WHERE id=$3',hash(original),original.length,item.id)
    await expireLease(item)
    let calls=0
    await tick(db,files,()=>{calls++;return different})
    assert.equal(calls,0)
    assert.deepEqual(await files.get(item.original_id),original)
    assert.deepEqual(await admin.get(path+'/images/'+item.id),readingImage(PNG.sync.read(original)))
    await drain()
  })

  await t.test('原图已结算后转码失败，保留旧图，只补转码和登记',async()=>{
    const {path,item}=await submit()
    await drain()
    const old=await admin.get(path+'/images/'+item.id)
    const request={...command(2),redraw:{page:1,previous:item.id}}
    const redraw=await admin.post(path+'/draws',request,202)
    const next=await get('SELECT id,original_id,stage_id FROM job_items WHERE job_id=$1',redraw.id)
    let calls=0,conversions=0
    const draw=ticket=>{calls++;return mockImage(ticket)}
    // 即使转码器抛出同名错误，也只有绘制调用本身能触发限流重排。
    await assert.rejects(tick(db,files,draw,files,()=>{throw new ModelBusy('转码中断')}),/转码中断/)
    const job=await admin.get('jobs/'+redraw.id)
    assert.equal(job.pages[0].progress,'processing')
    assert.equal(job.pages[0].waiting,'processing')
    assert.equal((await queue()).pause,null)
    assert.equal((await get('SELECT state FROM usage_ledger WHERE item_id=$1',next.id)).state,'settled')
    assert.deepEqual(await admin.get(path+'/images/'+item.id),old)
    await admin.get(path+'/images/'+next.original_id,404)
    const original=await files.get(next.original_id)
    assert.equal(PNG.sync.read(original).width,960)
    await files.delete(next.stage_id)
    await expireLease(next)
    class LostReadingReceipt extends LocalFiles {
      async putStream(key,...args) {
        assert.equal(key,next.id)
        await super.putStream(key,...args)
        throw Error('阅读图回执丢失')
      }
    }
    const convert=image=>{conversions++;return readingImage(image)}
    await assert.rejects(tick(db,new LostReadingReceipt(),draw,files,convert),/阅读图回执丢失/)
    await expireLease(next)
    await tick(db,files,draw,files,convert)
    assert.equal(calls,1)
    assert.equal(conversions,1)
    const current=await admin.get(path)
    assert.equal(current.revision,3)
    assert.equal(current.pages[0].reading_id,next.id)
    const reading=await admin.get(path+'/images/'+next.id)
    assert.equal(PNG.sync.read(reading).width,480)
    assert.deepEqual(reading,readingImage(PNG.sync.read(original)))
    await drain()
    for(const key of [item.id,item.original_id])await assert.rejects(files.get(key),{code:'ENOENT'})
  })

  await t.test('复制独立原图和阅读图，校验作者、空白页、重复提交与删除后的可读性',async()=>{
    const {work,path,item}=await submit()
    await drain()
    const from=await admin.get(path)
    const original=await files.get(item.original_id)
    const reading=await admin.get(path+'/images/'+item.id)
    assert.equal(from.pages[0].reading_bytes,reading.length)
    assert.equal(from.pages[0].original_bytes,original.length)
    const target=await admin.post('works',{...single,pages:[{body:'目标正文',prompt:'目标提示词'}]},201)
    const dest='works/'+target.id
    const payload={operation:id(),source:work,reading:item.id,revision:1,page:1}
    const before=await get('SELECT count(*) AS n FROM usage_ledger')
    await admin.post('works/'+bk+'/copies',payload,404)
    await bob.post(dest+'/copies',payload,404)
    await admin.post(dest+'/copies',{...payload,source:bk},404)
    await admin.post(dest+'/copies',{...payload,reading:item.original_id},404)
    await admin.post(dest+'/copies',{...payload,revision:2},409)
    await admin.post(dest+'/copies',{...payload,page:2},409)
    await admin.put('models/mock',{enabled:false})
    const copy=await admin.post(dest+'/copies',payload,202)
    assert.deepEqual(await admin.post(dest+'/copies',payload,202),copy)
    await admin.post(dest+'/copies',{...payload,page:2},409)
    const next=await get('SELECT id,original_id FROM job_items WHERE job_id=$1',copy.id)
    let calls=0
    const draw=()=>{calls++;throw Error('复制不调用模型')}
    const writes=[]
    class LostCopyReceipt extends LocalFiles {
      async putStream(key,...args) {
        writes.push(key)
        const result=await super.putStream(key,...args)
        if(key===next.original_id)throw Error('副本回执丢失')
        return result
      }
    }
    const store=new LostCopyReceipt()
    await assert.rejects(tick(db,store,draw),/副本回执丢失/)
    await expireLease(next)
    await tick(db,store,draw)
    assert.deepEqual(writes,[next.original_id,next.id])
    assert.equal(calls,0)
    assert.equal((await admin.get('jobs/'+copy.id)).state,'done')
    await admin.put('models/mock',{enabled:true})
    const result=await admin.get(dest)
    assert.equal(result.revision,2)
    assert.equal(result.pages[0].body,'目标正文')
    assert.equal(result.pages[0].prompt,'目标提示词')
    const key=result.pages[0].reading_id
    const duplicate=await get('SELECT original_id FROM assets WHERE id=$1',key)
    assert.notEqual(key,item.id)
    assert.notEqual(duplicate.original_id,item.original_id)
    await admin.post(dest+'/copies',{...payload,revision:2,operation:id()},409)
    assert.deepEqual(await get('SELECT count(*) AS n FROM usage_ledger'),before)
    await admin.remove(path,2)
    await drain()
    assert.deepEqual(await admin.post(dest+'/copies',payload,202),copy)
    assert.deepEqual(await admin.get(dest+'/images/'+key),reading)
    assert.deepEqual(await files.get(duplicate.original_id),original)
    for(const key of [item.id,item.original_id])await assert.rejects(files.get(key),{code:'ENOENT'})
    await admin.post(dest+'/confirm',{revision:2,assets:[key]})
  })

  await t.test('旧单图在途任务从暂存恢复，两个会话用同一操作号复制到不同作品只接受一笔',async()=>{
    const otherDevice=client()
    await otherDevice.post('login',adminData)
    await otherDevice.get('me')
    const operation=id(),requests=[]
    for(const device of [admin,otherDevice]) {
      const {work,item}=await submit()
      const ticket=await db.tx(claim)
      assert.equal(ticket.id,item.id)
      const reading=readingImage(PNG.sync.read(mockImage(ticket)))
      await files.put(item.stage_id,reading)
      await exec(`UPDATE job_items SET original_id=null,upload_checksum=$2,upload_bytes=$3
        WHERE id=$1`,item.id,hash(reading),reading.length)
      await expireLease(item)
      await drain()
      assert.deepEqual(await admin.get('works/'+work+'/images/'+item.id),reading)
      const target=await admin.post('works',single,201)
      const body={operation,source:work,reading:item.id,revision:1,page:1}
      requests.push({device,path:'works/'+target.id,body,reading})
    }
    const responses=await Promise.all(requests.map(({device,path,body})=>fetch(server.origin+'/api/'+path+'/copies',{
      method:'POST',headers:{...device.copy(),origin:server.origin,'x-book-request':'1','content-type':'application/json'},
      body:JSON.stringify(body)})))
    assert.deepEqual(responses.map(r=>r.status).sort(),[202,409])
    for(const response of responses)await response.arrayBuffer()
    await drain()
    const winner=requests[responses.findIndex(r=>r.status===202)]
    const [page]=(await admin.get(winner.path)).pages
    assert.equal(page.original_bytes,null)
    assert.notEqual(page.reading_id,winner.body.reading)
    assert.deepEqual(await admin.get(winner.path+'/images/'+page.reading_id),winner.reading)
  })

  await t.test('复制中删除来源，副本回收完成前两端均显示清理中',async()=>{
    const {work,path,item}=await submit()
    await drain()
    const target=await admin.post('works',single,201)
    const dest='works/'+target.id
    const copy=await admin.post(dest+'/copies',{operation:id(),source:work,reading:item.id,revision:1,page:1},202)
    const next=await get('SELECT id,original_id FROM job_items WHERE job_id=$1',copy.id)
    let sourceCleanup
    class DeletedSource extends LocalFiles {
      async putStream(key,...args) {
        const result=await super.putStream(key,...args)
        if(key===next.id)sourceCleanup=(await admin.remove(path,2)).cleanup
        return result
      }
    }
    await tick(db,new DeletedSource())
    assert.equal((await admin.get('jobs/'+copy.id)).state,'cancelled')
    assert.equal((await admin.get(dest)).pages[0].reading_id,null)
    await exec("UPDATE pending_cleanup SET retry_at=now()+interval '1 hour' WHERE asset_id=$1",next.id)
    await drain()
    assert((await admin.get('cleanups/'+sourceCleanup)).pending)
    const targetCleanup=(await admin.remove(dest,1)).cleanup
    for(const key of [sourceCleanup,targetCleanup])assert((await admin.get('cleanups/'+key)).pending)
    await exec('UPDATE pending_cleanup SET retry_at=now() WHERE asset_id=$1',next.id)
    await drain()
    for(const key of [sourceCleanup,targetCleanup])assert.equal((await admin.get('cleanups/'+key)).pending,false)
    for(const key of [next.id,next.original_id])await assert.rejects(files.get(key),{code:'ENOENT'})
  })

  for(const exporting of [false,true]) {
    await t.test(exporting?'打包中删除，迟到 ZIP 不可用，清理可重试':'上传中删除，迟到图片和暂存全部清理',async()=>{
      const {work,path,item}=await submit()
      let target=item.original_id
      if(exporting) {
        await drain()
        await admin.post(path+'/confirm',{revision:2,assets:[item.id]})
        target=(await admin.post('exports',{work,revision:2},202)).id
        class BrokenReader extends LocalFiles {
          async getStream() { throw Error('读取中断') }
        }
        await assert.rejects(tick(db,new BrokenReader()),/读取中断/)
        assert.equal((await admin.get('exports/'+target)).state,'queued')
        assert(await get('SELECT 1 FROM export_pages WHERE export_id=$1',target))
        await assert.rejects(files.get(target),{code:'ENOENT'})
        await exec('UPDATE exports SET retry_at=now() WHERE id=$1',target)
      }
      let cleanup
      class LateWriter extends LocalFiles {
        async putStream(key,...args) {
          assert.equal(key,target)
          await assertNoTransaction()
          cleanup=(await admin.remove(path,exporting?2:1)).cleanup
          await admin.get(path,404)
          if(exporting)await admin.get('exports/'+target+'/download',404)
          assert.equal(await tick(db,files),false)
          assert((await admin.get('cleanups/'+cleanup)).pending)
          return super.putStream(key,...args)
        }
      }
      await tick(db,new LateWriter())
      assert((await files.get(target)).length)
      assert.equal(await get('SELECT 1 FROM assets WHERE work_id=$1',work),undefined)
      class FailedCleanup extends LocalFiles {
        async delete(key) {
          await assertNoTransaction()
          await super.delete(key)
          throw Error('清理回执丢失')
        }
      }
      const flaky=new FailedCleanup()
      await assert.rejects(tick(db,flaky,mockImage,flaky),/清理回执丢失/)
      await drain()
      assert((await admin.get('cleanups/'+cleanup)).pending)
      await exec('UPDATE pending_cleanup SET retry_at=now() WHERE cleanup_id=$1',cleanup)
      await drain()
      assert.equal((await admin.get('cleanups/'+cleanup)).pending,false)
      for(const key of [item.id,item.original_id,item.stage_id,target])await assert.rejects(files.get(key),{code:'ENOENT'})
    })
  }

  await t.test('24 页各 3 MiB 合成数据逐页打包，鉴权下载和解包摘要一致',async()=>{
    const pages=Array.from({length:24},()=>single.pages[0])
    const {id:work}=await admin.post('works',{...single,pages},201)
    const assets=[],expected=new Map()
    // 只测存储和交付，用等长的二进制块代替阅读图，不调用图片解码器。
    for(let num=1;num<=pages.length;num++) {
      const key=id(),bytes=Buffer.alloc(3*1024*1024,num)
      const checksum=await files.put(key,bytes)
      await db.tx(async q=>{
        await q.exec("INSERT INTO assets VALUES ($1,$2,'reading',$3,$4)",key,work,checksum,bytes.length)
        await q.exec('UPDATE pages SET reading_id=$1 WHERE work_id=$2 AND num=$3',key,work,num)
      })
      assets.push(key)
      expected.set('pages/'+num+'.png',checksum)
    }
    await admin.post('works/'+work+'/confirm',{revision:1,assets})
    const pack=await admin.post('exports',{work,revision:1},202)
    const url='exports/'+pack.id
    class SmallDisk extends LocalFiles {
      async availableBytes() {return dispatchMinimum}
    }
    await tick(db,new SmallDisk())
    const delayed=await admin.get(url)
    assert.equal(delayed.waiting,'disk')
    assert(delayed.retry_at)
    await assert.rejects(files.get(pack.id),{code:'ENOENT'})
    await exec('UPDATE exports SET retry_at=now() WHERE id=$1',pack.id)
    class Streaming extends LocalFiles {
      async get() { assert.fail('打包必须逐块读取') }
    }
    await tick(db,new Streaming())
    const record=await admin.get(url)
    assert.equal(record.state,'done')
    assert(record.bytes>72*1024*1024)
    const response=await fetch(server.origin+'/api/'+url+'/download',{headers:admin.copy()})
    assert.equal(response.status,200)
    assert.equal(Number(response.headers.get('content-length')),record.bytes)
    const received=new Map(),digest=createHash('sha256')
    const unzip=new Unzip(entry=>{
      const page=createHash('sha256')
      entry.ondata=(error,chunk,final)=>{
        if(error)throw error
        page.update(chunk)
        if(final)received.set(entry.name,page.digest('hex'))
      }
      entry.start()
    })
    for await(const chunk of response.body) {
      digest.update(chunk)
      unzip.push(chunk)
    }
    unzip.push(new Uint8Array(),true)
    assert.equal(digest.digest('hex'),record.checksum)
    assert(received.delete('book.json'))
    assert(received.delete('index.html'))
    assert.deepEqual(received,expected)
  })

  await t.test('打包完成前过期，释放快照和 ZIP',async()=>{
    const {work,path,item}=await submit()
    await drain()
    await admin.post(path+'/confirm',{revision:2,assets:[item.id]})
    const pack=await admin.post('exports',{work,revision:2},202)
    class Expiring extends LocalFiles {
      async putStream(...args) {
        const result=await super.putStream(...args)
        await exec('UPDATE exports SET expires_at=now() WHERE id=$1',pack.id)
        return result
      }
    }
    await tick(db,new Expiring())
    await admin.get('exports/'+pack.id+'/download',404)
    assert.equal(await get('SELECT 1 FROM export_pages WHERE export_id=$1',pack.id),undefined)
    await drain()
    await assert.rejects(files.get(pack.id),{code:'ENOENT'})
    await admin.get(path+'/images/'+item.id)
  })

  await t.test('停用正在导出的成员，禁止采用 ZIP 并清理文件',async()=>{
    const creator=client()
    const {code}=await admin.post('invites',{dailyImages:1},201)
    await creator.post('activate',{...user('carol'),code})
    const member=await creator.get('me')
    const {id:work}=await creator.post('works',single,201)
    const path='works/'+work
    await creator.post(path+'/draws',command(),202)
    await drain()
    const page=(await creator.get(path)).pages[0]
    await creator.post(path+'/confirm',{revision:2,assets:[page.reading_id]})
    const pack=await creator.post('exports',{work,revision:2},202)
    class Revoked extends LocalFiles {
      async putStream(...args) {
        const result=await super.putStream(...args)
        await admin.post('members/'+member.id+'/disable')
        return result
      }
    }
    await tick(db,new Revoked())
    await creator.get('exports/'+pack.id+'/download',401)
    assert.equal((await get('SELECT state FROM exports WHERE id=$1',pack.id)).state,'cancelled')
    assert.equal(await get('SELECT 1 FROM assets WHERE id=$1',pack.id),undefined)
    await drain()
    await assert.rejects(files.get(pack.id),{code:'ENOENT'})
  })

  await t.test('低磁盘和探测异常暂停派发，清理与主动取消可用，恢复后只画一次',async()=>{
    class LowSpace extends LocalFiles {
      async availableBytes() {return dispatchMinimum-1}
    }
    class Unreadable extends LocalFiles {
      async availableBytes() {throw Error('无法读取文件系统')}
    }
    const {job,item,path}=await submit()
    let calls=0
    const draw=ticket=>{calls++;return mockImage(ticket)}
    await anon.get('admin/queue',401)
    await bob.get('admin/queue',403)
    await exec("UPDATE worker_state SET checked_at=now()-interval '2 minutes'")
    assert.equal((await queue()).pause,'worker')
    await tick(db,files,draw,new LowSpace())
    const low=await queue()
    assert.equal(low.queued,1)
    assert.equal(low.pause,'disk')
    assert.equal(low.free_bytes,low.minimum_bytes-1)
    assert.equal((await admin.get('jobs/'+job)).pages[0].waiting,'disk')
    assert.equal((await admin.get(path)).job.pages[0].waiting,'disk')
    await exec('UPDATE sessions SET library_id=$1 WHERE id=$2',foreign,buser.session)
    assert.equal((await bob.get('admin/queue')).queued,0)
    await bob.get('jobs/'+job,404)
    await exec('UPDATE sessions SET library_id=$1 WHERE id=$2',library,buser.session)
    await tick(db,new Unreadable(),draw)
    const unavailable=await queue()
    assert.equal(unavailable.pause,'unavailable')
    assert.equal(unavailable.free_bytes,null)
    assert.equal(await usage(item),'reserved')
    assert.equal(calls,0)
    await tick(db,files,draw)
    assert.equal(calls,1)
    assert.equal(await usage(item),'settled')
    assert.equal((await queue()).pause,null)
    const other=await submit()
    await tick(db,new LowSpace(),draw)
    await assert.rejects(files.get(item.stage_id),{code:'ENOENT'})
    await admin.post('jobs/'+other.job+'/cancel')
    assert.equal(await usage(other.item),'released')
    assert.equal((await admin.get(other.path)).job,undefined)
    assert.equal(calls,1)
    await admin.remove(path,2)
    await admin.remove(other.path,1)
    await drain()
  })

  await t.test('明确未计费才重新排队，冷却期间可取消，结果不明只进入核账',async()=>{
    const first=await submit()
    let attempts=0
    const limited=()=>{attempts++;throw new ModelBusy()}
    await tick(db,files,limited)
    const page=(await admin.get('jobs/'+first.job)).pages[0]
    assert.equal(page.state,'queued')
    assert.equal(page.waiting,'throttled')
    assert(page.retry_at)
    assert.equal((await queue()).model_retry_at,page.retry_at)
    assert.equal(await usage(first.item),'reserved')
    await exec("UPDATE worker_state SET model_retry_at=now()+interval '1 minute'")
    const next=await submit()
    await tick(db,files,limited)
    assert.equal(attempts,1)
    assert.equal((await admin.get('jobs/'+next.job)).pages[0].waiting,'throttled')
    await admin.post('jobs/'+first.job+'/cancel')
    assert.equal(await usage(first.item),'released')
    await exec('UPDATE worker_state SET model_retry_at=now()')
    await tick(db,files,limited)
    assert.equal(attempts,2)
    assert.equal(await usage(next.item),'reserved')
    await exec('UPDATE worker_state SET model_retry_at=now()')
    await tick(db,files,ticket=>{attempts++;return mockImage(ticket)})
    assert.equal(attempts,3)
    assert.equal(await usage(next.item),'settled')
    assert.equal((await queue()).queued,0)
    assert.equal((await queue()).pause,null)
    const before=(await queue()).reviews
    const unknown=await submit()
    await tick(db,files,()=>{throw Error('回执超时')})
    assert.equal(await usage(unknown.item),'review')
    assert.equal((await admin.get(unknown.path)).job.state,'review')
    assert.equal((await queue()).reviews,before+1)
    const {attempt_id}=await get('SELECT attempt_id FROM usage_ledger WHERE item_id=$1',unknown.item.id)
    await admin.post('admin/reviews/'+attempt_id,{charged:false})
    assert.equal(await usage(unknown.item),'released')
    assert.equal((await queue()).reviews,before)
    await admin.remove(first.path,1)
    await admin.remove(next.path,2)
    await admin.remove(unknown.path,1)
    await drain()
  })

  await t.test('绘制按作品逐页轮转',async()=>{
    const {id:long}=await admin.post('works',draft,201)
    await admin.post('works/'+long+'/draws',command(),202)
    const short=await submit()
    const order=[]
    const draw=ticket=>{
      order.push([ticket.work,ticket.num])
      return mockImage(ticket)
    }
    for(let i=0;i<3;i++)await tick(db,files,draw)
    assert.deepEqual(order,[[long,1],[short.work,1],[long,2]])
    await admin.remove('works/'+long,2)
    await admin.remove(short.path,2)
    await drain()
  })

  await t.test('绘制、复制和导出共用本库上限，双会话争最后一位，原回执可复用',async()=>{
    const other=client()
    await other.post('login',adminData)
    await other.get('me')
    const source=await submit()
    await drain()
    await admin.post(source.path+'/confirm',{revision:2,assets:[source.item.id]})
    const configureLimit=async n=>{
      await exec('UPDATE libraries SET daily_images=$1 WHERE id=$2',n,library)
      await exec('UPDATE memberships SET daily_images=$1 WHERE library_id=$2 AND user_id=$3',n,library,manager.id)
    }
    const create=async count=>{
      const pages=Array.from({length:count},()=>single.pages[0])
      const work=await admin.post('works',{...single,pages},201)
      return 'works/'+work.id
    }
    await configureLimit(500)
    const first=await create(48),second=await create(45),target=await create(1)
    const request=command()
    const job=await admin.post(first+'/draws',request,202)
    await admin.post(second+'/draws',command(),202)
    const copy={operation:id(),revision:1,page:1,source:source.work,reading:source.item.id}
    const copied=await admin.post(target+'/copies',copy,202)
    const delivery={work:source.work,revision:2}
    const pack=await admin.post('exports',delivery,202)
    const paths=[await create(1),await create(1)]
    const responses=await Promise.all([admin,other].map((c,index)=>fetch(server.origin+'/api/'+paths[index]+'/draws',{
      method:'POST',headers:{...c.copy(),origin:server.origin,'x-book-request':'1','content-type':'application/json'},
      body:JSON.stringify(command())})))
    assert.deepEqual(responses.map(r=>r.status).sort(),[202,429])
    const rejected=responses.findIndex(r=>r.status===429)
    assert.match((await responses[rejected].json()).message,/后台任务/)
    await responses[1-rejected].arrayBuffer()
    const full=await queue()
    assert.equal(full.limit,96)
    assert.equal(full.queued,95)
    assert.equal(full.exports,1)
    assert.deepEqual(await other.post(first+'/draws',request,202),job)
    assert.deepEqual(await other.post(target+'/copies',copy,202),copied)
    assert.deepEqual(await other.post('exports',delivery,202),pack)
    assert.equal((await get("SELECT count(*)::int AS n FROM usage_ledger WHERE state='reserved'")).n,94)
    await admin.post('jobs/'+job.id+'/cancel')
    await admin.post(paths[rejected]+'/draws',command(),202)
    for(const path of [first,second,target,...paths])await admin.remove(path,1)
    await admin.remove(source.path,2)
    await configureLimit(100)
    await drain()
    assert.equal((await queue()).queued,0)
    assert.equal((await queue()).exports,0)
    assert.equal(await get("SELECT 1 FROM usage_ledger WHERE state='reserved'"),undefined)
  })

  await t.test('阅读进度跨会话续读，改稿缩页后限制页码，拒绝旧稿进度',async()=>{
    const book=await admin.post('works',draft,201)
    const path='works/'+book.id
    const other=client()
    await other.post('login',adminData)
    await other.get('me')
    await admin.put(path+'/progress',{revision:1,page:3},409)
    await admin.put(path+'/progress',{revision:1,page:2})
    assert.equal((await other.get(path)).position,2)
    await other.put(path+'/draft',{revision:1,...single})
    await admin.put(path+'/progress',{revision:1,page:1},409)
    assert.equal((await admin.get(path)).position,1)
    await other.remove(path,2)
    await admin.put(path+'/progress',{revision:2,page:1},404)
    await other.post('logout')
  })

  await t.test('原文与分镜分别存稿，试画仅本人可见，调序保留插画，过期试画禁止采用',async()=>{
    const data={...draft,story:'私有原文\n第二段。',characters:'小猫戴着红围巾',frame:'square'}
    const {id:work}=await admin.post('works',data,201)
    const path='works/'+work
    const request={...command(),trial:1}
    const trial=await admin.post(path+'/draws',request,202)
    assert.deepEqual(await admin.post(path+'/draws',request,202),trial)
    await admin.post(path+'/draws',{...request,trial:2},409)
    await admin.post(path+'/draws',{...command(),trial:3},409)
    await drain()
    const result=await admin.get(path)
    const reading=result.pages[0].trial_id
    assert.equal(result.pages[0].reading_id,null)
    assert.equal(result.revision,1)
    assert.equal(result.story,data.story)
    assert.equal(PNG.sync.read(await admin.get(path+'/images/'+reading)).width,400)
    await exec("UPDATE memberships SET role='admin' WHERE library_id=$1 AND user_id=$2",library,buser.id)
    try {
      const preview=await bob.get(path)
      assert.equal(preview.story,undefined)
      assert.equal(preview.characters,undefined)
      assert.equal(preview.pages[0].trial_id,null)
      await bob.get(path+'/images/'+reading,404)
      await bob.post(path+'/adopt',{revision:1,page:1,reading},404)
    } finally {
      await exec("UPDATE memberships SET role='creator' WHERE library_id=$1 AND user_id=$2",library,buser.id)
    }
    await admin.post(path+'/adopt',{revision:1,page:2,reading},409)
    await admin.post(path+'/adopt',{revision:1,page:1,reading})
    await admin.post(path+'/draws',{...command(2),trial:1},202)
    await drain()
    const page=(await admin.get(path)).pages[0]
    assert.equal(page.reading_id,reading)
    assert(page.trial_id)
    const pages=[{...draft.pages[1],from:2},{...draft.pages[0],from:1}]
    await admin.put(path+'/draft',{...data,revision:2,pages})
    await admin.post(path+'/adopt',{revision:3,page:1,reading:page.trial_id},409)
    await admin.get(path+'/images/'+page.trial_id,404)
    assert.equal((await admin.get(path)).pages[1].reading_id,reading)
    await admin.remove(path,3)
    await drain()
    await assert.rejects(files.get(page.trial_id),{code:'ENOENT'})
  })

  await t.test('24 页跨会话续改，采用一页试画后只绘制 23 页，确认、下载和删除',async()=>{
    const pages=Array.from({length:24},(_,i)=>({
      body:'故事第 '+(i+1)+' 页。',prompt:'画面 '+(i+1),scene:i===2?'树林':'小桥'
    }))
    const data={title:'小桥边的旅行',story:pages.map(p=>p.body).join('\n'),style:'水彩',
      characters:'小猫和纸船',frame:'portrait',pages}
    const {id:work}=await admin.post('works',data,201)
    const path='works/'+work
    const device=client()
    await device.post('login',adminData)
    await device.get('me')
    const opened=await device.get(path)
    assert.equal(opened.pages.length,24)
    pages[23].body='回家了。<script>故事正文</script>&'
    await device.put(path+'/draft',{...data,revision:opened.revision})
    await admin.put(path+'/draft',{...data,revision:1},409)
    await device.post('logout')
    await device.get(path,401)
    await device.post('login',adminData)
    await device.get('me')
    const changed=await device.get(path)
    assert.equal(changed.pages[23].body,pages[23].body)
    assert.equal(changed.story,data.story)
    const trial=await device.post(path+'/draws',{...command(2),trial:1},202)
    await drain()
    const reading=(await admin.get(path)).pages[0].trial_id
    const preview=PNG.sync.read(await device.get(path+'/images/'+reading))
    assert.deepEqual([preview.width,preview.height],[320,480])
    await admin.post(path+'/adopt',{revision:2,reading,page:1})
    const batch=await device.post(path+'/draws',command(3),202)
    assert.equal((await admin.get('jobs/'+batch.id)).pages.length,23)
    const calls=[]
    const draw=ticket=>{
      calls.push(ticket)
      return mockImage(ticket)
    }
    for(let i=0;i<23;i++)assert(await tick(db,files,draw))
    assert.equal(calls.length,23)
    assert.deepEqual(calls.map(t=>t.num),pages.slice(1).map((_,i)=>i+2))
    assert.equal(calls[0].reference,reading)
    assert.equal(calls[1].reference,null)
    assert.equal(calls[2].reference,reading)
    assert(calls.every(t=>t.prompt.includes(data.characters)))
    const amounts=await get(`SELECT count(*)::int AS total,count(*) FILTER(WHERE u.state='settled')::int AS settled
      FROM usage_ledger u JOIN job_items i ON i.id=u.item_id WHERE i.job_id IN ($1,$2)`,trial.id,batch.id)
    assert.deepEqual(amounts,{total:24,settled:24})
    const ready=await admin.get(path)
    const assets=ready.pages.map(p=>p.reading_id)
    assert.equal(assets[0],reading)
    assert.equal(new Set(assets).size,24)
    await admin.post(path+'/confirm',{revision:4,assets})
    const confirmed=await device.get(path+'/result')
    await device.put(path+'/progress',{revision:4,page:8})
    assert.equal((await admin.get(path)).position,8)
    assert.equal(confirmed.position,undefined)
    assert.equal(confirmed.story,undefined)
    assert.equal(confirmed.pages[0].prompt,null)
    const pack=await device.post('exports',{work,revision:4},202)
    await drain()
    const zip=unzipSync(await admin.get('exports/'+pack.id+'/download'))
    const manifest=JSON.parse(strFromU8(zip['book.json']))
    const offline=strFromU8(zip['index.html'])
    assert.match(offline,/&lt;script&gt;故事正文&lt;\/script&gt;&amp;/)
    assert.doesNotMatch(offline,/<script|https?:|画面 1|小猫和纸船/)
    assert.equal(offline.match(/<article /g).length,24)
    assert.match(offline,/src="pages\/24.png"/)
    assert.deepEqual(manifest.pages.map(p=>p.body),pages.map(p=>p.body))
    for(const [i,page] of manifest.pages.entries())assert.deepEqual(Buffer.from(zip[page.image]),await files.get(assets[i]))
    const {cleanup}=await admin.remove(path,4)
    await drain(60)
    assert.equal((await device.get('cleanups/'+cleanup)).pending,false)
    await device.get('exports/'+pack.id+'/download',404)
    await device.post('logout')
  })

  await t.test('同名绘本各自独立，48 页长文可完整保存',async()=>{
    const pages=Array.from({length:48},(_,i)=>({body:'风'.repeat(1498)+String(i+1),prompt:'画'.repeat(2000)}))
    const story=pages.map(p=>p.body).join('')
    const long=await admin.post('works',{...draft,story,pages},201)
    const short=await admin.post('works',single,201)
    assert.notEqual(long.id,short.id)
    const data=await admin.get('works/'+long.id)
    assert.equal(data.story,story)
    assert.equal(data.pages[47].body,pages[47].body)
    await admin.remove('works/'+long.id,1)
    assert.equal((await admin.get('works/'+short.id)).pages.length,1)
    await admin.remove('works/'+short.id,1)
  })

  await t.test('加密备份与空库恢复演练',async drill=>{
    const recovery=new Database('drill'),targetFiles=new LocalFiles('drill')
    const password=id(),directory=backupDirectory(),path=directory+'/vault.sqlite'
    let recovered
    drill.after(async()=>{
      await recovered?.close()
      await recovery.close()
      await targetFiles.disposeTest()
      assert.equal(directory,'.runtime/backup-test-'+process.env.PB_TEST_RUN)
      await rm(directory,{recursive:true,force:true})
    })
    await migrate(recovery)
    const query=(sql,...args)=>recovery.tx(q=>q.one(sql,...args))
    assert.equal((await query('SELECT current_database() AS name')).name,'pb_drill')
    const source=await submit()
    await drain()
    const target=await admin.post('works',{...single,title:'恢复演练专用标题',story:'恢复前原文',characters:'纸船'},201)
    const dest='works/'+target.id
    await admin.post(dest+'/copies',{operation:id(),revision:1,page:1,source:source.work,reading:source.item.id},202)
    await drain()
    const reading=(await admin.get(dest)).pages[0].reading_id
    const original=(await get('SELECT original_id FROM assets WHERE id=$1',reading)).original_id
    await admin.post(dest+'/confirm',{revision:2,assets:[reading]})
    await admin.put(dest+'/sample',{revision:2,sample:true})
    const expected=await admin.get(dest)
    const other=await admin.post('works',single,201)
    const creator=client(),creatorData=user('later-disabled')
    await creator.post('activate',{...creatorData,code:(await admin.post('invites',{},201)).code})
    const member=await creator.get('me')
    const invite=await admin.post('invites',{},201)
    const pending=await submit()
    const attempt=await get('SELECT attempt_id FROM usage_ledger WHERE item_id=$1',pending.item.id)
    const ledger=`SELECT attempt_id,actor_id,library_id,usage_day::text,
      CASE WHEN state='reserved' THEN 'review' ELSE state END AS state FROM usage_ledger ORDER BY attempt_id`
    const expectedLedger=await db.tx(q=>q.rows(ledger))
    const readable=(await admin.get('works')).find(w=>w.page_count===24&&w.confirmed)
    await admin.put('works/'+readable.id+'/progress',{revision:readable.revision,page:8})
    const first=await backup(db,files,password)
    await drill.test('公共备份隔离正文，错误口令和读错保留原恢复点',async()=>{
      await assert.rejects(backup(db,files,id()))
      class Unavailable extends LocalFiles {
        async get() {throw Error('源图片读错')}
      }
      await assert.rejects(backup(db,new Unavailable(),password),/源图片读错/)
      const vault=BackupVault.open(password)
      try {
        const {catalog,generation}=vault.startRestore()
        const index=JSON.parse(catalog.toString())
        assert.equal(index.at,first.at)
        assert(!catalog.includes(expected.title))
        assert(!catalog.includes('PRIVATE-a'))
        assert(!('sessions' in index||'invitations' in index))
        const manifest=JSON.parse(vault.get(generation,target.id,'manifest').toString())
        assert.equal(manifest.work.title,expected.title)
        assert.deepEqual(manifest.images.map(a=>a.id),[original,reading])
      } finally {vault.close()}
    })

    let cleanup
    class DeleteWhileReading extends LocalFiles {
      async get(key,...args) {
        if(key===source.item.original_id) {
          await assertNoTransaction()
          cleanup=(await admin.remove(source.path,2)).cleanup
          assert.equal(await tick(db,files),false)
        }
        return super.get(key,...args)
      }
    }
    const snapshot=await backup(db,new DeleteWhileReading(),password)
    assert(cleanup)
    await drill.test('备份期间删除，备份库暂不可用时仍显示清理中，重试清除全部副本',async()=>{
      await exec("UPDATE pending_cleanup SET retry_at=now()-interval '1 minute' WHERE backup")
      await rename(path,path+'.offline')
      try {
        await assert.rejects(tick(db,files),/缺少已绑定的备份库/)
        assert((await admin.get('cleanups/'+cleanup)).pending)
        await admin.remove('works/'+other.id,1,503)
        await admin.get('works/'+other.id)
      } finally {await rename(path+'.offline',path)}
      await exec('UPDATE pending_cleanup SET retry_at=now() WHERE backup')
      await drain()
      assert.equal((await admin.get('cleanups/'+cleanup)).pending,false)
      const store=new DatabaseSync(path)
      try {
        assert.equal(store.prepare('SELECT 1 FROM records WHERE work=?').get(source.work),undefined)
        assert.equal(store.prepare('SELECT count(*) AS n FROM records WHERE work=?').get(target.id).n,3)
        assert.equal(store.prepare('SELECT count(DISTINCT generation) AS n FROM records').get().n,1)
      } finally {store.close()}
    })
    await admin.post('members/'+member.id+'/disable')
    await admin.remove('works/'+other.id,1)
    await drill.test('拒绝非空库、错误口令和损坏的图片，失败后无业务记录',async()=>{
      await assert.rejects(restore(db,files,password),/空数据库/)
      await assert.rejects(restore(recovery,targetFiles,id()))
      const existing=id()
      await targetFiles.put(existing,Buffer.from('现有文件'))
      await assert.rejects(restore(recovery,targetFiles,password),/目录须为空/)
      assert.equal((await targetFiles.get(existing)).toString(),'现有文件')
      await targetFiles.delete(existing)
      const store=new DatabaseSync(path)
      const row=store.prepare('SELECT body FROM records WHERE part=?').get(original)
      try {
        store.prepare('UPDATE records SET body=zeroblob(length(body)) WHERE part=?').run(original)
        await assert.rejects(restore(recovery,targetFiles,password))
        assert.equal(await query('SELECT 1 FROM accounts'),undefined)
        await assert.rejects(targetFiles.get(reading),{code:'ENOENT'})
      } finally {
        store.prepare('UPDATE records SET body=? WHERE part=?').run(row.body,original)
        store.close()
      }
    })
    await drill.test('恢复写入中断后重试，核对作品、权限、会话、邀请与用量',async()=>{
      class Interrupted extends LocalFiles {
        async put(...args) {
          await super.put(...args)
          throw Error('恢复写入中断')
        }
      }
      await assert.rejects(restore(recovery,new Interrupted('drill'),password),/恢复写入中断/)
      assert.equal(await query('SELECT 1 FROM accounts'),undefined)
      const started=performance.now()
      const report=await restore(recovery,targetFiles,password)
      drill.diagnostic('恢复点 '+report.at+'，恢复 '+report.works+' 件作品、'+report.images+' 张图片，排除 '+
        report.excluded+' 件，耗时 '+Math.round(performance.now()-started)+' ms')
      assert.equal(report.at,snapshot.at)
      assert.equal(report.excluded,2)
      assert.equal(report.works,snapshot.works-2)
      assert.equal(report.images,snapshot.images-2)
      assert.equal((await query('SELECT count(*)::int AS n FROM works')).n,report.works)
      assert.equal((await query('SELECT count(*)::int AS n FROM assets')).n,report.images)
      assert.equal(await query('SELECT 1 FROM sessions UNION ALL SELECT 1 FROM invitations UNION ALL SELECT 1 FROM jobs UNION ALL SELECT 1 FROM exports'),undefined)
      assert.deepEqual(await recovery.tx(q=>q.rows(ledger)),expectedLedger)
      const members='SELECT * FROM memberships ORDER BY library_id,user_id'
      assert.deepEqual(await recovery.tx(q=>q.rows(members)),await db.tx(q=>q.rows(members)))
      recovered=await start(recovery,targetFiles)
      const reader=client(recovered)
      await reader.send('GET','me',401,undefined,admin.copy())
      await reader.post('activate',{...user('revoked'),code:invite.code},400)
      await reader.post('login',creatorData,401)
      await reader.post('login',adminData)
      assert.equal((await reader.get('me')).enabled,false)
      await reader.get(source.path,404)
      await reader.get('works/'+other.id,404)
      assert.deepEqual(await reader.get(dest),expected)
      assert.equal((await reader.get('works/'+readable.id)).position,8)
      assert.deepEqual(await reader.get(dest+'/images/'+reading),await files.get(reading))
      assert.deepEqual(await targetFiles.get(original),await files.get(original))
      await reader.get(dest+'/images/'+original,404)
      await reader.post('admin/reviews/'+attempt.attempt_id,{charged:false})
      assert.equal((await query('SELECT state FROM usage_ledger WHERE attempt_id=$1',attempt.attempt_id)).state,'released')
      await assert.rejects(restore(recovery,targetFiles,password),/空数据库/)
      const store=new DatabaseSync(path)
      try {assert.equal(store.prepare('SELECT 1 FROM records WHERE work=?').get(other.id),undefined)}
      finally {store.close()}
    })
  })
})

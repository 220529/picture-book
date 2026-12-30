import { test } from 'node:test'
import {relayManagement} from './relay-management.mjs'
import {checkDiagram} from './schema.mjs'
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
import { backupDirectory,replicaDirectory,BackupVault } from '../dist/adapters/backup.js'
import { backup,restore } from '../dist/modules/backup.js'
import {setMode} from '../dist/modules/release.js'
import { Identity } from '../dist/modules/identity.js'
import { dispatchMinimum } from '../dist/modules/queue.js'
import { start } from '../dist/api/app.js'
import { claim,finish,tick,mockImage,ModelBusy } from '../dist/worker/runner.js'
import { readingImage } from '../dist/worker/images.js'
import { coversStory,exampleStory,paginate,shiftBoundary,startDraft } from '../../frontend/online/story.ts'

assert.equal(environment().stage,'test')
const db=new Database(),files=new LocalFiles(),staging=new LocalFiles('stage')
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
    await staging.disposeTest()
  })
  await migrate(db)
  await migrate(db)
  assert.equal((await get('SELECT count(*)::int AS n FROM migrations')).n,23)
  await t.test('数据字典覆盖所有表和视图，按列解释联合主键及复合外键',async()=>{
    const missing=await db.tx(q=>q.rows(`SELECT c.relname,a.attname FROM pg_class c
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      LEFT JOIN data_dictionary d ON d."表名"=c.relname AND d."字段名"=a.attname
      WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v')
        AND (coalesce(d."表说明",'') COLLATE "C" !~ '[一-龥]' OR coalesce(d."字段说明",'') COLLATE "C" !~ '[一-龥]')`))
    assert.deepEqual(missing,[])
    assert.deepEqual(await get(`SELECT array_agg("字段名"::text ORDER BY "序号") AS keys
      FROM data_dictionary WHERE "表名"='pages' AND "主键"='是'`),{keys:['work_id','num']})
    assert.equal((await get(`SELECT "外键指向" AS target FROM data_dictionary
      WHERE "表名"='pages' AND "字段名"='reading_id'`)).target,'assets.id')
    assert.equal((await get(`SELECT count(*)::int AS n FROM data_dictionary
      WHERE "默认值或生成规则"='uuidv7()'`)).n,14)
    assert.equal((await get(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public'
      AND indexname IN ('usage_by_day','ledger_history')`)).n,2)
    assert.equal(await get(`SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid
      WHERE c.relnamespace='public'::regnamespace AND NOT i.indisvalid`),undefined)
  })
  await t.test('离线关系图与真实字段、主键、外键和删除规则一致',()=>db.tx(checkDiagram))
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
    const css=markup.match(/href="\/(assets\/[\w.-]+\.css)"/)?.[1]
    assert(css)
    for(const [file,type] of [['app.js','text/javascript'],[css,'text/css'],['logo.svg','image/svg+xml'],['story-hill.svg','image/svg+xml']]){
      const res=await fetch(server.origin+'/'+file)
      assert.equal(res.status,200)
      assert(res.headers.get('content-type').startsWith(type))
      const bytes=await res.arrayBuffer()
      assert(bytes.byteLength>100)
      if(file==='app.js')assert.match(Buffer.from(bytes).toString(),/登录绘本馆/)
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
  for(const key of [buser.id,buser.session,bk])assert.equal(key[14],'7')
  await bob.post('works/'+bk+'/draws',command(),429)
  const library=(await get('SELECT library_id FROM memberships WHERE user_id=$1',author.id)).library_id
  assert.equal((await alice.get('usage')).rows[0].quota,20)
  assert.equal((await admin.get('admin/usage')).rows[0].quota,100)
  await alice.get('admin/usage',403)
  await bob.get('admin/receipts',403)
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
  let edits
  await db.tx(async q=>{
    await q.one('SELECT 1 FROM works WHERE id=$1 FOR UPDATE',work)
    edits=Promise.all([alice,second].map(c=>fetch(server.origin+'/api/'+path+'/draft',{
      method:'PUT',headers:{...c.copy(),origin:server.origin,'x-book-request':'1','content-type':'application/json'},
      body:JSON.stringify({...draft,revision:1})})))
    for(let i=0;i<100;i++){
      const waiting=await get(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database()
        AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE OF w%'`)
      if(waiting.n===2)return
      await sleep(25)
    }
    assert.fail('未观察到两个交叠等待作品锁的事务')
  })
  const competing=await edits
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
  const thumbnail=await alice.get(path+'/covers/'+assets[0])
  assert.equal(PNG.sync.read(thumbnail).width,120)
  await bob.get(path+'/covers/'+assets[0],404)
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
  await second.send('GET',imagePath,401,undefined,savedSession)
  await second.send('GET','jobs/'+redraw.id,401,undefined,savedSession)
  await alice.get('me')

  const free='works/'+other.id
  const pending=await alice.post(free+'/draws',command(),202)
  const ticket=await db.tx(claim)
  assert.equal(ticket.job,pending.id)
  for(const key of [ticket.job,ticket.id,ticket.original,ticket.attempt])assert.equal(key[14],'7')
  assert.equal(ticket.lease[14],'4')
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
  assert.equal((await alice.get('usage')).rows[0].reserved,1)
  assert.equal((await admin.get('admin/usage')).rows[0].settled,4)
  assert.equal((await admin.get('usage')).rows[0].reserved,0)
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
      const staged=await staging.get(item.stage_id)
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
      assert.deepEqual(await staging.get(item.stage_id),staged)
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
      await assert.rejects(staging.get(item.stage_id),{code:'ENOENT'})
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
    const staged=await staging.get(item.stage_id)
    assert.equal((await admin.get(path)).pages[0].reading_id,null)
    await expireLease(item)
    await runWorker(async()=>{
      const state=await admin.get('jobs/'+job)
      return state.state==='done'&&!await get('SELECT 1 FROM pending_cleanup WHERE asset_id=$1',item.stage_id)
    })
    assert.deepEqual(await files.get(item.original_id),staged)
    assert.deepEqual(await admin.get(path+'/images/'+item.id),readingImage(PNG.sync.read(staged)))
    await assert.rejects(readdir(partial),{code:'ENOENT'})
    await assert.rejects(staging.get(item.stage_id),{code:'ENOENT'})
    assert.equal((await get('SELECT state FROM usage_ledger WHERE item_id=$1',item.id)).state,'settled')
  })

  await t.test('已上传文件与登记的摘要不符，从暂存恢复正确内容',async()=>{
    const {path,item}=await submit()
    const ticket=await db.tx(claim)
    const original=mockImage(ticket)
    const different=mockImage({...ticket,prompt:'另一幅画'})
    assert.notEqual(hash(different),hash(original))
    await staging.put(item.stage_id,original)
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
    await assert.rejects(tick(db,files,draw,staging,()=>{throw new ModelBusy('转码中断')}),/转码中断/)
    const job=await admin.get('jobs/'+redraw.id)
    assert.equal(job.pages[0].progress,'processing')
    assert.equal(job.pages[0].waiting,'processing')
    assert.equal((await queue()).pause,null)
    assert.equal((await get('SELECT state FROM usage_ledger WHERE item_id=$1',next.id)).state,'settled')
    assert.deepEqual(await admin.get(path+'/images/'+item.id),old)
    await admin.get(path+'/images/'+next.original_id,404)
    const original=await files.get(next.original_id)
    assert.equal(PNG.sync.read(original).width,960)
    await staging.delete(next.stage_id)
    await expireLease(next)
    class LostReadingReceipt extends LocalFiles {
      async putStream(key,...args) {
        assert.equal(key,next.id)
        await super.putStream(key,...args)
        throw Error('阅读图回执丢失')
      }
    }
    const convert=image=>{conversions++;return readingImage(image)}
    await assert.rejects(tick(db,new LostReadingReceipt(),draw,staging,convert),/阅读图回执丢失/)
    await expireLease(next)
    await tick(db,files,draw,staging,convert)
    assert.equal(calls,1)
    assert.equal(conversions,1)
    const current=await admin.get(path)
    assert.equal(current.revision,3)
    assert.equal(current.pages[0].reading_id,next.id)
    const reading=await admin.get(path+'/images/'+next.id)
    assert.equal(PNG.sync.read(reading).width,480)
    assert.deepEqual(reading,readingImage(PNG.sync.read(original)))
    await drain()
    await admin.get(path+'/images/'+item.id,404)
    assert.deepEqual(await admin.get(path+'/history/'+item.id),old)
    await admin.remove(path,current.revision)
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
      await staging.put(item.stage_id,reading)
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
      for(const key of [item.id,item.original_id,item.stage_id,target])await assert.rejects((key===item.stage_id?staging:files).get(key),{code:'ENOENT'})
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
    await assert.rejects(staging.get(item.stage_id),{code:'ENOENT'})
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
    assert.deepEqual(calls[0].referenceData,await files.get(reading))
    assert.equal(calls[1].referenceData,undefined)
    assert.equal(new Set(calls.map(c=>c.attempt)).size,23)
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

  await t.test('超管配置、默认切换和模型停用，旧操作回执不变，越权参考图被拒',async()=>{
    const {id:work}=await admin.post('works',single,201)
    const path='works/'+work
    await admin.post(path+'/draws',{...command(),character:id()},404)
    await admin.put('models/mock',{enabled:true,preferred:true})
    await admin.put('models/sketch',{enabled:true})
    const budget={images:1000,text:10,fen:0,models:['mock','writer','sketch']}
    await admin.put('models/writer',{enabled:true})
    await admin.put('budgets/'+manager.id,budget)
    const body={operation:id(),revision:1}
    const receipt=await admin.post(path+'/draws',body,202)
    await admin.put('models/sketch',{enabled:true,preferred:true})
    assert.deepEqual(await admin.post(path+'/draws',body,202),receipt)
    await admin.post(path+'/draws',{...body,model:'sketch'},409)
    await drain()
    assert.equal((await admin.get('jobs/'+receipt.id)).model,'mock')
    const result=await admin.get(path)
    const retry={...command(2),model:'sketch',trial:1,character:result.pages[0].reading_id}
    const second=await admin.post(path+'/draws',retry,202)
    await admin.put('models/sketch',{enabled:false})
    await drain()
    assert.equal((await admin.get('jobs/'+second.id)).state,'cancelled')
    assert.deepEqual(await admin.post(path+'/draws',retry,202),second)
    await admin.put('models/mock',{enabled:true,preferred:true})
    await admin.remove(path,2)
    await drain()
  })
  await t.test('中转服务密钥、权限、版本隔离、预算、测试与实际任务分流',sub=>
    relayManagement(sub,{admin,creator:bob,manager,get,drain,single}))
  await t.test('文本分镜重复提交和私人对话隔离，管理员拒读，删除联动',async()=>{
    const creator=client()
    const code=(await admin.post('invites',{},201)).code
    await creator.post('activate',{...user('text-user'),code})
    const me=await creator.get('me')
    const work=await creator.post('works',single,201)
    const op={instruction:'分成两页',story:'石桥。回家。',count:2,task:'plan',model:'writer',
      confirmFen:0,operation:id(),work:work.id,revision:1}
    await creator.post('writing',op,429)
    await admin.put('budgets/'+me.id,{images:0,text:1,fen:0,models:['writer']})
    const reply=await creator.post('writing',op)
    assert.equal(reply.pages.length,2)
    assert.deepEqual(await creator.post('writing',op),reply)
    await creator.post('writing',{...op,count:1},409)
    await creator.post('writing',{...op,operation:id()},429)
    assert.equal((await creator.get('conversation/'+work.id)).length,1)
    await admin.get('conversation/'+work.id,404)
    assert.equal((await creator.get('works/'+work.id)).revision,1)
    await creator.remove('works/'+work.id,1)
    assert.equal(await get('SELECT 1 FROM private_messages WHERE work_id=$1',work.id),undefined)
    assert.equal((await creator.get('usage')).rows[1].settled,1)
    assert.equal((await creator.get('receipts'))[0].actual_fen,0)
  })

  await t.test('个人对话按作者分组，过期的清空确认和已删对话续写均拒绝',async()=>{
    const thread=id()
    const talk=(revision,question,operation=id())=>({instruction:question,task:'chat',model:'writer',story:'',
      count:1,confirmFen:0,conversation:{id:thread,revision},operation})
    const first=talk(0,'小树的晚安故事')
    const reply=await admin.post('writing',first)
    assert.deepEqual(await admin.post('writing',first),reply)
    const history=await admin.post('chats/list',{id:thread})
    assert.equal(history.active.messages.length,2)
    assert.equal(history.active.messages[1].title,'小树的晚安故事')
    assert.equal((await bob.post('chats/list',{id:thread})).active,undefined)
    await bob.post('chats/remove',{id:thread,revision:2},409)
    const scope={scope:'day',day:history.day}
    const preview=await admin.post('chats/clear-preview',scope)
    await admin.post('writing',{...talk(2,'引用提问'),sourceIndex:0},400)
    await admin.post('writing',{...talk(2,'改写'),sourceIndex:1})
    const revised=await admin.post('chats/list',{id:thread})
    assert.equal(revised.active.messages[3].sourceIndex,1)
    assert.equal(revised.active.messages[1].content,reply.answer)
    assert(revised.active.messages[3].content.includes('萤火虫'))
    await admin.post('writing',talk(2,'过期回复'),409)
    await admin.post('chats/clear',{...scope,revision:preview.revision},409)
    const updated=await admin.post('chats/clear-preview',scope)
    await admin.post('chats/clear',{...scope,revision:updated.revision})
    await admin.post('writing',talk(4,'已删除的会话'),409)
    assert.equal((await admin.post('chats/list',{id:thread})).active,undefined)
  })

  await t.test('锁定原文断点与单页编辑，试画撤回再采用，成书重试只提交一次',async()=>{
    const instruction='分镜',segments=['走过石桥。','回家了。']
    const plan={instruction,task:'plan',story:segments.join(''),segments,model:'writer',count:2,operation:id(),confirmFen:0}
    await admin.post('writing',{...plan,segments:segments.slice().reverse()},400)
    const reply=await admin.post('writing',plan)
    assert.deepEqual(reply.pages.map(p=>p.body),segments)
    await bob.post('works',{...draft,planOperation:plan.operation},409)
    const {id:book}=await admin.post('works',{...draft,planOperation:plan.operation,options:{manuscript:true,layout:'float',size:'1536x864',writer:'writer',
      model:'mock',pageEnds:[1,2],targetPages:2},pages:reply.pages.map(({body,prompt,scene})=>({body,prompt,scene}))},201)
    const path='works/'+book
    const portrait='data:image/png;base64,'+PNG.sync.write(new PNG({width:8,height:6})).toString('base64')
    await admin.put(path+'/reference',{revision:1,portrait:'data:image/png;base64,AA=='},400)
    await bob.put(path+'/reference',{revision:1,portrait},404)
    await admin.put(path+'/reference',{revision:1,portrait})
    assert((await admin.get(path)).portrait.startsWith('data:image/png;base64,'))
    await admin.put(path+'/options',{revision:2,patch:{setting:{period:'春天',wardrobe:'红衣',places:'河边'}}})
    await admin.post(path+'/draws',{...command(3),trial:1,portrait:true},202)
    await drain()
    const reading=(await admin.get(path)).pages[0].trial_id
    await admin.get(path+'/originals/'+reading,404)
    const edit={revision:3,page:2,body:'回家了。',prompt:'月色'}
    await admin.put(path+'/page',edit)
    await admin.put(path+'/page',edit,409)
    assert.equal((await admin.get(path)).pages[0].trial_id,reading)
    await admin.post(path+'/adopt',{revision:4,reading,page:1,model:'mock',anchor:true})
    await admin.post(path+'/unadopt',{revision:5,reading})
    assert.equal((await admin.get(path)).options.reference,undefined)
    await admin.post(path+'/adopt',{revision:6,reading,page:1,model:'mock'})
    const publish={revision:7,title:'过桥',operation:id(),draw:true,model:'mock',adopted:[reading]}
    await admin.post(path+'/publish',{...publish,adopted:[]},409)
    await bob.post(path+'/publish',publish,404)
    assert.equal((await admin.post(path+'/publish',publish)).id,book)
    assert.equal((await admin.post(path+'/publish',publish)).id,book)
    assert.equal((await admin.get(path)).job.pages.length,1)
    await drain()
    const ready=await admin.get(path)
    assert.equal(ready.options.manuscript,undefined)
    assert.equal(ready.pages[0].reading_id,reading)
    assert.equal(ready.pages[1].prompt,'月色')
    assert.equal(ready.pages[0].drawn_by,'mock')
    assert(Date.parse(ready.pages[0].drawn_at)>0)
    assert.equal(ready.options.setting.places,'河边')
    assert.equal((await admin.get(path+'/originals/'+reading)).readUInt32BE(16),1536)
    await bob.get(path+'/originals/'+reading,404)
    assert((await admin.get(path+'/info')).bytes>0)
    await admin.post(path+'/draws',{...command(ready.revision),redrawAll:true},202)
    await drain()
    await admin.get(path+'/originals/'+reading,404)
    await admin.remove(path,(await admin.get(path)).revision)
    await drain()
    await admin.post('writing',plan,409)
  })

  await t.test('草稿按书库和作者隔离，重复写回、离线冲突、清空及偏好合并',async()=>{
    const path='sync/drafts/new'
    const body={base:null,token:id(),payload:{text:{title:'纸船',story:'PRIVATE-未提交',style:1}}}
    const first=await bob.put(path,body)
    assert.deepEqual(await bob.put(path,body),first)
    assert.deepEqual(await bob.get(path),first)
    assert.deepEqual(await admin.get(path),{})
    await bob.put(path,{...body,token:id()},409)
    await bob.put(path,{...body,payload:null},409)
    await bob.put(path,{base:first.token,token:id(),payload:null})
    await bob.put(path,body,409)
    const device=client()
    await device.post('login',adminData)
    await device.get('me')
    const race=await Promise.all([admin,device].map(tab=>fetch(server.origin+'/api/'+path,{
      method:'PUT',headers:{...tab.copy(),origin:server.origin,'x-book-request':'1','content-type':'application/json'},
      body:JSON.stringify({...body,token:id()})})))
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
    await Promise.all(race.map(r=>r.json()))
    const winner=await device.get(path)
    assert.deepEqual(await admin.get(path),winner)
    await device.post('logout')
    await bob.put('sync/defaults',{age:2})
    await bob.put('sync/defaults',{art:{style:1}})
    await bob.put('sync/defaults',{apiKey:'rejected'},400)
    assert.deepEqual((await bob.get('me')).preferences,{age:2,art:{style:1}})
    assert.deepEqual((await admin.get('me')).preferences,{})
    const book=await bob.post('works',{...single,options:{manuscript:true}},201)
    const edit='sync/drafts/'+book.id
    await bob.put(edit,{...body,revision:1})
    await admin.get(edit,404)
    await bob.put(edit,{...body,revision:2},409)
    await bob.post('works/'+book.id+'/publish',{operation:id(),revision:1,title:'旧页面',draw:false,adopted:[]},409)
    assert.deepEqual((await bob.get(edit)).payload,body.payload)
    await bob.remove('works/'+book.id,1)
    await bob.get(edit,404)
  })

  let retained
  await t.test('重画保留实际参数与旧图，逐页或整书回退校验版本，过期历史释放图片',async()=>{
    const {path,item}=await submit()
    await drain()
    await admin.post(path+'/draws',{...command(2),redraw:{page:1,previous:item.id}},202)
    await drain()
    const now=await admin.get(path)
    const {versions,drawings}=await admin.get(path+'/history')
    assert.equal(versions.length,1)
    assert.equal(versions[0].id[14],'7')
    assert.equal(drawings.length,2)
    assert.deepEqual(await get(`SELECT "总页数"::int AS total,"已配图页数"::int AS ready,"历史版本数"::int AS versions
      FROM book_overview WHERE "作品编号"=$1`,now.id),{total:1,ready:1,versions:1})
    await assert.rejects(exec(`INSERT INTO drawing_records(attempt_id,work_id,reading_id,num,params)
      VALUES ($1,$2,$3,1,'{}')`,id(),now.id,id()),{code:'23503'})
    await assert.rejects(exec(`UPDATE job_items SET num=0 WHERE id=$1`,item.id),{code:'23514'})
    assert.equal(drawings[0].params.model,'mock')
    assert.match(drawings[0].params.prompt,/PRIVATE-a/)
    assert.equal(drawings[0].params.size,'960x640')
    assert.deepEqual(await admin.get(path+'/history/'+item.id),await files.get(item.id))
    await bob.get(path+'/history',404)
    await bob.get(path+'/history/'+item.id,404)
    const back={revision:now.revision,version:versions[0].id,images:[now.pages[0].reading_id],page:1}
    await admin.post(path+'/restore',{...back,images:[null]},409)
    const {revision}=await admin.post(path+'/restore',back)
    await admin.post(path+'/restore',back,409)
    assert.equal((await admin.get(path)).pages[0].reading_id,item.id)
    for(let i=0;i<6;i++)await admin.put(path+'/page',{revision:revision+i,page:1,body:'新正文'+i,prompt:'水彩'})
    const history=await admin.get(path+'/history')
    assert.equal(history.versions.length,5)
    await admin.get(path+'/history/'+now.pages[0].reading_id,404)
    const reverted=await admin.post(path+'/restore',{revision:revision+6,version:history.versions[0].id,images:[item.id]})
    assert.equal((await admin.get(path)).pages[0].body,'新正文4')
    const positions={base:'auto',pages:{1:'bottom'}}
    await admin.put(path+'/formats',{...reverted,positions})
    await admin.put(path+'/formats',{...reverted,scheme:{layout:{format:{kind:'screen',width:1024,height:768},
      positions,cover:0,title:'封面',mode:'book',scale:1,fill:false},title:'标题',tags:'共读',intro:'介绍',duration:5,originals:false}})
    const {formats}=await admin.get(path)
    assert.deepEqual(formats.positions,positions)
    assert.equal(formats.scheme.layout.title,'封面')
    await admin.put(path+'/draft',{...single,revision:reverted.revision})
    retained={path,item,formats}
    await drain()
  })

  await t.test('作者的原图、参考图、字号与草稿设置不随管理员预览泄露',async()=>{
    const pref={face:'kai',scale:1.2}
    await bob.put('preferences/phone',pref)
    assert.deepEqual((await bob.get('preferences/phone')).value,pref)
    assert.equal((await admin.get('preferences/phone')).value,null)
    const book=await bob.post('works',{...single,options:{prefix:'PRIVATE-source',manuscript:true}},201)
    const path='works/'+book.id
    await admin.get(path+'/history',404)
    await admin.get(path+'/history/'+id(),404)
    await admin.put(path+'/formats',{revision:1,positions:{base:'top',pages:{}}},404)
    assert.equal((await admin.get(path)).formats,undefined)
    assert.equal((await admin.get(path)).options,undefined)
    assert.equal((await admin.get(path)).portrait,undefined)
    assert.equal((await admin.get('admin/works')).find(b=>b.id===book.id).design,null)
    await admin.get(path+'/originals/'+id(),404)
    await bob.remove(path,1)
  })

  await t.test('批量删除混入其他作者整批拒绝，校验文件、账本、审计及跨库外键',async()=>{
    const own=await bob.post('works',single,201)
    const other=await submit()
    await drain()
    const before=await files.get(other.item.id)
    await exec('UPDATE sessions SET library_id=$1 WHERE id=$2',foreign,buser.session)
    await bob.get(other.path,404)
    await bob.get(other.path+'/images/'+other.item.id,404)
    await exec('UPDATE sessions SET library_id=$1 WHERE id=$2',library,buser.session)
    const snapshot=()=>get(`SELECT (SELECT count(*) FROM usage_ledger) AS records,
      (SELECT count(*) FROM audit_events WHERE action IN ('work.delete','job.submit','export.request')) AS events,
      (SELECT count(*) FROM assets) AS objects`)
    const initial=await snapshot()
    await bob.post('works/remove',[own,{id:other.work,revision:2}],404)
    await bob.get(other.path+'/images/'+other.item.id,404)
    await bob.post(other.path+'/draws',command(2),404)
    await bob.post('exports',{work:other.work,revision:2},404)
    await bob.get('works/'+own.id)
    await assert.rejects(exec('UPDATE pages SET reading_id=$1 WHERE work_id=$2',other.item.id,own.id),{code:'23503'})
    await assert.rejects(exec('UPDATE jobs SET library_id=$1 WHERE id=$2',foreign,other.job),{code:'23503'})
    assert.deepEqual(await snapshot(),initial)
    assert.deepEqual(await files.get(other.item.id),before)
    const two=await bob.post('works',single,201)
    await bob.post('works/remove',[own,{...two,revision:2}],409)
    assert.equal((await bob.post('works/remove',[own,two],202)).length,2)
    await admin.remove(other.path,2)
    await drain()
  })
  await t.test('双库会话、单设备退出、停用和找回码消费互相隔离',async()=>{
    const one=client(),two=client(),third=client(),creds=user('multi-library')
    const blocked=await admin.post('invites',{},201)
    const ticket=await get('SELECT id FROM invitations WHERE digest=$1',hash(blocked.code))
    await admin.send('DELETE','invites/'+ticket.id,200,{})
    await one.post('activate',{...creds,code:blocked.code},400)
    const invite=await admin.post('invites',{dailyImages:2},201)
    await one.post('activate',{...creds,code:invite.code})
    const member=await one.get('me')
    await exec("UPDATE libraries SET daily_images=10 WHERE id=$1",foreign)
    await exec("INSERT INTO memberships(library_id,user_id,role,daily_images) VALUES ($1,$2,'creator',10)",foreign,member.id)
    await two.post('login',{...creds,library:foreign})
    const second=await two.get('me')
    await third.post('login',{...creds,library:foreign})
    const extra=await third.get('me')
    assert.equal((await one.get('sessions')).length,3)
    await two.post('logout',{session:manager.session},409)
    await two.post('logout',{session:extra.session})
    await third.get('me',401)
    const paths=await Promise.all([one,two].map(async c=>'works/'+(await c.post('works',single,201)).id))
    await one.get(paths[1],404)
    await two.get(paths[0],404)
    const jobs=await Promise.all([one,two].map((c,i)=>c.post(paths[i]+'/draws',command(),202)))
    await admin.post('members/'+member.id+'/disable')
    await one.get('me',401)
    assert.equal((await two.get('me')).session,second.session)
    await drain()
    assert.equal((await get('SELECT state FROM jobs WHERE id=$1',jobs[0].id)).state,'cancelled')
    assert.equal((await two.get('jobs/'+jobs[1].id)).state,'done')
    const first=await two.post('recovery-code')
    const fresh=await two.post('recovery-code')
    const reset={login:creds.login,password:id(),code:fresh.code}
    await third.post('recover',{...reset,code:first.code},400)
    await third.post('recover',reset)
    await third.post('recover',reset,400)
    await two.get('me',401)
    await third.post('login',creds,401)
    await third.post('login',{login:creds.login,password:reset.password})
    assert.equal((await third.get('me')).library,foreign)
    await third.get('admin/audit',403)
    assert(!JSON.stringify(await admin.get('admin/audit')).includes(fresh.code))
  })
  await t.test('两种交付规格分别复用、过期撤权，停用样品模型必须重选',async()=>{
    const {path,work,item}=await submit()
    await drain()
    await admin.post(path+'/confirm',{revision:2,assets:[item.id]})
    await admin.put(path+'/sample',{revision:2,sample:true})
    const requests=['book','images'].map(format=>({work,revision:2,format}))
    const packs=await Promise.all(requests.map(b=>admin.post('exports',b,202)))
    assert.notEqual(packs[0].id,packs[1].id)
    await drain()
    for(const [i,pack] of packs.entries()){
      assert.deepEqual(await admin.post('exports',requests[i],202),pack)
      const zipped=unzipSync(await admin.get('exports/'+pack.id+'/download'))
      assert.equal(!!zipped['index.html'],i===0)
      assert(zipped['pages/1.png'])
    }
    const stale=client()
    await stale.post('login',adminData)
    const {session}=await stale.get('me')
    await exec("UPDATE sessions SET issued_at=now()-interval '11 minutes' WHERE id=$1",session)
    await stale.put('models/mock',{enabled:false},403)
    await stale.put('admin/relays',{},403)
    await exec("UPDATE sessions SET active_at=now()-interval '31 minutes' WHERE id=$1",session)
    await stale.get('exports/'+packs[0].id+'/download',401)
    const input={revision:2,title:'套用',pages:single.pages}
    await admin.put('models/mock',{enabled:false})
    await admin.post(path+'/apply-settings',input,409)
    await admin.put('models/mock',{enabled:true})
    const applied=await admin.post(path+'/apply-settings',input,201)
    assert.equal((await admin.get('works/'+applied.id)).image_model,'mock')
    await admin.post('works/remove',[applied,{id:work,revision:2}],202)
    await drain()
  })
  await t.test('暂停新派发、只读核对和恢复，重复提交不会重画',async()=>{
    const {job,path}=await submit()
    const second=await admin.post('works',single,201)
    const url='works/'+second.id
    await db.tx(q=>setMode(q,'paused'))
    assert.equal(await db.tx(claim),undefined)
    await admin.post('invites',{},503)
    await admin.post(url+'/draws',command(),503)
    await admin.post('writing',{instruction:'测试',task:'story',story:'',count:1,model:'writer',confirmFen:0,operation:id()},503)
    assert.equal((await admin.get('jobs/'+job)).pages[0].state,'queued')
    await db.tx(q=>setMode(q,'readonly'))
    assert.equal((await admin.get('me')).mode,'readonly')
    await admin.put(url+'/draft',{...single,revision:1},503)
    await admin.remove(url,1,503)
    await admin.get(path)
    assert.equal(await tick(db,files),false)
    await db.tx(q=>setMode(q,'active'))
    await drain()
    assert.equal((await admin.get('jobs/'+job)).state,'done')
    await admin.remove(path,2)
    await admin.remove(url,1)
    await drain()
  })
  await t.test('加密备份与空库恢复演练',async drill=>{
    const recovery=new Database('drill'),targetFiles=new LocalFiles('drill')
    const password=id(),directory=backupDirectory(),path=directory+'/vault.sqlite'
    const mirror=replicaDirectory()+'/vault.sqlite'
    let recovered
    drill.after(async()=>{
      await recovered?.close()
      await recovery.close()
      await targetFiles.disposeTest()
      assert.equal(directory,'.runtime/backup-test-'+process.env.PB_TEST_RUN)
      await rm(directory,{recursive:true,force:true})
      assert.equal(replicaDirectory(),directory+'-copy')
      await rm(replicaDirectory(),{recursive:true,force:true})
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
    const ledger=`SELECT attempt_id,actor_id,library_id,usage_day::text,total_tokens,actual_fen,
      CASE WHEN state='reserved' THEN 'review' ELSE state END AS state FROM usage_ledger ORDER BY attempt_id`
    const expectedLedger=await db.tx(q=>q.rows(ledger))
    const readable=(await admin.get('works')).find(w=>w.page_count===24&&w.confirmed)
    await admin.put('works/'+readable.id+'/progress',{revision:readable.revision,page:8})
    const first=await backup(db,files,async()=>password)
    assert.equal((await admin.get('admin/backups')).last_copy,first.at)
    await creator.get('admin/backups',403)
    await drill.test('独立副本离线拒绝发布、停用和删除，恢复后保持上次成功时间',async()=>{
      await rename(mirror,mirror+'.offline')
      try{
        await assert.rejects(backup(db,files,password))
        const status=await admin.get('admin/backups')
        assert.equal(status.latest.result,'failed')
        assert.equal(status.last_success,first.at)
        await admin.post('members/'+member.id+'/disable',{},503)
        await creator.get('me')
        await admin.remove('works/'+other.id,1,503)
        await admin.get('works/'+other.id)
      }finally{await rename(mirror+'.offline',mirror)}
    })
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
    await drill.test('独立副本同步删除与停用，不能恢复过期找回码',async()=>{
      const copy=new DatabaseSync(mirror,{readOnly:true})
      try{
        assert(copy.prepare('SELECT 1 FROM disabled WHERE member=?').get(member.id))
        assert(copy.prepare('SELECT 1 FROM exclusions WHERE work=?').get(other.id))
        assert.equal(copy.prepare('SELECT 1 FROM records WHERE work=?').get(source.work),undefined)
        assert.equal(copy.prepare('SELECT count(*) AS n FROM records WHERE work=?').get(target.id).n,3)
      }finally{copy.close()}
    })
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
      const resetCode=await admin.post('recovery-code')
      const replacement=user(adminData.login)
      await admin.post('recover',{...replacement,code:resetCode.code})
      await admin.get('me',401)
      // 模拟主盘丢失，在隔离目标上只保留副本，使用它接续被中断的恢复。
      await rename(path,path+'.unavailable')
      await rename(mirror,path)
      await assert.rejects(restore(recovery,targetFiles,password),/本人终端/)
      await assert.rejects(restore(recovery,targetFiles,password,async()=>adminData.password),/已撤销/)
      assert.equal(await query('SELECT 1 FROM accounts'),undefined)
      const restored=user(adminData.login)
      const started=performance.now()
      const report=await restore(recovery,targetFiles,password,async()=>restored.password)
      drill.diagnostic('恢复点 '+report.at+'，恢复 '+report.works+' 件作品、'+report.images+' 张图片，排除 '+
        report.excluded+' 件，耗时 '+Math.round(performance.now()-started)+' ms')
      assert.equal(report.at,snapshot.at)
      assert.equal(report.excluded,2)
      assert.equal(report.works,snapshot.works-2)
      assert.equal(report.images,snapshot.images-2)
      assert.equal((await query('SELECT count(*)::int AS n FROM works')).n,report.works)
      assert.equal((await query('SELECT count(*)::int AS n FROM assets')).n,report.images)
      assert.equal(await query('SELECT 1 FROM sessions UNION ALL SELECT 1 FROM invitations UNION ALL SELECT 1 FROM account_recovery UNION ALL SELECT 1 FROM jobs UNION ALL SELECT 1 FROM exports'),undefined)
      assert.deepEqual(await recovery.tx(q=>q.rows(ledger)),expectedLedger)
      const members='SELECT * FROM memberships ORDER BY library_id,user_id'
      assert.deepEqual(await recovery.tx(q=>q.rows(members)),await db.tx(q=>q.rows(members)))
      recovered=await start(recovery,targetFiles)
      const reader=client(recovered)
      await reader.send('GET','me',401,undefined,admin.copy())
      await reader.post('activate',{...user('revoked'),code:invite.code},400)
      await reader.post('login',creatorData,401)
      await reader.post('recover',{...replacement,code:resetCode.code},400)
      await reader.post('login',adminData,401)
      await reader.post('login',replacement,401)
      await reader.post('login',restored)
      assert(await query("SELECT 1 FROM audit_events WHERE action='account.restore'"))
      assert.equal((await reader.get('me')).enabled,false)
      await reader.get(source.path,404)
      await reader.get('works/'+other.id,404)
      assert.deepEqual(await reader.get(dest),expected)
      assert.equal((await reader.get('sync/drafts/new')).payload.text.title,'纸船')
      assert.deepEqual((await reader.get(retained.path)).formats,retained.formats)
      assert.equal((await reader.get(retained.path+'/history')).drawings.length,2)
      assert.deepEqual(await reader.get(retained.path+'/history/'+retained.item.id),await files.get(retained.item.id))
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

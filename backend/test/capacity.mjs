// 独立临时库的容量演练，时间包含两种阅读图规格。始终使用合成 PNG 和模拟绘制。
import {randomUUID as id} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {monitorEventLoopDelay} from 'node:perf_hooks'
import {crc32} from 'node:zlib'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {Database,migrate,environment,hash} from '../dist/adapters/db.js'
import {LocalFiles} from '../dist/adapters/storage.js'
import {Identity} from '../dist/modules/identity.js'
import {start} from '../dist/api/app.js'
import {tick,mockImage} from '../dist/worker/runner.js'
import {decode,readingImage} from '../dist/worker/images.js'

assert.equal(environment().stage,'test')
const seconds=Number(process.env.PB_LOAD_SECONDS??1800)
assert(Number.isInteger(seconds)&&seconds>=20&&seconds<=7200)
const db=new Database(),files=new LocalFiles(),staging=new LocalFiles('stage')
const MiB=1024*1024,metrics=[],queue=[],times=[],bytes=[0,0],attempts=new Set()
const latency=monitorEventLoopDelay({resolution:20})
let app,running=true,worker,workerFailure,rss=0,peakQueue=0,minDisk=Infinity,duplicates=0,packs=0
const p95=a=>Math.round(a.sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1]*100)/100
const measure=()=>{rss=Math.max(rss,process.memoryUsage().rss)}
const dbName=process.env.PB_CAPACITY_DB
async function sample(){
  measure()
  minDisk=Math.min(minDisk,await files.availableBytes())
  if(!/^picture-book-test-[a-f0-9-]{36}$/.test(dbName))return
  const stats=await promisify(execFile)('docker',['stats','--no-stream','--format','{{.CPUPerc}} {{.MemUsage}}',dbName],{timeout:12000})
  queue.push(stats.stdout.trim())
}
function pad(png,length){
  const block=Buffer.alloc(length-png.length)
  block.writeUInt32BE(block.length-12)
  block.write('pbQa',4)
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4)
  return Buffer.concat([png.subarray(0,-12),block,png.subarray(-12)])
}
try{
  await migrate(db)
  const login='loadtest',password=id()
  await db.tx(q=>new Identity().bootstrap(q,login,password))
  app=await start(db,files,0,ms=>metrics.push(ms))
  const headers={origin:app.origin,'x-book-request':'1'}
  async function call(path,data,raw=false){
    const res=await fetch(app.origin+'/api/'+path,{headers:{...headers,...data?{'content-type':'application/json'}:{}},
      method:data?path==='models/mock'?'PUT':'POST':'GET',body:JSON.stringify(data)})
    if(!res.ok){
      if(/^picture-book-test-[a-f0-9-]{36}$/.test(dbName)){
        const usage=await promisify(execFile)('docker',['exec',dbName,'df','-h','/var/lib/postgresql'])
        console.error(usage.stdout)
      }
      throw Error('容量测试请求失败 HTTP '+res.status)
    }
    if(res.headers.get('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0]
    if(raw){
      let size=0
      for await(const chunk of res.body)size+=chunk.byteLength
      assert.equal(size,Number(res.headers.get('content-length')))
      return size
    }
    return res.json()
  }
  await call('login',{login,password})
  headers['x-book-csrf']=(await call('me')).csrf
  await call('models/mock',{enabled:true})
  await db.tx(async q=>{
    await q.exec('UPDATE memberships SET daily_images=10000')
    await q.exec('UPDATE libraries SET daily_images=10000')
  })
  const original=mockImage({id:id(),model:'mock',frame:'landscape',num:1,prompt:'合成演练'})
  const preview=readingImage(decode(original,true))
  const pages=Array.from({length:24},(_,i)=>({body:'合成页'+i,prompt:'云朵'}))
  const create=pages=>call('works',{title:'测试图册',style:'水彩',pages})
  const drawing=await create(pages)
  const books=[]
  for(const size of [MiB/2,3*MiB]){
    const {id:work}=await create(pages),assets=[]
    const full=pad(original,3*MiB),view=pad(preview,size)
    assert(decode(full,true)&&decode(view,false))
    for(let i=0;i<24;i++){
      const asset=id(),source=id()
      await files.put(source,full)
      await files.put(asset,view)
      await db.tx(async q=>{
        await q.exec("INSERT INTO assets(id,work_id,purpose,checksum,bytes) VALUES ($1,$2,'original',$3,$4)",source,work,hash(full),full.length)
        await q.exec("INSERT INTO assets(id,work_id,purpose,checksum,bytes,original_id) VALUES ($1,$2,'reading',$3,$4,$5)",asset,work,hash(view),view.length,source)
        await q.exec('UPDATE pages SET reading_id=$1 WHERE work_id=$2 AND num=$3',asset,work,i+1)
      })
      assets.push(asset)
    }
    await call('works/'+work+'/confirm',{revision:1,assets})
    books.push({work,assets,size})
  }
  const started=performance.now(),cpu=process.cpuUsage(),end=started+seconds*1000
  const phase=()=>Number(performance.now()>=started+seconds*500)
  const meter=setInterval(measure,200)
  meter.unref()
  latency.enable()
  worker=(async()=>{
    while(running){
      if(!await tick(db,files,t=>{
        if(attempts.has(t.attempt))duplicates++
        attempts.add(t.attempt)
        return mockImage(t)
      },staging))await sleep(120)
    }
  })().catch(e=>{workerFailure=e;running=false})
  const active=()=>running&&performance.now()<end
  const wait=ms=>sleep(Math.max(0,Math.min(ms,end-performance.now())))
  console.log('容量演练开始，共',seconds,'秒，前后半程分别使用 0.5 和 3 MiB 阅读图')
  await Promise.all([
    (async()=>{
      for(let i=0;active();i++){
        const index=phase(),{work,assets,size}=books[index]
        const url='works/'+work
        await call(url)
        const then=performance.now()
        const received=await call(url+'/images/'+assets[i%24],undefined,true)
        assert.equal(received,size)
        times.push([index,performance.now()-then])
        bytes[0]+=received
        await wait(1000)
      }
    })(),
    (async()=>{
      const url='works/'+drawing.id
      let page=0
      while(active()){
        const book=await call(url)
        if(!book.job){
          const chosen=book.pages[page++%24]
          const redraw=chosen.reading_id?{page:chosen.num,previous:chosen.reading_id}:undefined
          const job={revision:book.revision,operation:id(),model:'mock',redraw}
          const first=await call(url+'/draws',job)
          assert.deepEqual(await call(url+'/draws',job),first)
        }
        await wait(15000)
      }
    })(),
    (async()=>{
      while(active()){
        const {work}=books[phase()]
        const pack=await call('exports',{work,revision:1})
        const url='exports/'+pack.id
        while(running&&(await call(url)).state!=='done'){
          if(performance.now()>end+30000)throw Error('导出超时')
          await sleep(250)
        }
        bytes[1]+=await call(url+'/download',undefined,true)
        packs++
        await db.tx(q=>q.exec('UPDATE exports SET expires_at=now() WHERE id=$1',pack.id))
        await wait(Math.min(45000,seconds*250))
      }
    })(),
    (async()=>{
      while(active()){
        const state=await call('admin/queue')
        peakQueue=Math.max(peakQueue,state.queued+state.sending+state.exports)
        await sample()
        console.log('已运行秒数',Math.floor((performance.now()-started)/1000),'峰值 MiB',Math.round(rss/MiB),'绘制',attempts.size,'导出',packs)
        await wait(60000)
      }
    })()
  ])
  if(workerFailure)throw workerFailure
  running=false
  await worker
  clearInterval(meter)
  latency.disable()
  const elapsed=performance.now()-started,cost=process.cpuUsage(cpu)
  const ledger=await db.tx(q=>q.one(`SELECT count(*) FILTER(WHERE sent_at IS NOT NULL)::int AS sent,
    count(*) FILTER(WHERE state='review')::int AS reviews FROM usage_ledger`))
  const jobs=await db.tx(q=>q.one(`SELECT count(*)::int AS expired FROM job_items WHERE state='sending' AND lease_until<=now()`))
  console.log(JSON.stringify({seconds:Math.round(elapsed/1000),nodeCpuPercent:Math.round((cost.user+cost.system)/elapsed/10),
    peakRssMiB:Math.ceil(rss/MiB),minFreeMiB:Math.floor(minDisk/MiB),metadataSamples:metrics.length,
    metadataP95ms:p95(metrics),loopP95ms:Math.round(latency.percentile(95)/1e6),peakQueue,
    pageP95ms:books.map((_,i)=>p95(times.filter(t=>t[0]===i).map(t=>t[1]))),pageReads:times.length,
    egressMiB:bytes.map(n=>Math.round(n/MiB)),packs,duplicates,...ledger,...jobs,postgresSamples:queue}))
  assert.equal(ledger.sent,attempts.size)
  assert.equal(duplicates+ledger.reviews+jobs.expired,0)
  assert(metrics.length>0&&p95(metrics)<=500)
  assert(books.every((_,i)=>times.some(t=>t[0]===i)))
  assert(packs>0)
}finally{
  running=false
  await worker
  await app?.close()
  await db.close()
  await files.disposeTest()
  await staging.disposeTest()
}

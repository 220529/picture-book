import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { request as send } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { Pool } from 'pg'
import { Studio } from './build/service.js'

const [, , kind, socket, round] = process.argv
assert.match(socket,/^\/tmp\/book-pg-[a-zA-Z0-9]{6}$/)
assert.match(round,/^[0-5]$/)
assert(['direct','nest'].includes(kind))
const schema = 'trial_'+round
const pool = new Pool({host:socket,port:5432,database:'postgres',user:'postgres',max:4,
  ssl:false,connectionTimeoutMillis:5000,statement_timeout:5000,options:'-c search_path='+schema})
const sql = (s,...values) => pool.query(s,values)
const first = async (s,...values) => (await sql(s,...values)).rows[0]
const library=id(), owner=id(), admin=id(), other=id(), authorKey=id(), adminKey=id(), otherKey=id()
const sessions = new Map([[authorKey,{library,user:owner}],[adminKey,{library,user:admin}],
  [otherKey,{library,user:other}]])
const studio = new Studio(pool,sessions)
const [a,b,c] = [id(),id(),id()]
const op = () => ({operation:id(),revision:1,page:1,model:'simulated'})
const rejected = code => err => err.code===code
async function seed() {
  await pool.query('CREATE SCHEMA '+schema)
  await pool.query(await readFile('schema.sql','utf8'))
  await sql('INSERT INTO libraries VALUES ($1,1)',library)
  for (const user of [owner,other,admin]) {
    await sql('INSERT INTO accounts (id) VALUES ($1)',user)
    await sql('INSERT INTO memberships(library_id,user_id,role,daily_images) VALUES ($1,$2,$3,3)',
      library,user,user===admin?'admin':'creator')
  }
  for (const work of [a,b,c]) {
    await sql("INSERT INTO works(id,library_id,owner_id,kind,title) VALUES ($1,$2,$3,'book','sample')",
      work,library,owner)
    await sql("INSERT INTO picture_books(work_id,settings) VALUES ($1,'{}')",work)
    await sql("INSERT INTO pages(work_id,num,body) VALUES ($1,1,'first'),($1,2,'second')",work)
  }
}
let app
async function request(key,work,body) {
  const headers = key ? {authorization:key} : {}
  const path = app.url+'/works/'+work+(body?'/draws':'')
  const response = await fetch(path,body ? { method:'POST',headers:{...headers,'content-type':'application/json'},
    body:JSON.stringify(body) } : {headers})
  return {status:response.status, value:await response.json()}
}

async function exercise() {
  assert.equal((await request(null,a)).status,401)
  assert.equal((await request(otherKey,a)).status,404)
  const preview = await request(adminKey,a)
  assert.equal(preview.status,200)
  assert.equal(preview.value.editable,false)
  assert.equal((await request(adminKey,a,op())).status,404)
  assert.equal((await request(authorKey,a,{...op(),role:'admin'})).status,400)
  assert.equal((await request(authorKey,a,{...op(),revision:2})).status,409)
  assert.equal((await request(authorKey,a,{...op(),page:3})).status,400)
  await assert.rejects(sql("INSERT INTO jobs VALUES ($1,$2,$3,$4,$5,1,1,'simulated','queued')",
    id(),library,admin,a,id()),rejected('23503'))

  const payload = op()
  const duplicates = await Promise.all(Array.from({length:8},()=>request(authorKey,a,payload)))
  assert(duplicates.every(r=>r.status===202 && r.value.id===duplicates[0].value.id))
  assert.equal((await request(authorKey,a,{...payload,model:'changed'})).status,409)
  assert.equal((await request(authorKey,a,op())).status,409)
  assert.equal((await first('SELECT count(*)::int AS n FROM jobs')).n,1)
  assert.equal((await first('SELECT count(*)::int AS n FROM usage_ledger')).n,1)

  await sql('UPDATE memberships SET disabled=true WHERE user_id=$1',owner)
  assert.equal(await studio.claim(duplicates[0].value.id),false)
  assert.equal((await first('SELECT state FROM usage_ledger')).state,'released')
  assert.equal((await request(authorKey,a)).status,404)
  await sql('UPDATE memberships SET disabled=false, daily_images=0 WHERE user_id=$1',owner)
  assert.equal((await request(authorKey,b,op())).status,429)
  await sql('UPDATE memberships SET daily_images=3 WHERE user_id=$1',owner)

  const race = await Promise.all([b,c].map(work=>request(authorKey,work,op())))
  assert.deepEqual(race.map(r=>r.status).sort(),[202,429])
  const winner = race.find(r=>r.status===202).value.id
  const target = race[0].status===202 ? b : c
  assert.equal((await first("SELECT count(*)::int AS n FROM usage_ledger WHERE state='reserved'")).n,1)
  const claims = await Promise.all([studio.claim(winner),studio.claim(winner)])
  assert.equal(claims.filter(Boolean).length,1)
  const original=id(), copy=id(), source=id()
  await sql("INSERT INTO assets VALUES ($1,$4,'reading'),($2,$5,'reading'),($3,$4,'original')",
    original,copy,source,target,a)
  await sql('UPDATE pages SET reading_id=$1 WHERE work_id=$2 AND num=1',original,target)
  await sql('UPDATE pages SET reading_id=$1 WHERE work_id=$2 AND num=1',copy,a)
  for (const [work,file] of [[a,original],[target,source]]) {
    await assert.rejects(sql('UPDATE pages SET reading_id=$1 WHERE work_id=$2 AND num=1',file,work),
      rejected('23503'))
  }
  await assert.rejects(studio.remove(adminKey,target,1),{status:404})
  await assert.rejects(studio.remove(authorKey,target,2),{status:409})
  const cleanup = await studio.remove(authorKey,target,1)
  assert.equal((await request(authorKey,target)).status,404)
  assert.equal((await first('SELECT count(*)::int AS n FROM pending_cleanup WHERE cleanup_id=$1',cleanup)).n,2)
  assert.equal((await first('SELECT id FROM assets WHERE work_id=$1',a)).id,copy)
  assert.deepEqual(await first("SELECT state,job_id FROM usage_ledger WHERE state<>'released'"),
    {state:'review',job_id:null})
  assert.equal((await request(authorKey,a,op())).status,429)
  // 未发送的另一笔在删除时必须释放，且不能让已发待核的费用消失。
  const remaining = target===b ? c : b
  await sql('UPDATE libraries SET daily_images=2 WHERE id=$1',library)
  const pending = await request(authorKey,remaining,op())
  assert.equal(pending.status,202)
  await studio.remove(authorKey,remaining,1)
  assert.equal(await studio.claim(pending.value.id),false)
  assert.deepEqual((await sql('SELECT state FROM usage_ledger ORDER BY state')).rows.map(x=>x.state),
    ['released','released','review'])
  assert.equal((await first('SELECT reading_id FROM pages WHERE work_id=$1 AND num=1',a)).reading_id,copy)
}
async function streaming() {
  const url = app.url+'/works/'+a+'/reference-check'
  const headers = {authorization:authorKey,'content-type':'application/octet-stream'}
  const size = 3*1024*1024
  const response = await fetch(url,{method:'POST',headers,body:Buffer.alloc(size)})
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{size})
  const partial = send(url,{method:'POST',headers})
  partial.on('error',()=>{})
  const until = async expected => {
    for(let i=0;i<200 && studio.openUploads!==expected;i++) await wait(10)
    assert.equal(studio.openUploads,expected)
  }
  try {
    partial.write(Buffer.alloc(16384))
    await until(1)
  } finally { partial.destroy() }
  await until(0)
  assert.equal(studio.completedUploads,1)
  assert.equal((await request(authorKey,a)).status,200)
}
async function readTiming() {
  const durations=[]
  async function reader(count,measure) {
    for (let i=0;i<count;i++) {
      const start=performance.now()
      const r=await request(authorKey,a)
      assert.equal(r.status,200)
      assert.equal(r.value.editable,true)
      if (measure) durations.push(performance.now()-start)
    }
  }
  await Promise.all(Array.from({length:4},()=>reader(20,false)))
  await Promise.all(Array.from({length:4},()=>reader(150,true)))
  durations.sort((x,y)=>x-y)
  return {n:durations.length,p50ms:+durations[299].toFixed(2),p95ms:+durations[569].toFixed(2)}
}
try {
  await seed()
  const start=performance.now()
  const adapter=await import('./build/'+kind+'.js')
  app=await adapter.start(studio)
  const bootMs=Math.round(performance.now()-start)
  await exercise()
  const metrics=await readTiming()
  const peakMiB=Math.round(process.resourceUsage().maxRSS/1024)
  await streaming()
  console.log(JSON.stringify({kind,round,bootMs,...metrics,
    peakMiB,stream:'ok'}))
} finally {
  await app?.close()
  await pool.end()
}

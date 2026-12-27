import {draft} from './books.ts'
import {admin,audit,conflict,creator,ensure,found,id,number,type Actor,type Query,type Input} from './domain.ts'
import {digest,uuid} from './security.mjs'

type Job={id:string,actor_id:string,library_id:string,edition_id:string,revision:number,state:string,model:string}
type Item={id:string,job_id:string,library_id:string,num:number,state:string,attempt_id:string,lease_id:string}
export type Task=Item & {prompt:string,model:string}
export function day(now=Date.now()) {return new Date(now+8*3600000).toISOString().slice(0,10)}

export async function enqueue(q:Query,a:Actor,edition:string,b:Input,model:string) {
  creator(a)
  const op=id(b.operation), rev=number(b.revision), after=b.after===null?null:id(b.after)
  const num=b.num===undefined?null:number(b.num,48)
  const seen=num && b.previous!==null?id(b.previous):null
  const fingerprint=digest(JSON.stringify([id(edition),rev,after,num,seen,model]))
  // 书库行串行化额度预留和回执写入，重放先检查回执，再判断当前版本。
  const limits=found(await q.get<{global_limit:number,member_limit:number}>(`SELECT l.daily_limit AS global_limit,m.daily_limit AS member_limit
    FROM libraries l JOIN memberships m ON l.id=m.library_id WHERE l.id=$1 AND m.user_id=$2 FOR UPDATE OF l`,a.library,a.user))
  const d=await draft(q,a,edition,true)
  const receipt=await q.get<{job_id:string,fingerprint:string}>('SELECT job_id,fingerprint FROM operations WHERE library_id=$1 AND actor_id=$2 AND id=$3',a.library,a.user,op)
  if(receipt) {
    conflict(receipt.fingerprint===fingerprint)
    return {id:receipt.job_id}
  }
  conflict(d.revision===rev && b.model===model)
  const latest=found(await q.get<{last_job:string|null}>('SELECT last_job FROM editions WHERE id=$1',edition))
  conflict(latest.last_job===after)
  conflict(!await q.get("SELECT id FROM jobs WHERE edition_id=$1 AND state IN ('active','review')",edition))
  const pages=await q.rows<{num:number,asset_id:string}>('SELECT num,asset_id FROM pages WHERE edition_id=$1',edition)
  const ready=new Map(pages.map(p=>[p.num,p.asset_id]))
  if(num) conflict(num<=d.scenes.length && (ready.get(num)??null)===seen)
  const todo=num?[num]:d.scenes.map((_,i)=>i+1).filter(n=>!ready.has(n))
  ensure(todo.length,409,'已配齐插画。重画需要逐页确认。')
  const date=day()
  const totals=found(await q.get<{used:number,personal:number}>(`SELECT count(*) AS used,
    count(CASE WHEN actor_id=$2 THEN 1 END) AS personal FROM usage_ledger
    WHERE library_id=$1 AND usage_day=$3 AND state<>'released'`,a.library,a.user,date))
  ensure(totals.used+todo.length<=limits.global_limit && totals.personal+todo.length<=limits.member_limit,429,'今日绘制额度不足。')
  const job=uuid()
  await q.exec("INSERT INTO jobs VALUES ($1,$2,$3,$4,$5,$6,$7,'active')",job,a.library,a.user,edition,rev,model,Date.now())
  await q.exec('UPDATE editions SET last_job=$1 WHERE id=$2',job,edition)
  await q.exec('INSERT INTO operations VALUES ($1,$2,$3,$4,$5)',a.library,a.user,op,fingerprint,job)
  for(const n of todo) {
    const item=uuid()
    await q.exec("INSERT INTO job_items(id,library_id,job_id,num,state) VALUES ($1,$2,$3,$4,'queued')",item,a.library,job,n)
    await q.exec("INSERT INTO usage_ledger VALUES ($1,$2,$3,$4,'reserved')",a.library,a.user,item,date)
  }
  await audit(q,a,'draw.submit',job)
  return {id:job}
}

async function access(q:Query,a:Actor,key:string) {
  creator(a)
  const job=found(await q.get<Job>('SELECT * FROM jobs WHERE library_id=$1 AND id=$2',a.library,id(key)))
  await draft(q,a,job.edition_id)
  return job
}
export async function status(q:Query,a:Actor,key:string) {
  const job=await access(q,a,key)
  const pages=await q.rows('SELECT num,state FROM job_items WHERE library_id=$1 AND job_id=$2 ORDER BY num',a.library,key)
  return {id:key,state:job.state,pages}
}
async function conclude(q:Query,job:string) {
  const rows=await q.rows<{state:string}>('SELECT state FROM job_items WHERE job_id=$1',job)
  const has=(s:string)=>rows.some(r=>r.state===s)
  const state=has('review')?'review':has('sending')||has('uploading')||has('queued')?'active':has('cancelled')?'cancelled':'done'
  await q.exec('UPDATE jobs SET state=$1 WHERE id=$2',state,job)
}
async function stopQueued(q:Query,job:string) {
  await q.exec(`UPDATE usage_ledger SET state='released' WHERE item_id IN
    (SELECT id FROM job_items WHERE job_id=$1 AND state='queued')`,job)
  await q.exec("UPDATE job_items SET state='cancelled' WHERE job_id=$1 AND state='queued'",job)
  await conclude(q,job)
}
async function slot(q:Query) {
  await q.get('SELECT id FROM dispatch_slot WHERE id=1 FOR UPDATE')
}
export async function cancel(q:Query,a:Actor,key:string) {
  await slot(q)
  await access(q,a,key)
  await stopQueued(q,key)
  await audit(q,a,'job.cancel',key)
  return status(q,a,key)
}
export async function resolveReview(q:Query,a:Actor,key:string,b:Input) {
  admin(a,true)
  await slot(q)
  const job=await access(q,a,key)
  conflict(job.state==='review')
  ensure(typeof b.charged==='boolean')
  const row=found(await q.get<{id:string}>(`UPDATE job_items SET state='cancelled' WHERE job_id=$1 AND state='review' RETURNING id`,key))
  await q.exec('UPDATE usage_ledger SET state=$1 WHERE item_id=$2',b.charged?'settled':'released',row.id)
  await conclude(q,key)
  await audit(q,a,b.charged?'review.charged':'review.free',key)
  return status(q,a,key)
}
export async function disable(q:Query,a:Actor,key:string) {
  admin(a,true)
  await slot(q)
  found(await q.get(`SELECT user_id FROM memberships WHERE library_id=$1 AND user_id=$2 AND role<>'admin'`,a.library,id(key)))
  await q.exec('UPDATE accounts SET disabled_at=$1 WHERE id=$2',Date.now(),key)
  await q.exec('DELETE FROM sessions WHERE user_id=$1',key)
  await q.exec('DELETE FROM invitations WHERE user_id=$1',key)
  for(const job of await q.rows<{id:string}>("SELECT id FROM jobs WHERE actor_id=$1 AND state='active'",key)) await stopQueued(q,job.id)
  await audit(q,a,'account.disable',key)
  return {ok:true}
}

export const leaseMs=120000
// 短事务内写入发送意图。只要结果不明，就只允许查本地文件，绝不重新调用模型。
export async function claim(q:Query,model:string,now=Date.now()):Promise<Task|undefined> {
  await slot(q)
  if(await q.get("SELECT id FROM exports WHERE state='packing' AND lease_until>$1",now)) return
  let item=await q.get<Item & {lease_until:number}>(`SELECT * FROM job_items WHERE state IN ('sending','uploading') LIMIT 1 FOR UPDATE`)
  if(item && item.lease_until>now) return
  if(!item) item=await q.get<Item & {lease_until:number}>(`SELECT i.* FROM job_items i JOIN jobs j ON j.id=i.job_id
    WHERE i.state='queued' AND j.state='active' ORDER BY j.created_at,i.num LIMIT 1 FOR UPDATE OF i SKIP LOCKED`)
  if(!item) return
  const job=found(await q.get<Job>('SELECT * FROM jobs WHERE id=$1',item.job_id))
  const permission=await q.get<{style:string,scenes:{prompt:string}[]}>(`SELECT d.style,d.scenes FROM drafts d
    JOIN editions e ON e.id=d.edition_id AND e.revision=d.revision AND e.library_id=d.library_id
    JOIN works w ON w.id=e.work_id JOIN memberships m ON m.library_id=w.library_id
    JOIN accounts a ON a.id=m.user_id WHERE e.id=$1 AND w.library_id=$2 AND m.user_id=$3 AND e.revision=$4
    AND w.deleted_at IS NULL AND a.disabled_at IS NULL AND (m.role='admin' OR (m.role='creator' AND w.owner_id=a.id))`,
    job.edition_id,job.library_id,job.actor_id,job.revision)
  const scene=permission?.scenes[item.num-1]
  if(item.state==='queued' && (!scene || job.model!==model || !model)) {
    await stopQueued(q,job.id)
    return
  }
  const lease_id=uuid(),attempt_id=item.attempt_id??uuid()
  await q.exec(`UPDATE job_items SET state='sending',attempt_id=$1,lease_id=$2,lease_until=$3 WHERE id=$4`,
    attempt_id,lease_id,now+leaseMs,item.id)
  return {...item,model:job.model,lease_id,attempt_id,prompt:permission&&scene?permission.style+'\n'+scene.prompt:''}
}
export async function renew(q:Query,t:Task) {
  return q.exec("UPDATE job_items SET lease_until=$1 WHERE id=$2 AND lease_id=$3 AND state IN ('sending','uploading')",Date.now()+leaseMs,t.id,t.lease_id)
}
export async function staged(q:Query,t:Task) {
  return q.exec("UPDATE job_items SET state='uploading' WHERE id=$1 AND lease_id=$2 AND state='sending'",t.id,t.lease_id)
}
export async function finish(q:Query,t:Task,result?:{original:string,reading:string}) {
  await slot(q)
  const item=await q.get<Item>(`SELECT * FROM job_items WHERE id=$1 AND attempt_id=$2 AND lease_id=$3
    AND state IN ('sending','uploading') FOR UPDATE`,t.id,t.attempt_id,t.lease_id)
  if(!item) return false
  if(!result) {
    await q.exec("UPDATE job_items SET state='review' WHERE id=$1",item.id)
    await q.exec("UPDATE usage_ledger SET state='review' WHERE item_id=$1",item.id)
    await stopQueued(q,item.job_id)
    return true
  }
  const job=found(await q.get<Job>('SELECT * FROM jobs WHERE id=$1',item.job_id))
  const current=await q.get(`SELECT e.id FROM editions e JOIN works w ON w.id=e.work_id
    WHERE e.id=$1 AND e.revision=$2 AND w.deleted_at IS NULL FOR UPDATE OF e`,job.edition_id,job.revision)
  await q.exec('INSERT INTO assets VALUES($1,$2,$3,$4,$5)',item.attempt_id,item.library_id,job.edition_id,result.original,result.reading)
  if(current) await q.exec(`INSERT INTO pages VALUES($1,$2,$3,$4)
    ON CONFLICT(library_id,edition_id,num) DO UPDATE SET asset_id=excluded.asset_id`,item.library_id,job.edition_id,item.num,item.attempt_id)
  await q.exec("UPDATE job_items SET state='done' WHERE id=$1",item.id)
  await q.exec("UPDATE usage_ledger SET state='settled' WHERE item_id=$1",item.id)
  await conclude(q,item.job_id)
  return true
}

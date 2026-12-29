import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hash,type Query } from '../adapters/db.js'
import { excludeMember } from '../adapters/backup.js'
import { audit,current,found,id,manage,requireThat,revision,type Actor } from './common.js'
import { idle,own } from './works.js'
import { choose,modelCode } from './models.js'
import { checkBudget } from './meter.js'
import { checkQueue } from './queue.js'

const draw=z.strictObject({
  operation:id,revision,model:modelCode.optional(),confirmFen:z.number().int().nonnegative().optional(),character:id.optional(),
  portrait:z.boolean().optional(),scenes:z.boolean().optional(),redrawAll:z.literal(true).optional(),single:z.number().int().min(1).max(48).optional(),
  trial:z.number().int().min(1).max(48).optional(),
  redraw:z.strictObject({page:z.number().int().min(1).max(48),previous:id}).optional()
}).refine(b=>[b.redrawAll,b.single,b.trial,b.redraw].filter(Boolean).length<=1)
export async function enqueue(q:Query,a:Actor,key:string,input:unknown) {
  const b=draw.parse(input)
  found(await q.one('SELECT daily_images FROM libraries WHERE id=$1 FOR UPDATE',a.library))
  const row=await own(q,a,key)
  const identity=[row.id,b.revision,b.model,b.trial?{trial:b.trial}:b.redraw??null]
  if(b.redrawAll||b.single)identity.push(b.redrawAll?'all':'single'+b.single)
  if(b.character||b.confirmFen!==undefined)identity.push(b.character??null,String(b.confirmFen??''))
  if(b.portrait||b.scenes===false)identity.push(JSON.stringify([!!b.portrait,b.scenes!==false]))
  const fingerprint=hash(JSON.stringify(identity))
  const seen=await q.one('SELECT id,fingerprint FROM jobs WHERE library_id=$1 AND actor_id=$2 AND operation_id=$3',
    a.library,a.user,b.operation)
  if(seen) {
    current(seen.fingerprint===fingerprint)
    return {id:seen.id}
  }
  current(row.revision===b.revision)
  await idle(q,row.id)
  const profile=await choose(q,a,'image',b.model,b.confirmFen)
  if(b.character)found(await q.one('SELECT 1 FROM pages WHERE work_id=$1 AND reading_id=$2',row.id,b.character))
  const pages=await q.rows('SELECT num,reading_id FROM pages WHERE work_id=$1 ORDER BY num',row.id)
  const todo=pages.filter(p=>{
    if(b.redrawAll)return true
    if(b.single)return p.num===b.single&&!p.reading_id
    if(b.trial)return p.num===b.trial
    if(b.redraw)return p.num===b.redraw.page&&p.reading_id===b.redraw.previous
    return !p.reading_id
  })
  current(todo.length)
  await checkQueue(q,a.library,todo.length)
  await checkBudget(q,a,'image',todo.length,profile.fen)
  const job=randomUUID()
  await q.exec(`INSERT INTO jobs(id,library_id,actor_id,work_id,operation_id,fingerprint,revision,model,state,trial,model_version,character_id,complete_redraw,use_portrait,use_scenes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10,$11,$12,$13,$14)`,job,a.library,a.user,row.id,b.operation,fingerprint,
    b.revision,profile.code,!!b.trial,profile.version,b.character,!!b.redrawAll,!!b.portrait,b.scenes!==false)
  for(const page of todo) {
    const item=randomUUID()
    await q.exec(`INSERT INTO job_items(id,library_id,actor_id,job_id,num,state) VALUES ($1,$2,$3,$4,$5,'queued')`,
      item,a.library,a.user,job,page.num)
    await q.exec(`INSERT INTO usage_ledger(attempt_id,library_id,actor_id,item_id,state,model,model_version,estimate_fen)
      VALUES ($1,$2,$3,$4,'reserved',$5,$6,$7)`,randomUUID(),a.library,a.user,item,profile.code,profile.version,profile.fen)
  }
  await audit(q,a,'job.submit',job)
  return {id:job}
}
export async function status(q:Query,a:Actor,key:string) {
  const job=found(await q.one('SELECT id,state,trial,model FROM jobs WHERE library_id=$1 AND actor_id=$2 AND id=$3',
    a.library,a.user,id.parse(key)))
  const pages=await q.rows(`SELECT i.num,i.state,CASE WHEN i.state='sending' AND upload_checksum IS NOT NULL
    THEN CASE WHEN original_ready THEN 'processing' ELSE 'uploading' END END AS progress,
    CASE WHEN i.state='sending' AND d.pause='worker' THEN 'worker'
      WHEN i.state='sending' THEN coalesce(d.disk_issue,i.failure_kind)
      WHEN i.state='queued' AND (i.copy_from IS NULL OR d.pause IS DISTINCT FROM 'throttled') THEN d.pause
    END AS waiting,
    CASE WHEN i.state='sending' AND i.failure_kind IS NOT NULL THEN i.lease_until
      WHEN i.state='queued' AND i.copy_from IS NULL AND d.pause='throttled' THEN d.model_retry_at
    END AS retry_at
    FROM job_items i CROSS JOIN dispatch_status d WHERE job_id=$1 ORDER BY num`,job.id)
  return {...job,pages}
}
export async function unfinished(q:Query,a:Actor,work:string) {
  const job=await q.one(`SELECT id FROM jobs WHERE work_id=$1 AND library_id=$2 AND actor_id=$3
    AND state IN ('active','review')`,work,a.library,a.user)
  if(job)return status(q,a,job.id)
}
export async function conclude(q:Query,job:string) {
  const previous=await q.one('SELECT state,work_id,trial FROM jobs WHERE id=$1 FOR UPDATE',job)
  const result=await q.one(`UPDATE jobs SET state=(SELECT CASE
    WHEN bool_or(state='review') THEN 'review'
    WHEN bool_or(state IN ('queued','sending')) THEN 'active'
    WHEN bool_or(state='cancelled') THEN 'cancelled'
    ELSE 'done' END FROM job_items WHERE job_id=$1) WHERE id=$1 RETURNING state`,job)
  if(result?.state!=='active')await q.exec('UPDATE jobs SET finished_at=coalesce(finished_at,clock_timestamp()) WHERE id=$1',job)
  if(previous?.state==='active' && !previous.trial && result?.state!=='active' &&
     await q.one("SELECT 1 FROM job_items WHERE job_id=$1 AND state='done'",job)) {
    await q.exec('UPDATE works SET revision=revision+1 WHERE id=$1',previous.work_id)
  }
}
export async function stopQueued(q:Query,job:string) {
  await q.exec(`WITH cancelled AS (UPDATE job_items SET state='cancelled',copy_from=null
    WHERE job_id=$1 AND state='queued' RETURNING id)
    UPDATE usage_ledger SET state='released',actual_fen=0 WHERE item_id IN (SELECT id FROM cancelled)`,job)
  await conclude(q,job)
}
export async function cancel(q:Query,a:Actor,key:string) {
  const job=found(await q.one('SELECT id,work_id FROM jobs WHERE id=$1 AND actor_id=$2 AND library_id=$3',
    id.parse(key),a.user,a.library))
  await own(q,a,job.work_id)
  await q.exec("UPDATE jobs SET stop_requested=true WHERE id=$1 AND state='active'",job.id)
  await stopQueued(q,job.id)
  return status(q,a,key)
}
export async function disable(q:Query,a:Actor,user:string) {
  manage(a)
  const target=id.parse(user)
  found(await q.one(`UPDATE memberships SET disabled=true WHERE user_id=$1 AND library_id=$2
    AND role='creator' RETURNING user_id`,target,a.library))
  await q.exec('DELETE FROM sessions WHERE library_id=$1 AND user_id=$2',a.library,target)
  const jobs=await q.rows(`SELECT j.id FROM jobs j JOIN works w ON j.work_id=w.id
    WHERE j.library_id=$1 AND j.actor_id=$2 AND j.state='active' ORDER BY j.work_id FOR UPDATE OF w`,a.library,target)
  for(const job of jobs)await stopQueued(q,job.id)
  await audit(q,a,'member.disable',target)
  const binding=await q.one('SELECT vault_id FROM backup_binding FOR SHARE')
  if(binding?.vault_id)excludeMember(binding.vault_id,a.library,target)
  return {disabled:true}
}
export async function review(q:Query,a:Actor,key:string,input:unknown) {
  manage(a)
  const {charged,actualFen}=z.strictObject({charged:z.boolean(),actualFen:z.number().int().min(0).max(10000000).optional()}).parse(input)
  const attempt=id.parse(key)
  const entry=found(await q.one(`SELECT u.item_id,u.estimate_fen,i.job_id,j.work_id FROM usage_ledger u
    LEFT JOIN job_items i ON u.item_id=i.id LEFT JOIN jobs j ON i.job_id=j.id
    WHERE u.attempt_id=$1 AND u.library_id=$2 AND u.state='review'`,attempt,a.library))
  if(entry.work_id)await q.one('SELECT id FROM works WHERE id=$1 FOR UPDATE',entry.work_id)
  requireThat(!charged||!entry.estimate_fen||actualFen!==undefined,400,'请核对实际费用')
  current(await q.exec("UPDATE usage_ledger SET state=$1,actual_fen=$3 WHERE attempt_id=$2 AND state='review'",
    charged?'settled':'released',attempt,charged?(actualFen??0):0))
  if(entry.item_id&&await q.exec("UPDATE job_items SET state='cancelled' WHERE id=$1 AND state='review'",entry.item_id))
    await conclude(q,entry.job_id)
  await audit(q,a,charged?'review.charged':'review.free',attempt)
  return {charged}
}
export async function pending(q:Query,a:Actor) {
  requireThat(a.role==='admin',403)
  return q.rows("SELECT attempt_id,usage_day::text,model,estimate_fen FROM usage_ledger WHERE library_id=$1 AND state='review'",a.library)
}

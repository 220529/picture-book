import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hash,type Query } from '../adapters/db.js'
import { excludeWork } from '../adapters/backup.js'
import { audit,current,found,id,requireThat,revision,text,type Actor } from './common.js'

const page=z.strictObject({
  body:text(1500),prompt:text(2000),scene:z.string().trim().max(200).optional(),
  from:z.number().int().min(1).max(48).nullable().optional()
})
const book=z.strictObject({
  title:text(120),style:text(200),pages:z.array(page).min(1).max(48),
  story:z.string().max(72000).optional(),characters:z.string().trim().max(2000).optional(),
  frame:z.enum(['landscape','portrait','square']).optional()
})
const update=book.extend({revision})
type Owner=Pick<Actor,'library'|'user'>
type WorkView={
  id:string;title:string;revision:number;confirmed:boolean;sample:boolean;style:string;editable:boolean
}

export async function own(q:Query,a:Owner,key:string) {
  return found(await q.one(`SELECT w.*,b.style,b.story,b.characters,coalesce(b.frame,'landscape') AS frame
    FROM works w JOIN picture_books b ON b.work_id=w.id
    WHERE w.library_id=$1 AND w.owner_id=$2 AND w.id=$3 FOR UPDATE OF w`,a.library,a.user,id.parse(key)))
}
export async function view(q:Query,a:Actor,key:string) {
  const row=found(await q.one<WorkView>(`SELECT w.id,w.title,w.revision,w.confirmed,w.sample,b.style,
    coalesce(b.frame,'landscape') AS frame,
    (w.owner_id=$2) AS editable FROM works w JOIN picture_books b ON b.work_id=w.id
    WHERE w.library_id=$1 AND (w.owner_id=$2 OR $3='admin') AND w.id=$4 FOR SHARE OF w`,
    a.library,a.user,a.role,id.parse(key)))
  if(!row.editable)await audit(q,a,'work.preview',key)
  return row
}
export async function list(q:Query,a:Actor,all:boolean) {
  if(all) {
    requireThat(a.role==='admin',403,'需要管理员权限')
    await audit(q,a,'library.list')
  }
  return q.rows(`SELECT id,title,revision,sample,confirmed,owner_id=$2 AS editable,
    (SELECT count(*)::int FROM pages WHERE work_id=works.id) AS page_count,
    (SELECT reading_id FROM pages WHERE work_id=works.id AND num=1) AS cover,
    CASE WHEN owner_id=$2 THEN (SELECT state FROM jobs WHERE work_id=works.id
      AND state IN ('active','review')) END AS task,
    CASE WHEN owner_id=$2 THEN ARRAY(SELECT num FROM pages WHERE work_id=works.id
      AND reading_id IS NULL ORDER BY num) END AS empty_pages FROM works
    WHERE library_id=$1 AND (owner_id=$2 OR $3) ORDER BY updated_at DESC LIMIT 100`,a.library,a.user,all)
}
export async function detail(q:Query,a:Actor,key:string,result=false) {
  const row=await view(q,a,key)
  if(result)current(row.confirmed)
  const privateDraft=row.editable&&!result
  const settings=privateDraft?await q.one(`SELECT story,coalesce(characters,'') AS characters,
    coalesce(reading_page,1) AS position
    FROM picture_books WHERE work_id=$1`,row.id):undefined
  const pages=await q.rows(`SELECT p.num,p.body,p.reading_id,CASE WHEN $2 THEN p.prompt END AS prompt,
    CASE WHEN $2 THEN coalesce(p.scene,'') END AS scene,CASE WHEN $2 THEN t.reading_id END AS trial_id,
    CASE WHEN $2 THEN r.bytes END AS reading_bytes,CASE WHEN $2 THEN o.bytes END AS original_bytes
    FROM pages p LEFT JOIN assets r ON p.reading_id=r.id LEFT JOIN assets o ON r.original_id=o.id
    LEFT JOIN page_trials t ON t.work_id=p.work_id AND t.num=p.num
    WHERE p.work_id=$1 ORDER BY p.num`,row.id,privateDraft)
  return {...row,...settings,pages}
}
export async function progress(q:Query,a:Actor,key:string,input:unknown) {
  const b=z.strictObject({revision,page:z.number().int().min(1).max(48)}).parse(input)
  const work=await own(q,a,key)
  current(work.revision===b.revision)
  current(await q.exec(`UPDATE picture_books SET reading_page=$2 WHERE work_id=$1
    AND EXISTS (SELECT 1 FROM pages WHERE work_id=$1 AND num=$2)`,work.id,b.page))
  return {position:b.page}
}
export async function preview(q:Query,a:Actor,key:string,asset:string) {
  const row=await view(q,a,key)
  return found(await q.one(`SELECT r.id,r.checksum,r.bytes FROM assets r WHERE r.work_id=$1 AND r.id=$2
    AND (EXISTS(SELECT 1 FROM pages WHERE reading_id=r.id)
      OR ($3 AND EXISTS(SELECT 1 FROM page_trials WHERE reading_id=r.id)))`,row.id,id.parse(asset),row.editable))
}

export async function prune(q:Query,work:string) {
  await q.exec(`WITH stale AS (
    DELETE FROM assets r WHERE r.work_id=$1 AND r.purpose='reading'
    AND NOT EXISTS (SELECT 1 FROM pages p WHERE p.reading_id=r.id)
    AND NOT EXISTS (SELECT 1 FROM page_trials t WHERE t.reading_id=r.id)
    AND NOT EXISTS (SELECT 1 FROM export_pages p WHERE p.reading_id=r.id) RETURNING id,original_id),
    originals AS (DELETE FROM assets WHERE work_id=$1 AND purpose='original'
      AND id IN (SELECT original_id FROM stale) RETURNING id)
    INSERT INTO pending_cleanup(asset_id,work_id)
    SELECT id,$1::uuid FROM stale UNION ALL SELECT id,$1::uuid FROM originals ON CONFLICT DO NOTHING`,work)
}
export async function idle(q:Query,work:string) {
  current(!await q.one("SELECT 1 FROM jobs WHERE work_id=$1 AND state IN ('active','review')",work))
}

const apply=book.pick({title:true,pages:true,story:true,characters:true}).extend({revision})
type SaveTarget={edit:string}|{sample:string}

export async function save(q:Query,a:Actor,input:unknown,target?:SaveTarget,operation?:unknown) {
  const key=target&&'edit' in target?id.parse(target.edit):undefined
  const source=target&&'sample' in target?id.parse(target.sample):undefined
  const body=source?apply.parse(input):key?update.parse(input):book.parse(input)
  const token=operation===undefined?undefined:id.parse(operation)
  const fingerprint=hash(JSON.stringify([key,source,body]))
  if(token){
    // 锁在事务结束时自动释放。并发重试等第一笔提交后复用回执。
    await q.exec('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',token)
    const seen=await q.one(`SELECT work_id,revision,fingerprint FROM save_receipts
      WHERE library_id=$1 AND actor_id=$2 AND operation_id=$3`,a.library,a.user,token)
    if(seen){
      current(seen.work_id&&seen.fingerprint===fingerprint)
      return {id:seen.work_id,revision:seen.revision}
    }
  }
  let result
  if('style' in body){
    result=await persist(q,a,body,key)
  }else{
    const row=await own(q,a,found(source))
    current(body.revision===row.revision&&row.sample)
    result=await persist(q,a,{...body,style:row.style,frame:row.frame})
  }
  if(token)await q.exec(`INSERT INTO save_receipts(library_id,actor_id,operation_id,fingerprint,work_id,revision)
    VALUES ($1,$2,$3,$4,$5,$6)`,a.library,a.user,token,fingerprint,result.id,result.revision)
  return result
}

async function persist(q:Query,a:Actor,body:z.infer<typeof book>|z.infer<typeof update>,key?:string) {
  const work=key?id.parse(key):randomUUID()
  let rev=1
  const previousPages=new Map<number,{body:string;prompt:string;scene:string|null;reading_id:string|null}>()
  if(key) {
    const previous=await own(q,a,work)
    current('revision' in body && body.revision===previous.revision)
    await idle(q,work)
    rev=previous.revision+1
    await q.exec(`UPDATE works SET title=$1,revision=$2,updated_at=now(),sample=false,confirmed=false
      WHERE id=$3`,body.title,rev,work)
    const characters=body.characters??previous.characters??''
    const frame=body.frame??previous.frame
    const sameArt=previous.style===body.style&&frame===previous.frame&&characters===(previous.characters??'')
    if(sameArt) {
      for(const p of await q.rows(`SELECT num,body,prompt,scene,reading_id FROM pages WHERE work_id=$1`,work))
        previousPages.set(p.num,{body:p.body,prompt:p.prompt,scene:p.scene,reading_id:p.reading_id})
    }
    await q.exec('DELETE FROM pages WHERE work_id=$1',work)
    await q.exec(`UPDATE picture_books SET style=$1,story=coalesce($3,story),characters=$4,frame=$5,
      reading_page=least(coalesce(reading_page,1),$6) WHERE work_id=$2`,
      body.style,work,body.story,characters,frame,body.pages.length)
  } else {
    await q.exec("INSERT INTO works(id,library_id,owner_id,kind,title) VALUES ($1,$2,$3,'book',$4)",
      work,a.library,a.user,body.title)
    await q.exec(`INSERT INTO picture_books(work_id,style,story,characters,frame)
      VALUES ($1,$2,$3,$4,$5)`,work,body.style,body.story,body.characters,body.frame)
  }
  for(const [i,p] of body.pages.entries()) {
    // 按原页号取回同一作品的插画，插页、调序时一幅图只能跟随一页。
    const from=p.from===undefined?i+1:p.from
    const old=from===null?undefined:previousPages.get(from)
    const scene=p.scene??old?.scene??''
    const keep=old&&old.body===p.body&&old.prompt===p.prompt&&(old.scene??'')===scene
    if(keep&&from!==null)previousPages.delete(from)
    await q.exec(`INSERT INTO pages(work_id,num,body,prompt,scene,reading_id) VALUES ($1,$2,$3,$4,$5,$6)`,
      work,i+1,p.body,p.prompt,scene,keep?old.reading_id:null)
  }
  if(key)await prune(q,work)
  return {id:work,revision:rev}
}
export async function adopt(q:Query,a:Actor,key:string,input:unknown) {
  const b=z.strictObject({revision,page:z.number().int().min(1).max(48),reading:id}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  current(await q.exec('DELETE FROM page_trials WHERE work_id=$1 AND num=$2 AND reading_id=$3',row.id,b.page,b.reading))
  await q.exec('UPDATE pages SET reading_id=$3 WHERE work_id=$1 AND num=$2',row.id,b.page,b.reading)
  await q.exec(`UPDATE works SET confirmed=false,sample=false,updated_at=now(),revision=revision+1 WHERE id=$1`,row.id)
  await prune(q,row.id)
  await audit(q,a,'trial.adopt',row.id)
  return {id:row.id,revision:row.revision+1}
}
export async function confirm(q:Query,a:Actor,key:string,input:unknown) {
  const b=z.strictObject({revision,assets:z.array(id).min(1).max(48)}).parse(input)
  const row=await own(q,a,key)
  current(b.revision===row.revision)
  await idle(q,row.id)
  const pages=await q.rows('SELECT reading_id FROM pages WHERE work_id=$1 ORDER BY num',row.id)
  current(pages.length===b.assets.length&&pages.every((p,i)=>p.reading_id===b.assets[i]))
  await q.exec('UPDATE works SET confirmed=true WHERE id=$1',row.id)
  await q.exec('DELETE FROM page_trials WHERE work_id=$1',row.id)
  await prune(q,row.id)
  await audit(q,a,'work.confirm',row.id)
  return {confirmed:true}
}
export async function sample(q:Query,a:Actor,key:string,input:unknown) {
  const b=z.strictObject({revision,sample:z.boolean()}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision && (!b.sample || row.confirmed))
  await q.exec('UPDATE works SET sample=$1 WHERE id=$2',b.sample,row.id)
  return {sample:b.sample}
}
export async function remove(q:Query,a:Actor,key:string,rev:unknown) {
  const row=await own(q,a,key)
  current(row.revision===z.coerce.number().int().positive().parse(rev))
  const cleanup=randomUUID()
  await q.exec('INSERT INTO cleanups(id,library_id,requester,work_id) VALUES ($1,$2,$3,$4)',cleanup,a.library,a.user,row.id)
  await q.exec('UPDATE pending_cleanup SET cleanup_id=$2 WHERE work_id=$1',row.id,cleanup)
  await q.exec(`INSERT INTO pending_cleanup(asset_id,cleanup_id)
    SELECT id,$2::uuid FROM assets WHERE work_id=$1
    UNION ALL SELECT id,$2::uuid FROM exports WHERE work_id=$1 AND state='queued'
    ON CONFLICT DO NOTHING`,row.id,cleanup)
  // 复制未完成时，删除任一端都要等待两个输出文件清理。已发布的副本已解除来源关联。
  await q.exec(`INSERT INTO pending_cleanup(asset_id,cleanup_id,work_id,source_work_id)
    SELECT key,$2,j.work_id,source.work_id FROM job_items i JOIN jobs j ON j.id=i.job_id
    LEFT JOIN assets source ON source.id=i.copy_from
    CROSS JOIN LATERAL unnest(ARRAY[i.id,i.original_id]) AS key
    WHERE (j.work_id=$1 OR source.work_id=$1) AND i.state='sending' AND key IS NOT NULL
    ORDER BY key ON CONFLICT DO NOTHING`,row.id,cleanup)
  await q.exec(`INSERT INTO pending_cleanup(asset_id,cleanup_id,staged)
    SELECT i.stage_id,$2,true FROM job_items i JOIN jobs j ON j.id=i.job_id
    WHERE j.work_id=$1 AND i.state='sending' AND i.copy_from IS NULL ON CONFLICT DO NOTHING`,row.id,cleanup)
  await q.exec(`UPDATE usage_ledger u SET state=CASE WHEN i.state='queued' THEN 'released' ELSE 'review' END
    FROM job_items i JOIN jobs j ON i.job_id=j.id WHERE u.item_id=i.id AND j.work_id=$1 AND u.state='reserved'`,row.id)
  // 先释放导出快照对阅读图的外键引用，再由作品级联删除阅读图。
  await q.exec('DELETE FROM exports WHERE work_id=$1',row.id)
  await q.exec('UPDATE save_receipts SET work_id=null,revision=null,fingerprint=null WHERE work_id=$1',row.id)
  await q.exec('DELETE FROM works WHERE id=$1',row.id)
  await audit(q,a,'work.delete',row.id)
  const binding=await q.one('SELECT vault_id FROM backup_binding FOR SHARE')
  if(binding?.vault_id) {
    await q.exec(`INSERT INTO pending_cleanup(asset_id,cleanup_id,work_id,backup)
      VALUES ($1,$1,$2,true)`,cleanup,row.id)
    excludeWork(binding.vault_id,row.id,cleanup)
  }
  return {cleanup}
}
export async function cleanupStatus(q:Query,a:Actor,key:string) {
  return found(await q.one(`SELECT EXISTS(SELECT 1 FROM pending_cleanup p
    WHERE p.cleanup_id=c.id OR p.work_id=c.work_id OR p.source_work_id=c.work_id) AS pending
    FROM cleanups c WHERE c.id=$1 AND c.library_id=$2 AND c.requester=$3`,id.parse(key),a.library,a.user))
}

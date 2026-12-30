import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hash,type Query } from '../adapters/db.js'
import {snapshot} from './versions.js'
import { permitted,modelCode } from './models.js'
import {presentation,portrait} from './presentation.js'
import { excludeWork } from '../adapters/backup.js'
import { audit,current,found,id,requireThat,revision,text,type Actor } from './common.js'

const page=z.strictObject({
  body:text(1500),prompt:text(2000),scene:z.string().trim().max(200).optional(),
  from:z.number().int().min(1).max(48).nullable().optional()
})
const book=z.strictObject({
  scratchToken:id.optional(),planOperation:id.optional(),title:text(120),style:text(200),pages:z.array(page).min(1).max(48),
  story:z.string().max(72000).optional(),characters:z.string().trim().max(2000).optional(),
  frame:z.enum(['landscape','portrait','square']).optional(),options:presentation.optional(),portrait:portrait.nullish()
})
const update=book.extend({revision})
type Owner=Pick<Actor,'library'|'user'>
type WorkView={
  id:string;title:string;revision:number;confirmed:boolean;sample:boolean;style:string;editable:boolean
}

export async function own(q:Query,a:Owner,key:string) {
  return found(await q.one(`SELECT w.*,b.style,b.story,b.characters,b.image_model,coalesce(b.frame,'landscape') AS frame
    FROM works w JOIN picture_books b ON b.work_id=w.id
    WHERE w.library_id=$1 AND w.owner_id=$2 AND w.id=$3 FOR UPDATE OF w`,a.library,a.user,id.parse(key)))
}
export async function view(q:Query,a:Actor,key:string) {
  const row=found(await q.one<WorkView>(`SELECT w.id,w.title,w.revision,w.confirmed,w.sample,w.created_at,b.style,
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
  return q.rows(`SELECT id,title,revision,sample,confirmed,owner_id=$2 AS editable,created_at,updated_at,
    (SELECT jsonb_build_object('style',style,'frame',frame,'position',reading_page,'model',image_model,'lastRead',read_at,
        'resume',(SELECT reading_id FROM pages p WHERE p.work_id=works.id AND p.num=reading_page
          AND read_at>now()-interval '24 hours'),
        'options',options-'prefix'-'setting'-'ends'-'pageEnds'-'reference') FROM picture_books
        WHERE work_id=works.id AND owner_id=$2) AS design,
    (SELECT jsonb_build_object('id',j.id,'model',j.model,'created',j.created_at,'paused',j.stop_requested,
      'pages',(SELECT jsonb_agg(jsonb_build_object('num',num,'state',state) ORDER BY num) FROM job_items WHERE job_id=j.id))
      FROM jobs j WHERE j.work_id=works.id AND j.state='active' AND j.actor_id=$2) AS progress,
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
  const settings=privateDraft?await q.one(`SELECT story,image_model,options,portrait,formats,coalesce(characters,'') AS characters,
    coalesce(reading_page,1) AS position
    FROM picture_books WHERE work_id=$1`,row.id):undefined
  const pages=await q.rows(`SELECT p.num,p.body,p.reading_id,CASE WHEN $2 THEN p.prompt END AS prompt,
    CASE WHEN $2 THEN coalesce(p.scene,'') END AS scene,CASE WHEN $2 THEN t.reading_id END AS trial_id,
    CASE WHEN $2 THEN t.model END AS trial_model,
    CASE WHEN $2 THEN coalesce(u.model,d.params->>'model') END AS drawn_by,
    CASE WHEN $2 THEN coalesce(u.sent_at,d.created_at) END AS drawn_at,
    CASE WHEN $2 THEN r.bytes END AS reading_bytes,CASE WHEN $2 THEN o.bytes END AS original_bytes
    FROM pages p LEFT JOIN assets r ON p.reading_id=r.id LEFT JOIN assets o ON r.original_id=o.id
    LEFT JOIN page_trials t ON t.work_id=p.work_id AND t.num=p.num
    LEFT JOIN LATERAL (SELECT params,created_at FROM drawing_records
      WHERE $2 AND work_id=p.work_id AND reading_id=p.reading_id ORDER BY created_at DESC LIMIT 1) d ON TRUE
    LEFT JOIN usage_ledger u ON $2 AND u.item_id=p.reading_id AND u.actor_id=$3
    WHERE p.work_id=$1 ORDER BY p.num`,row.id,privateDraft,a.user)
  return {...row,...settings,pages}
}
export async function progress(q:Query,a:Actor,key:string,input:unknown) {
  const b=z.strictObject({revision,page:z.number().int().min(1).max(48)}).parse(input)
  const work=await own(q,a,key)
  current(work.revision===b.revision)
  current(await q.exec(`UPDATE picture_books SET reading_page=$2,read_at=now() WHERE work_id=$1
    AND EXISTS (SELECT 1 FROM pages WHERE work_id=$1 AND num=$2)`,work.id,b.page))
  return {position:b.page}
}
export async function preview(q:Query,a:Actor,key:string,asset:string) {
  const row=await view(q,a,key)
  return found(await q.one(`SELECT r.id,r.checksum,r.bytes,r.thumbnail FROM assets r WHERE r.work_id=$1 AND r.id=$2
    AND (EXISTS(SELECT 1 FROM pages WHERE reading_id=r.id)
      OR ($3 AND EXISTS(SELECT 1 FROM page_trials WHERE reading_id=r.id)))`,row.id,id.parse(asset),row.editable))
}

// 附件只能由作者按当前书页获取。前端只持有阅读图编号。
export async function original(q:Query,a:Actor,key:string,reading:string){
  const row=await own(q,a,key)
  const image=found(await q.one(`SELECT o.id,o.bytes,o.checksum FROM pages p
    JOIN assets r ON r.work_id=p.work_id AND r.id=p.reading_id
    JOIN assets o ON o.work_id=p.work_id AND o.id=r.original_id AND o.purpose='original'
    WHERE p.work_id=$1 AND p.reading_id=$2`,row.id,id.parse(reading)))
  await audit(q,a,'book.original',row.id)
  return image
}

export async function prune(q:Query,work:string) {
  await q.exec(`WITH stale AS (
    DELETE FROM assets r WHERE r.work_id=$1 AND r.purpose='reading'
    AND NOT EXISTS (SELECT 1 FROM pages p WHERE p.reading_id=r.id)
    AND NOT EXISTS (SELECT 1 FROM page_trials t WHERE t.reading_id=r.id)
    AND NOT EXISTS (SELECT 1 FROM book_versions v,jsonb_array_elements(v.snapshot->'pages') p
      WHERE v.work_id=r.work_id AND p->>'reading_id'=r.id::text)
    AND NOT EXISTS (SELECT 1 FROM export_pages p WHERE p.reading_id=r.id) RETURNING id,original_id),
    originals AS (DELETE FROM assets WHERE work_id=$1 AND purpose='original'
      AND id IN (SELECT original_id FROM stale) RETURNING id)
    INSERT INTO pending_cleanup(asset_id,work_id)
    SELECT id,$1::uuid FROM stale UNION ALL SELECT id,$1::uuid FROM originals ON CONFLICT DO NOTHING`,work)
}
export async function idle(q:Query,work:string) {
  current(!await q.one("SELECT 1 FROM jobs WHERE work_id=$1 AND state IN ('active','review')",work))
}

const apply=book.pick({title:true,pages:true,story:true,characters:true}).extend({revision,model:modelCode.optional()})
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
    if(body.scratchToken){
      const cleared=JSON.stringify({token:randomUUID(),payload:null})
      if(key)await q.exec("UPDATE picture_books SET scratch=$1 WHERE work_id=$2 AND scratch->>'token'=$3",cleared,key,body.scratchToken)
      else await q.exec("UPDATE memberships SET scratch=$1 WHERE library_id=$2 AND user_id=$3 AND scratch->>'token'=$4",
        cleared,a.library,a.user,body.scratchToken)
    }
    // 分镜回执随书稿一起删除。只能关联本人尚未归档的分镜，不能移动对话或其他作品的记录。
    if(body.planOperation)current(await q.exec(`UPDATE private_messages m SET work_id=$4 FROM usage_ledger u
      WHERE u.attempt_id=m.attempt_id AND m.library_id=$1 AND m.actor_id=$2 AND u.operation_id=$3
      AND m.work_id IS NULL AND m.thread_id IS NULL AND jsonb_array_length(m.answer->'pages')>0`,
      a.library,a.user,body.planOperation,result.id))
  }else{
    const row=await own(q,a,found(source))
    current(body.revision===row.revision&&row.sample)
    const settings=await q.one('SELECT image_model FROM picture_books WHERE work_id=$1',row.id)
    const model=body.model??settings?.image_model
    if(model)requireThat(await permitted(q,a,'image',model),409,'样品模型已停用或未获授权，请重选')
    result=await persist(q,a,{...body,style:row.style,frame:row.frame})
    await q.exec('UPDATE picture_books SET image_model=$1 WHERE work_id=$2',model,result.id)
  }
  if(token)await q.exec(`INSERT INTO save_receipts(library_id,actor_id,operation_id,fingerprint,work_id,revision)
    VALUES ($1,$2,$3,$4,$5,$6)`,a.library,a.user,token,fingerprint,result.id,result.revision)
  return result
}

async function persist(q:Query,a:Actor,body:z.infer<typeof book>|z.infer<typeof update>,key?:string) {
  const work=key?id.parse(key):await q.insertId(
    "INSERT INTO works(library_id,owner_id,kind,title) VALUES ($1,$2,'book',$3) RETURNING id",a.library,a.user,body.title)
  let rev=1
  const previousPages=new Map<number,{body:string;prompt:string;scene:string|null;reading_id:string|null}>()
  if(key) {
    const previous=await own(q,a,work)
    current('revision' in body && body.revision===previous.revision)
    await idle(q,work)
    await snapshot(q,work,'修改分镜前')
    rev=previous.revision+1
    await q.exec(`UPDATE works SET title=$1,revision=$2,updated_at=now(),sample=false,confirmed=false
      WHERE id=$3`,body.title,rev,work)
    const characters=body.characters??previous.characters??''
    const frame=body.frame??previous.frame
    if(!body.options&&frame!==previous.frame){
      await q.exec("UPDATE picture_books SET options=options-'size'-'format' WHERE work_id=$1",work)
    }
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
    await q.exec(`INSERT INTO picture_books(work_id,style,story,characters,frame)
      VALUES ($1,$2,$3,$4,$5)`,work,body.style,body.story,body.characters,body.frame)
  }
  if(body.portrait!==undefined)await q.exec('UPDATE picture_books SET portrait=$1 WHERE work_id=$2',body.portrait,work)
  if(body.options)await q.exec('UPDATE picture_books SET options=$1 WHERE work_id=$2',JSON.stringify(body.options),work)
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
  if(key){
    await q.exec(`UPDATE picture_books SET options=options-'reference'
      WHERE work_id=$1 AND NOT EXISTS(SELECT 1 FROM pages WHERE work_id=$1 AND reading_id::text=options->>'reference')`,work)
    await prune(q,work)
  }
  return {id:work,revision:rev}
}
export async function adopt(q:Query,a:Actor,key:string,input:unknown) {
  const b=z.strictObject({revision,page:z.number().int().min(1).max(48),reading:id,anchor:z.boolean().optional(),model:modelCode.default('mock')}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  const model=await permitted(q,a,'image',b.model)
  current(model)
  current(await q.exec(`DELETE FROM page_trials WHERE work_id=$1 AND num=$2 AND reading_id=$3
    AND model=$4 AND model_version=$5`,row.id,b.page,b.reading,b.model,model?.version))
  if(await q.one('SELECT 1 FROM pages WHERE work_id=$1 AND num=$2 AND reading_id IS NOT NULL',row.id,b.page))
    await snapshot(q,row.id,'采用试画前')
  await q.exec('UPDATE pages SET reading_id=$3 WHERE work_id=$1 AND num=$2',row.id,b.page,b.reading)
  await q.exec(`UPDATE works SET confirmed=false,sample=false,updated_at=now(),revision=revision+1 WHERE id=$1`,row.id)
  await prune(q,row.id)
  await q.exec('UPDATE picture_books SET image_model=$1 WHERE work_id=$2',b.model,row.id)
  if(b.anchor)await q.exec(`UPDATE picture_books SET options=options||jsonb_build_object('reference',$2::text),portrait=NULL WHERE work_id=$1`,row.id,b.reading)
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
export async function removeBatch(q:Query,a:Actor,body:unknown){
  const items=z.array(z.strictObject({id,revision})).min(1).max(48).parse(body)
    .sort((x,y)=>x.id.localeCompare(y.id))
  requireThat(new Set(items.map(item=>item.id)).size===items.length)
  // 先逐项加锁并核权，避免拒绝整批时已经写入外部备份撤权记录。
  for(const item of items)current((await own(q,a,item.id)).revision===item.revision)
  const cleanups=[]
  for(const item of items)cleanups.push(await remove(q,a,item.id,item.revision))
  return cleanups
}
export async function remove(q:Query,a:Actor,key:string,rev:unknown) {
  const row=await own(q,a,key)
  current(row.revision===z.coerce.number().int().positive().parse(rev))
  const cleanup=await q.insertId('INSERT INTO cleanups(library_id,requester,work_id) VALUES ($1,$2,$3) RETURNING id',
    a.library,a.user,row.id)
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
  await q.exec(`UPDATE usage_ledger u SET state=CASE WHEN i.state='queued' THEN 'released' ELSE 'review' END,
    actual_fen=CASE WHEN i.state='queued' THEN 0 END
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

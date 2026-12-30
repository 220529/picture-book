import { randomUUID } from 'node:crypto'
import { clean,pack } from './delivery.js'
import type { Database,Query } from '../adapters/db.js'
import { LocalFiles,type FileStore,type StoredFile } from '../adapters/storage.js'
import {mode} from '../modules/release.js'
import { permitted } from '../modules/models.js'
import { drawImage } from '../adapters/relay.js'
import type { Profile } from '../adapters/models.js'
import { conclude,stopQueued } from '../modules/generation.js'
import { copySource } from '../modules/copies.js'
import {snapshot} from '../modules/versions.js'
import {hash} from '../adapters/db.js'
import { prune } from '../modules/works.js'
import { dispatchMinimum } from '../modules/queue.js'
import {sizes,decodeReading} from '../adapters/png.js'
import { thumbnail,decode,describe,existing,mockImage,readingImage,StorageFailure,writeImage,type PageImages } from './images.js'

export { mockImage }
// 仅供明确拒绝接单、可确认未计费的模拟限流。超时或回执不明走核账流程。
export class ModelBusy extends Error {}
export type Ticket={
  id:string;work:string;job:string;num:number;lease:string;prompt:string;recover:boolean
  stage:string;expected?:StoredFile;library:string;actor:string
  original:string|null;reading?:StoredFile;copyFrom:string|null
  model:string;version:string;attempt:string;profile?:Profile;referenceData?:Buffer
  trial:boolean;frame:keyof typeof sizes;quality?:string;reference:string|null
}
async function eligible(q:Query,library:string,user:string) {
  return !!await q.one(`SELECT 1 FROM memberships WHERE library_id=$1 AND user_id=$2
    AND NOT disabled FOR SHARE`,library,user)
}
// 临时派发锁只用于选取单路工作，图像生成始终在事务外。
export async function claim(q:Query):Promise<Ticket|undefined> {
  const state=await mode(q)
  if(state==='readonly')return
  await q.exec('SELECT pg_advisory_xact_lock(51835267)')
  const pending=await q.one(`SELECT i.id,i.num,i.state,i.stage_id,i.original_id,i.copy_from,
    i.upload_checksum,i.upload_bytes,i.reading_checksum,i.reading_bytes,
    j.id AS job,j.trial,j.model,j.model_version,j.character_id,j.use_portrait,j.use_scenes,
    (SELECT attempt_id FROM usage_ledger WHERE item_id=i.id) AS attempt,
    j.work_id,j.library_id,j.actor_id,j.revision FROM job_items i JOIN jobs j ON j.id=i.job_id
    WHERE i.state IN ('queued','sending') AND j.state='active' AND (i.state='sending' OR $1)
    AND (i.lease_until IS NULL OR i.lease_until<=now())
    AND (i.state='sending' OR (
      NOT EXISTS (SELECT 1 FROM job_items busy WHERE busy.state='sending'
        AND (busy.job_id=j.id OR busy.failure_kind='storage'))
      AND (i.copy_from IS NOT NULL OR NOT EXISTS (SELECT 1 FROM worker_state WHERE model_retry_at>now()))
      AND NOT EXISTS (SELECT 1 FROM exports e WHERE e.state='queued' AND e.expires_at>now()
        AND e.retry_at<=now() AND e.retry_at<j.ready_at)
    ))
    ORDER BY (i.state='sending') DESC,i.lease_until,j.ready_at,j.created_at,i.num LIMIT 1`,state==='active')
  if(!pending)return
  const active=await eligible(q,pending.library_id,pending.actor_id)
  const work=await q.one(`SELECT w.revision,b.style,b.characters,b.frame,b.options,b.portrait,p.scene,p.prompt,
    (SELECT prior.reading_id FROM pages prior WHERE prior.work_id=p.work_id AND prior.num<p.num
      AND prior.scene=p.scene AND p.scene<>'' AND prior.reading_id IS NOT NULL
      ORDER BY (prior.num=p.num-1) DESC,prior.num LIMIT 1) AS reference
    FROM works w JOIN picture_books b ON b.work_id=w.id
    JOIN pages p ON p.work_id=w.id AND p.num=$4 WHERE w.id=$1 AND w.library_id=$2 AND w.owner_id=$3
    FOR UPDATE OF w`,pending.work_id,pending.library_id,pending.actor_id,pending.num)
  if(!work)return
  if(!await q.one('SELECT 1 FROM job_items WHERE id=$1 AND state=$2',pending.id,pending.state))return
  const recover=pending.state==='sending'
  const profile=recover||pending.copy_from?undefined:await permitted(q,
    {library:pending.library_id,user:pending.actor_id},'image',pending.model)
  if(!recover && (!active || work.revision!==pending.revision ||
      (!pending.copy_from && (!pending.attempt||profile?.version!==pending.model_version)))) {
    await stopQueued(q,pending.job)
    return
  }
  if(!recover&&!pending.copy_from)await q.exec(`UPDATE usage_ledger SET sent_at=clock_timestamp()
    WHERE attempt_id=$1 AND state='reserved'`,pending.attempt)
  const lease=randomUUID()
  await q.exec(`UPDATE job_items SET state='sending',lease=$1,lease_until=now()+interval '2 minutes',
    failure_kind=CASE WHEN state='queued' THEN NULL ELSE failure_kind END
    WHERE id=$2`,lease,pending.id)
  await q.exec('UPDATE jobs SET ready_at=clock_timestamp() WHERE id=$1',pending.job)
  return {id:pending.id,work:pending.work_id,job:pending.job,num:pending.num,lease,recover,
    stage:pending.stage_id,original:pending.original_id,copyFrom:pending.copy_from,library:pending.library_id,actor:pending.actor_id,
    expected:pending.upload_checksum?{checksum:pending.upload_checksum,bytes:pending.upload_bytes}:undefined,
    reading:pending.reading_checksum?{checksum:pending.reading_checksum,bytes:pending.reading_bytes}:undefined,
    model:pending.model,version:pending.model_version,attempt:pending.attempt,profile,
    trial:pending.trial,frame:Object.hasOwn(sizes,work.options.size)?work.options.size:work.frame??'landscape',
    quality:work.options.quality&&work.options.quality!=='auto'?work.options.quality:profile?.options?.quality??'auto',reference:(pending.use_scenes?work.reference:null)??pending.character_id,
    referenceData:pending.use_portrait&&work.portrait?Buffer.from(work.portrait.slice(22),'base64'):undefined,
    prompt:recover||pending.copy_from?'':[work.style,work.characters,work.options?.prefix,...Object.values(work.options?.setting??{}),work.scene,work.prompt].filter(Boolean).join('\n')}
}

async function currentTicket(q:Query,t:Ticket) {
  const work=await q.one('SELECT revision FROM works WHERE id=$1 FOR UPDATE',t.work)
  if(!work)return false
  return !!await q.one(`SELECT 1 FROM job_items i JOIN jobs j ON j.id=i.job_id
    WHERE i.id=$1 AND i.lease=$2 AND i.state='sending' AND i.lease_until>clock_timestamp()
    AND j.work_id=$3 AND j.revision=$4 AND j.state='active'`,t.id,t.lease,t.work,work.revision)
}

async function sourceStillCurrent(q:Query,t:Ticket) {
  if(!t.copyFrom)return true
  const source=await q.one('SELECT work_id FROM assets WHERE id=$1',t.copyFrom)
  if(!source)return false
  await q.rows('SELECT id FROM works WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',source.work_id,t.work)
  return !!await copySource(q,t.library,t.actor,t.copyFrom)
}

export async function finish(q:Query,t:Ticket,images?:PageImages) {
  const active=await eligible(q,t.library,t.actor)
  const allowed=active&&await sourceStillCurrent(q,t)
  if(!await currentTicket(q,t))return false
  if(!t.copyFrom)await q.exec(`INSERT INTO pending_cleanup(asset_id,work_id,staged) VALUES ($1,$2,true)
    ON CONFLICT DO NOTHING`,t.stage,t.work)
  if(!images||!allowed) {
    await q.exec(`INSERT INTO pending_cleanup(asset_id,work_id)
      SELECT key,$1 FROM unnest($2::uuid[]) AS key WHERE key IS NOT NULL ON CONFLICT DO NOTHING`,
      t.work,[t.id,t.original])
    // 仅对仍有未决费用的绘制发起核账。复制和已结算的转码均无待核费用。
    if(images)await settle(q,t)
    const changed=!images&&await q.exec("UPDATE usage_ledger SET state='review' WHERE item_id=$1 AND state='reserved'",t.id)
    await q.exec('UPDATE job_items SET state=$2,lease=null,lease_until=null,copy_from=null WHERE id=$1',
      t.id,!images&&changed?'review':'cancelled')
    await stopQueued(q,t.job)
    return true
  }
  const {original,reading}=images
  if(original)await q.exec(`INSERT INTO assets(id,work_id,purpose,checksum,bytes)
    VALUES ($1,$2,'original',$3,$4)`,original.id,t.work,original.checksum,original.bytes)
  await q.exec(`INSERT INTO assets(id,work_id,purpose,checksum,bytes,original_id,thumbnail)
    VALUES ($1,$2,'reading',$3,$4,$5,$6)`,t.id,t.work,reading.checksum,reading.bytes,original?.id,images.thumbnail)
  if(t.trial) {
    await q.exec(`INSERT INTO page_trials(work_id,num,reading_id,model,model_version) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (work_id,num) DO UPDATE SET reading_id=excluded.reading_id,model=excluded.model,
      model_version=excluded.model_version`,t.work,t.num,t.id,t.model,t.version)
  } else {
    if(await q.one('SELECT 1 FROM pages WHERE work_id=$1 AND num=$2 AND reading_id IS NOT NULL',t.work,t.num))
      await snapshot(q,t.work,'替换插画前',t.job)
    await q.exec('DELETE FROM page_trials WHERE work_id=$1 AND num=$2',t.work,t.num)
    await q.exec(`UPDATE picture_books SET options=jsonb_set(options,'{reference}',to_jsonb($1::text))
      WHERE work_id=$2 AND options->>'reference'=(SELECT reading_id::text FROM pages WHERE work_id=$2 AND num=$3)`,
      t.id,t.work,t.num)
    await q.exec('UPDATE pages SET reading_id=$1 WHERE work_id=$2 AND num=$3',t.id,t.work,t.num)
    if(!t.copyFrom)await q.exec('UPDATE picture_books SET image_model=$1 WHERE work_id=$2',t.model,t.work)
    await q.exec('UPDATE works SET confirmed=false,sample=false,updated_at=now() WHERE id=$1',t.work)
  }
  await q.exec("UPDATE job_items SET state='done',lease=null,lease_until=null,copy_from=null WHERE id=$1",t.id)
  await settle(q,t)
  await conclude(q,t.job)
  await prune(q,t.work)
  return true
}

async function copyFiles(db:Database,files:FileStore,t:Ticket,sourceId:string,signal:AbortSignal) {
  const source=await db.tx(async q=>{
    if(!await eligible(q,t.library,t.actor))return
    return copySource(q,t.library,t.actor,sourceId)
  })
  if(!source)return
  async function duplicate(from:string,to:string,manifest:StoredFile) {
    if(t.recover&&await existing(files,to,manifest))return {id:to,...manifest}
    const data=await existing(files,from,manifest)
    if(!data)return
    const file={id:to,...manifest}
    await writeImage(files,file,data,signal)
    return file
  }
  const original=t.original?await duplicate(source.original_id,t.original,{
    checksum:source.original_checksum,bytes:source.original_bytes
  }):undefined
  if(t.original&&!original)return
  const reading=await duplicate(source.id,t.id,{checksum:source.checksum,bytes:source.bytes})
  if(reading)return {original,reading,thumbnail:source.thumbnail}
}

async function referenceBytes(db:Database,files:FileStore,t:Ticket){
  if(!t.reference)return
  const asset=await db.tx(q=>q.one(`SELECT r.id,r.checksum,r.bytes FROM assets r JOIN pages p ON p.reading_id=r.id
    JOIN works w ON w.id=p.work_id WHERE w.library_id=$1 AND w.owner_id=$2 AND w.id=$3 AND r.id=$4
    AND r.purpose='reading' AND w.revision=(SELECT revision FROM jobs WHERE id=$5)`,
    t.library,t.actor,t.work,t.reference,t.job))
  if(!asset||asset.bytes>4*1024*1024)throw Error('参考图不可用')
  const data=await files.get(asset.id,asset.checksum)
  if(data.length!==asset.bytes||!decodeReading(data))throw Error('参考图无效')
  return data
}

async function settle(q:Query,t:Ticket){
  await q.exec(`UPDATE usage_ledger SET
    state=CASE WHEN estimate_fen>0 AND actual_fen IS NULL THEN 'review' ELSE 'settled' END,
    actual_fen=CASE WHEN model IN ('mock','sketch') THEN 0 ELSE actual_fen END
    WHERE item_id=$1 AND state='reserved'`,t.id)
}

async function prepareOriginal(db:Database,files:FileStore,staging:FileStore,t:Ticket,draw:typeof mockImage,signal:AbortSignal) {
  // 升级前在途的项只有阅读图，继续按旧编号和旧尺寸核验。
  const key=t.original??t.id
  let data:Buffer|undefined
  if(t.recover) {
    const uploaded=await existing(files,key,t.expected)
    const decoded=uploaded&&decode(uploaded,!!t.original,t.frame)
    if(decoded)return {file:describe(key,uploaded),decoded}
    data=await existing(staging,t.stage,t.expected)
  } else {
    try {
      if(t.reference)t.referenceData=await referenceBytes(db,files,t)
    }catch{
      await db.tx(q=>q.exec(`UPDATE usage_ledger SET state='released',actual_fen=0,sent_at=NULL
        WHERE attempt_id=$1 AND state='reserved'`,t.attempt))
      return
    }
    try {
      const {width,height}=sizes[t.frame]
      const params={model:t.model,version:t.version,prompt:t.prompt,size:width+'x'+height,
        quality:t.quality??'auto',trial:t.trial,reference:t.referenceData?t.reference??'portrait':null,
        referenceHash:t.referenceData?hash(t.referenceData):undefined}
      await db.tx(q=>q.exec(`INSERT INTO drawing_records(attempt_id,work_id,reading_id,num,params)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (attempt_id) DO NOTHING`,t.attempt,t.work,t.id,t.num,JSON.stringify(params)))
      if(t.profile?.remote){
        const reply=await drawImage(t.profile,t.attempt,t.prompt,width+'x'+height,t.referenceData,signal,t.quality)
        data=reply.data
        if(reply.actual!==null||reply.tokens!==undefined)await db.tx(q=>q.exec(`UPDATE usage_ledger
          SET actual_fen=$2,total_tokens=$3,state=CASE WHEN $2::int IS NULL THEN state ELSE 'settled' END
          WHERE attempt_id=$1 AND state IN ('reserved','review')`,t.attempt,reply.actual,reply.tokens??null))
      }else data=await draw(t)
    } catch(error) {
      if(error instanceof ModelBusy)return 'throttled' as const
      return
    }
  }
  if(!data)return
  const decoded=decode(data,!!t.original,t.frame)
  if(!decoded)return
  const file=describe(key,data)
  if(!t.recover)await writeImage(staging,{...file,id:t.stage},data,signal)
  const ready=await db.tx(async q=>{
    if(!await currentTicket(q,t))return false
    await q.exec(`UPDATE job_items SET upload_checksum=$2,upload_bytes=$3,
      upload_wait_at=coalesce(upload_wait_at,clock_timestamp()) WHERE id=$1`,t.id,file.checksum,file.bytes)
    return true
  })
  if(!ready)return
  await writeImage(files,file,data,signal)
  return {file,decoded}
}

async function generate(db:Database,files:FileStore,staging:FileStore,t:Ticket,draw:typeof mockImage,
  convert:typeof readingImage,signal:AbortSignal):Promise<PageImages|'throttled'|undefined> {
  const source=await prepareOriginal(db,files,staging,t,draw,signal)
  if(!source||source==='throttled')return source
  if(!t.original)return {reading:source.file,thumbnail:thumbnail(source.decoded)}
  const ready=await db.tx(async q=>{
    if(!await currentTicket(q,t))return false
    await q.exec('UPDATE job_items SET original_ready=true WHERE id=$1',t.id)
    await settle(q,t)
    return true
  })
  if(!ready)return
  if(t.reading) {
    const uploaded=await existing(files,t.id,t.reading)
    const decoded=uploaded&&decode(uploaded,false,t.frame)
    if(decoded)return {original:source.file,reading:{id:t.id,...t.reading},thumbnail:thumbnail(decoded)}
  }
  const bytes=convert(source.decoded)
  const decoded=decode(bytes,false,t.frame)
  if(!decoded)throw Error('阅读图转换失败')
  const reading=describe(t.id,bytes)
  const current=await db.tx(async q=>{
    if(!await currentTicket(q,t))return false
    await q.exec('UPDATE job_items SET reading_checksum=$2,reading_bytes=$3 WHERE id=$1',t.id,reading.checksum,reading.bytes)
    return true
  })
  if(!current)return
  await writeImage(files,reading,bytes,signal)
  return {original:source.file,reading,thumbnail:thumbnail(decoded)}
}

async function deferDrawing(q:Query,t:Ticket) {
  const active=await eligible(q,t.library,t.actor)
  if(!await currentTicket(q,t))return
  // 仅模拟器能明确拒绝且证明未扣费。封存旧尝试，续排使用新尝试编号。
  const previous=await q.one(`UPDATE usage_ledger SET state='released',actual_fen=0,item_id=NULL
    WHERE attempt_id=$1 AND state='reserved' RETURNING usage_day::text,estimate_fen`,t.attempt)
  if(!previous)throw Error('缺少尝试记录')
  await q.exec(`INSERT INTO usage_ledger(library_id,actor_id,item_id,state,model,model_version,usage_day,estimate_fen)
    VALUES ($1,$2,$3,'reserved',$4,$5,$6,$7)`,t.library,t.actor,t.id,t.model,t.version,previous.usage_day,previous.estimate_fen)
  await q.exec(`UPDATE worker_state SET model_retry_at=now()+retry_delay(i.failures)
    FROM job_items i WHERE i.id=$1`,t.id)
  await q.exec(`UPDATE job_items SET state='queued',lease=null,lease_until=null,
    failures=failures+1,failure_kind='throttled' WHERE id=$1`,t.id)
  if(!active||await q.one('SELECT 1 FROM jobs WHERE id=$1 AND stop_requested',t.job))await stopQueued(q,t.job)
}

async function capacity(db:Database,files:FileStore,staging:FileStore) {
  let free:number|null=null
  try {
    const available=await files.availableBytes()
    const space=files===staging?available:Math.min(available,await staging.availableBytes())
    if(Number.isSafeInteger(space)&&space>=0)free=space
  } catch {
    // 探测失败按不可写处理，原有清理任务仍可执行。
  }
  const issue=free===null?'unavailable':free<dispatchMinimum?'disk':null
  await db.tx(q=>q.exec(`UPDATE worker_state SET checked_at=now(),free_bytes=$1,disk_issue=$2
    WHERE checked_at IS NULL OR checked_at<now()-interval '10 seconds' OR disk_issue IS DISTINCT FROM $2`,free,issue))
  return issue?null:free
}

export async function tick(db:Database,files:FileStore,draw=mockImage,staging:FileStore=new LocalFiles('stage'),convert=readingImage) {
  return db.workerStep(async signal=>{
    if(await db.tx(mode)==='readonly')return false
    await db.tx(q=>q.exec(`UPDATE usage_ledger SET state='review' WHERE (kind='text' OR fingerprint='relay.probe') AND state='reserved'
      AND sent_at<now()-interval '2 minutes'`))
    const cleaned=await clean(db,files,staging)
    const free=await capacity(db,files,staging)
    if(free===null)return cleaned
    signal.throwIfAborted()
    const ticket=await db.tx(claim)
    signal.throwIfAborted()
    if(!ticket)return await pack(db,files,signal,free)||cleaned
    try {
      const images=ticket.copyFrom
        ? await copyFiles(db,files,ticket,ticket.copyFrom,signal)
        : await generate(db,files,staging,ticket,draw,convert,signal)
      signal.throwIfAborted()
      if(images==='throttled')await db.tx(q=>deferDrawing(q,ticket))
      else await db.tx(q=>finish(q,ticket,images))
    } catch(error) {
      // 文件恢复只重试本次尝试，进程直接退出时仍由原租约保护。
      await db.tx(q=>q.exec(`UPDATE job_items SET lease_until=now()+retry_delay(failures),
        failure_kind=$3,failures=failures+1 WHERE id=$1 AND lease=$2 AND state='sending'`,
        ticket.id,ticket.lease,error instanceof StorageFailure?'storage':'processing'))
      throw error
    }
    return true
  })
}

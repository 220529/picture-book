import {z} from 'zod'
import {hash,type Query} from '../adapters/db.js'
import {audit,current,found,id,requireThat,revision,type Actor} from './common.js'
import {snapshot} from './versions.js'
import {idle,own,prune} from './works.js'
import {modelCode,permitted} from './models.js'
import {enqueue} from './generation.js'

import {presentation,portrait} from './presentation.js'

export async function options(q:Query,a:Actor,key:string,input:unknown){
  const b=z.strictObject({revision,patch:presentation.pick({reviewed:true,setting:true,model:true,quality:true,size:true,format:true,reference:true}).partial()}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  if(b.patch.model)requireThat(await permitted(q,a,'image',b.patch.model),409,'请重新选择已授权模型')
  if(b.patch.reference)found(await q.one('SELECT 1 FROM pages WHERE work_id=$1 AND reading_id=$2',row.id,b.patch.reference))
  await q.exec('UPDATE picture_books SET options=options||$2::jsonb WHERE work_id=$1',row.id,JSON.stringify(b.patch))
  await q.exec('UPDATE works SET revision=revision+1,updated_at=now() WHERE id=$1',row.id)
  await audit(q,a,'book.options',row.id)
  return {revision:row.revision+1}
}

export async function publish(q:Query,a:Actor,key:string,input:unknown){
  const b=z.strictObject({revision,operation:id,scratchToken:id.optional(),title:z.string().trim().min(1).max(120),
    model:modelCode.optional(),confirmFen:z.number().int().nonnegative().optional(),draw:z.boolean(),scenes:z.boolean().optional(),
    adopted:z.array(id).max(48)}).parse(input)
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  const row=await own(q,a,key)
  const fingerprint=JSON.stringify([row.id,b])
  const prior=await q.one('SELECT fingerprint,work_id FROM save_receipts WHERE library_id=$1 AND actor_id=$2 AND operation_id=$3',a.library,a.user,b.operation)
  if(prior){current(prior.fingerprint===hash(fingerprint)&&prior.work_id===row.id);return {id:row.id}}
  current(row.revision===b.revision)
  await idle(q,row.id)
  const settings=found(await q.one('SELECT options,scratch FROM picture_books WHERE work_id=$1',row.id))
  current(settings.options.manuscript===true)
  requireThat(!settings.scratch.payload||settings.scratch.token===b.scratchToken,409,'有未确认的修改，请打开书稿核对后再生成')
  const pages=await q.rows('SELECT reading_id FROM pages WHERE work_id=$1',row.id)
  const chosen=pages.filter(p=>p.reading_id)
  current(chosen.length===b.adopted.length&&chosen.every(p=>b.adopted.includes(p.reading_id)))
  if(chosen.length)current(row.image_model===b.model)
  await q.exec("UPDATE picture_books SET scratch='{}',options=(options-'manuscript')||$2::jsonb WHERE work_id=$1",row.id,JSON.stringify({model:b.model}))
  await q.exec('UPDATE works SET title=$2,revision=revision+1,updated_at=now() WHERE id=$1',row.id,b.title)
  await q.exec('DELETE FROM page_trials WHERE work_id=$1',row.id)
  await prune(q,row.id)
  if(b.draw&&chosen.length<pages.length)await enqueue(q,a,row.id,{operation:b.operation,revision:b.revision+1,model:b.model,
    confirmFen:b.confirmFen,character:settings.options.reference,portrait:true,scenes:b.scenes})
  await q.exec('INSERT INTO save_receipts(library_id,actor_id,operation_id,fingerprint,work_id,revision) VALUES ($1,$2,$3,$4,$5,$6)',
    a.library,a.user,b.operation,hash(fingerprint),row.id,b.revision+1)
  await audit(q,a,'book.publish',row.id)
  return {id:row.id}
}

export async function undoTrial(q:Query,a:Actor,key:string,input:unknown){
  const b=z.strictObject({revision,reading:id}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  const page=found(await q.one(`SELECT p.num,b.options,b.image_model FROM pages p JOIN picture_books b ON p.work_id=b.work_id
    WHERE p.work_id=$1 AND p.reading_id=$2`,row.id,b.reading))
  current(page.options.manuscript===true)
  const model=await permitted(q,a,'image',page.image_model)
  current(model)
  await q.exec('UPDATE pages SET reading_id=null WHERE work_id=$1 AND num=$2',row.id,page.num)
  await q.exec(`INSERT INTO page_trials(work_id,num,reading_id,model,model_version) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (work_id,num) DO UPDATE SET reading_id=$3,model=$4,model_version=$5`,row.id,page.num,b.reading,model?.code,model?.version)
  await q.exec("UPDATE picture_books SET options=options-'reference' WHERE work_id=$1 AND options->>'reference'=$2",row.id,b.reading)
  await q.exec('UPDATE works SET revision=revision+1,updated_at=now() WHERE id=$1',row.id)
  await prune(q,row.id)
  return {revision:row.revision+1}
}

const group=z.enum(['phone','screen','output'])
export async function preferences(q:Query,a:Actor,scope:string,raw?:unknown){
  const field=group.parse(scope)
  if(raw!==undefined){
    const text=z.strictObject({face:z.enum(['song','sans','kai']),scale:z.number().min(.8).max(1.5)}).parse(raw)
    await q.exec('UPDATE memberships SET typography=typography||$3::jsonb WHERE library_id=$1 AND user_id=$2',
      a.library,a.user,JSON.stringify({[field]:text}))
  }
  return q.one('SELECT typography->$3::text AS value FROM memberships WHERE library_id=$1 AND user_id=$2',a.library,a.user,field)
}

export async function reference(q:Query,a:Actor,key:string,input:unknown){
  const b=z.strictObject({revision,portrait:portrait.nullable()}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  await q.exec("UPDATE picture_books SET portrait=$2,options=options-'reference' WHERE work_id=$1",row.id,b.portrait)
  await q.exec('UPDATE works SET revision=revision+1 WHERE id=$1',row.id)
  return {revision:row.revision+1}
}

// 单页文字校正保留现有插图，由作者决定是否重画。其他页的试画不受影响。
export async function edit(q:Query,a:Actor,key:string,input:unknown){
  const b=z.strictObject({revision,page:z.number().int().min(1).max(48),
    body:z.string().trim().min(1).max(1500),prompt:z.string().trim().min(1).max(2000)}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  await snapshot(q,row.id,'修改单页前')
  current(await q.exec('UPDATE pages SET body=$3,prompt=$4 WHERE work_id=$1 AND num=$2',row.id,b.page,b.body,b.prompt))
  await q.exec('UPDATE works SET revision=revision+1,updated_at=now(),confirmed=false,sample=false WHERE id=$1',row.id)
  await prune(q,row.id)
  await audit(q,a,'book.page',row.id)
  return {revision:row.revision+1}
}

export async function info(q:Query,a:Actor,key:string){
  const row=await own(q,a,key)
  return q.one(`SELECT (extract(epoch FROM min(created_at))*1000)::float8 AS started,
    (extract(epoch FROM max(finished_at))*1000)::float8 AS finished,
    (extract(epoch FROM sum(coalesce(finished_at,now())-created_at))*1000)::float8 AS duration,
    coalesce(bool_or(state='active'),false) AS active,
    (SELECT coalesce(sum(bytes),0)::float8 FROM assets a JOIN pages p ON a.id=p.reading_id WHERE p.work_id=$1) AS bytes,
    (SELECT (count(*)-count(DISTINCT num))::int FROM job_items i JOIN jobs j ON j.id=i.job_id
      WHERE j.work_id=$1 AND NOT j.trial AND i.state='done') AS redrawn
    FROM jobs WHERE work_id=$1 AND NOT trial`,row.id)
}

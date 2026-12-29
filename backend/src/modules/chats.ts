import {z} from 'zod'
import {hash,type Query} from '../adapters/db.js'
import {audit,current,id,revision,type Actor} from './common.js'

const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const thread=z.strictObject({id,revision:z.number().int().nonnegative()})
type Thread=z.infer<typeof thread>
export async function matches(q:Query,a:Actor,t:Thread){
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  const count=await q.one('SELECT count(*)::int*2 AS n FROM private_messages WHERE library_id=$1 AND actor_id=$2 AND thread_id=$3',a.library,a.user,t.id)
  return count?.n===t.revision
}

export async function chats(q:Query,a:Actor,action:string,raw:unknown){
  if(action!=='list')await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  const rows=await q.rows(`SELECT thread_id AS id,(array_agg(left(question,40) ORDER BY created_at))[1] AS title,
    (extract(epoch FROM max(created_at))*1000)::bigint::float8 AS updated,count(*)::int*2 AS revision,
    to_char(max(created_at) AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS day
    FROM private_messages WHERE library_id=$1 AND actor_id=$2 AND thread_id IS NOT NULL
    GROUP BY thread_id ORDER BY max(created_at) DESC,thread_id`,a.library,a.user)
  const days=[...new Set(rows.map(r=>r.day))]
  if(action==='list'){
    const b=z.object({id:z.union([id,z.literal('')]).optional(),day:day.optional(),indexOnly:z.boolean().optional()}).parse(raw)
    const selected=rows.find(r=>r.id===b.id)
    const date=selected?.day??b.day??days[0]??''
    const result={days,day:date,sessions:rows.filter(r=>r.day===date)}
    if(!selected||b.indexOnly)return result
    const turns=await q.rows(`SELECT question,answer->>'answer' AS content,answer->>'title' AS title,answer->'sourceIndex' AS source_index,model FROM private_messages m
      JOIN usage_ledger u USING(attempt_id) WHERE m.library_id=$1 AND m.actor_id=$2 AND thread_id=$3 ORDER BY m.created_at`,
      a.library,a.user,selected.id)
    const model=turns.at(-1)?.model
    return {...result,active:{...selected,provider:model,model,messages:turns.flatMap(r=>[
      {role:'user',content:r.question},{role:'assistant',content:r.content,...(r.title&&{title:r.title,storyMode:'create',sourceIndex:r.source_index??undefined})}])}}
  }
  const remove=async(keys:string[])=>{
    await q.exec('DELETE FROM private_messages WHERE library_id=$1 AND actor_id=$2 AND thread_id=ANY($3::uuid[])',a.library,a.user,keys)
    await audit(q,a,'conversation.clear')
  }
  if(action==='remove'){
    const b=z.object({id,revision}).parse(raw)
    current(rows.find(r=>r.id===b.id)?.revision===b.revision)
    await remove([b.id])
    return {cleared:true}
  }
  const b=z.object({scope:z.enum(['day','all']),day:day.optional(),revision:z.string().optional()}).parse(raw)
  const affected=rows.filter(r=>b.scope==='all'||r.day===b.day)
  const token=hash(JSON.stringify(affected.map(r=>[r.id,r.revision])))
  const removed=[...new Set(affected.map(r=>r.day))]
  if(action==='clear-preview')return {days:removed,count:affected.length,revision:token}
  current(action==='clear'&&b.revision===token)
  await remove(affected.map(r=>r.id))
  return {removed,remaining:0}
}

import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {hash,type Query,type Database} from '../adapters/db.js'
import {writeText} from '../adapters/relay.js'
import {type Profile} from '../adapters/models.js'
import {type TextInput,type Suggestion} from '../adapters/creative.js'
import {audit,current,id,requireThat,revision,text,type Actor,Refused} from './common.js'
import {choose,modelCode} from './models.js'
import {matches,thread} from './chats.js'
import {own} from './works.js'
import {checkBudget} from './meter.js'

const input=z.strictObject({
  work:id.optional(),revision:revision.optional(),model:modelCode,operation:id,
  conversation:thread.optional(),sourceIndex:z.number().int().nonnegative().optional(),segments:z.array(text(1500)).max(48).optional(),
  confirmFen:z.number().int().nonnegative(),instruction:text(6000),story:z.string().max(72000),
  count:z.number().int().min(1).max(48),task:z.enum(['story','chat','plan','rewrite'])
})
type Grant={sourceIndex?:number;conversation?:z.infer<typeof thread>;attempt:string;actor:Actor;profile:Profile;work?:string;revision?:number;task:TextInput;context:string[]}

export async function history(q:Query,a:Actor,key?:string) {
  if(key)await own(q,a,key)
  return q.rows(`SELECT question,answer,attempt_id FROM private_messages
    WHERE library_id=$1 AND actor_id=$2 AND thread_id IS NULL AND work_id IS NOT DISTINCT FROM $3::uuid
    ORDER BY created_at DESC LIMIT 12`,a.library,a.user,key)
}

export async function begin(q:Query,a:Actor,body:unknown):Promise<Grant|{result:Suggestion}>{
  const b=input.parse(body)
  requireThat(!!b.work===!!b.revision)
  if(b.task==='plan'||b.task==='rewrite')requireThat(b.story.trim()&&b.story.trim().length<=1500*b.count,400,'请核对原文长度和页数')
  const fingerprint=hash(JSON.stringify(b))
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  const seen=await q.one(`SELECT u.fingerprint,m.answer FROM usage_ledger u LEFT JOIN private_messages m
    ON m.attempt_id=u.attempt_id WHERE u.library_id=$1 AND u.actor_id=$2 AND u.operation_id=$3`,a.library,a.user,b.operation)
  if(seen){
    current(seen.fingerprint===fingerprint)
    requireThat(seen.answer,409,'原操作已登记，请查看用量或等待核账')
    return {result:seen.answer}
  }
  if(b.conversation){
    requireThat(!b.work&&b.task==='chat')
    current(await matches(q,a,b.conversation))
  }
  let selectedTitle:string|undefined
  if(b.sourceIndex!==undefined){
    requireThat(b.conversation&&b.sourceIndex%2===1&&b.sourceIndex<b.conversation.revision)
    const source=await q.one(`SELECT answer->>'answer' AS body,answer->>'title' AS title FROM private_messages
      WHERE library_id=$1 AND actor_id=$2 AND thread_id=$3 ORDER BY created_at OFFSET $4 LIMIT 1`,
      a.library,a.user,b.conversation.id,(b.sourceIndex-1)/2)
    requireThat(source?.title&&source.body,409,'请选择当前对话中的故事')
    selectedTitle=source.title
    b.story=source.body
  }
  if(b.segments)requireThat(['plan','rewrite'].includes(b.task)&&b.segments.length===b.count&&
    b.segments.join('').replace(/\s/g,'')===b.story.replace(/\s/g,''))
  if(b.work)current((await own(q,a,b.work)).revision===b.revision)
  const profile=await choose(q,a,'text',b.model,b.confirmFen)
  requireThat(b.confirmFen===profile.fen,409,'请重新确认单次预算')
  await checkBudget(q,a,'text',1,profile.fen)
  const context=b.task==='chat'&&b.sourceIndex===undefined?(b.conversation?await q.rows(`SELECT question,answer FROM private_messages
    WHERE library_id=$1 AND actor_id=$2 AND thread_id=$3 ORDER BY created_at DESC LIMIT 4`,a.library,a.user,b.conversation.id):await history(q,a,b.work)).slice(0,4).reverse()
    .map(row=>row.question+'\n'+String(row.answer.answer).slice(0,2000)):[]
  const attempt=randomUUID()
  await q.exec(`INSERT INTO usage_ledger(attempt_id,library_id,actor_id,operation_id,fingerprint,kind,model,
    model_version,state,estimate_fen,sent_at) VALUES ($1,$2,$3,$4,$5,'text',$6,$7,'reserved',$8,clock_timestamp())`,
    attempt,a.library,a.user,b.operation,fingerprint,profile.code,profile.version,profile.fen)
  await audit(q,a,'text.'+b.task,attempt)
  const {instruction,task,story,count}=b
  return {attempt,actor:a,profile,work:b.work,revision:b.revision,conversation:b.conversation,sourceIndex:b.sourceIndex,task:{instruction,task,story,count,selectedTitle,...(b.segments&&{segments:b.segments})},context}
}

export async function complete(db:Database,grant:Grant|{result:Suggestion}){
  if('result' in grant)return grant.result
  const {attempt,actor:a,profile,task,work}=grant
  let reply
  try{reply=await writeText(profile,attempt,task,grant.context)}
  catch{
    await db.tx(q=>q.exec(`UPDATE usage_ledger SET state=$2,actual_fen=$3
      WHERE attempt_id=$1 AND state='reserved'`,attempt,profile.remote?'review':'released',profile.remote?null:0))
    throw new Refused(502,'回复缺失或分镜校验失败，原稿未变，请先核对用量')
  }
  const {actual}=reply
  const result={...reply.result,sourceIndex:grant.sourceIndex}
  const saved=await db.tx(async q=>{
    const valid=!grant.conversation||await matches(q,a,grant.conversation)
    const active=await q.one(`SELECT 1 FROM memberships m JOIN sessions s USING(library_id,user_id)
      WHERE m.library_id=$1 AND m.user_id=$2 AND s.id=$3 AND NOT disabled FOR SHARE`,a.library,a.user,a.session)
    const unchanged=!work||await q.one(`SELECT 1 FROM works WHERE library_id=$1 AND owner_id=$2
      AND id=$3 AND revision=$4 FOR SHARE`,a.library,a.user,work,grant.revision)
    const settled=await q.exec(`UPDATE usage_ledger SET state=$2,actual_fen=$3
      WHERE attempt_id=$1 AND state='reserved'`,attempt,actual===null?'review':'settled',actual)
    if(!valid||!settled||!active||!unchanged)return false
    await q.exec(`INSERT INTO private_messages(attempt_id,library_id,actor_id,work_id,question,answer,thread_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,attempt,a.library,a.user,work,task.instruction,JSON.stringify(result),grant.conversation?.id)
    return true
  })
  current(saved)
  return result
}

export async function clearHistory(q:Query,a:Actor,key?:string){
  if(key)await own(q,a,key)
  await q.exec(`DELETE FROM private_messages WHERE library_id=$1 AND actor_id=$2
    AND thread_id IS NULL AND work_id IS NOT DISTINCT FROM $3::uuid`,a.library,a.user,key)
  await audit(q,a,'conversation.clear',key)
  return {cleared:true}
}

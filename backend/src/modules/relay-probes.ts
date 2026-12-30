import {z} from 'zod'
import type {Database,Query} from '../adapters/db.js'
import {drawImage,writeText} from '../adapters/relay.js'
import {decode,thumbnail} from '../adapters/png.js'
import {modelKind,type Profile} from '../adapters/models.js'
import {audit,current,id,requireThat,Refused,type Actor} from './common.js'
import {checkBudget,recordReply} from './meter.js'
import {choose,modelCode} from './models.js'
import {localModelSelfUse} from './model-mode.js'

const input=z.strictObject({operation:id,model:modelCode,kind:modelKind,confirmFen:z.number().int().nonnegative()})
export async function reserveProbe(q:Query,a:Actor,body:unknown){
  requireThat(a.superuser&&(a.recent||localModelSelfUse(a.superuser)),403,'请使用近期登录的超级管理员账号测试')
  const b=input.parse(body)
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  const profile=await choose(q,a,b.kind,b.model,b.confirmFen)
  requireThat(profile.remote&&profile.code.startsWith('relay-'))
  current(!await q.one('SELECT 1 FROM usage_ledger WHERE library_id=$1 AND actor_id=$2 AND operation_id=$3',a.library,a.user,b.operation))
  requireThat(!await q.one(`SELECT 1 FROM usage_ledger WHERE library_id=$1 AND state='reserved'
    AND fingerprint='relay.probe' LIMIT 1`,a.library),409,'已有模型测试正在执行，请稍候')
  await checkBudget(q,a,b.kind,1,profile.fen)
  const attempt=await q.insertId(`INSERT INTO usage_ledger(library_id,actor_id,operation_id,kind,model,model_version,
    fingerprint,state,estimate_fen,sent_at) VALUES ($1,$2,$3,$4,$5,$6,'relay.probe','reserved',$7,clock_timestamp())
    RETURNING attempt_id AS id`,a.library,a.user,b.operation,b.kind,profile.code,profile.version,profile.fen)
  await audit(q,a,'relay.probe.'+b.kind,attempt)
  return {profile,attempt}
}

const probes={
  async text(profile:Profile,attempt:string){
    const reply=await writeText(profile,attempt,{task:'story',instruction:'请写两句小鹿和萤火虫的睡前故事。',story:'',count:1},[])
    return {sample:reply.result.answer.slice(0,600),actual:reply.actual,tokens:reply.tokens}
  },
  async image(profile:Profile,attempt:string){
    const reply=await drawImage(profile,attempt,'水彩绘本，月光下的小鹿和萤火虫，无文字。','1024x1024',
      undefined,AbortSignal.timeout(95000),profile.options?.quality)
    const png=decode(reply.data,true,'1024x1024')
    if(!png)throw Error()
    return {preview:thumbnail(png).toString('base64'),actual:reply.actual,tokens:reply.tokens}
  }
}
export async function completeProbe(db:Database,{profile,attempt}:Awaited<ReturnType<typeof reserveProbe>>){
  // 外部调用期间不持有数据库锁。测试只发送固定样例，不写入书库和对话历史。
  const reply=await probes[profile.kind](profile,attempt).catch(()=>null)
  current(await db.tx(q=>recordReply(q,attempt,reply)))
  if(!reply)throw new Refused(502,'测试未收到有效结果，请先核对用量和中转账单，系统不会自动重试')
  return reply
}

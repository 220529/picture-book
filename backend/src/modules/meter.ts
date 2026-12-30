import type { Query } from '../adapters/db.js'
import { found,requireThat,type Actor } from './common.js'
import {localModelSelfUse} from './model-mode.js'

const today="(now() AT TIME ZONE 'Asia/Shanghai')::date"
type Scope=Pick<Actor,'library'|'user'>&Partial<Pick<Actor,'superuser'>>
type Kind='text'|'image'
type Balance={kind:Kind;reserved:number;settled:number;review:number;released:number;charged:number;held:number;budgeted:number;unknown:number;tokens:number|null;quota:number}

// 所有额度检查与创建预留使用同一个书库行锁。未核费用继续占用预算。
export async function usage(q:Query,a:Scope,library=false) {
  const limit=found(await q.one(`SELECT daily_images,daily_text,daily_fen,${today}::text AS day
    FROM ${library?'libraries WHERE id=$1':'memberships WHERE library_id=$1 AND user_id=$2 AND NOT disabled'}`,
    ...library?[a.library]:[a.library,a.user]))
  const rows=await q.rows<Balance>(`SELECT k.kind,
      count(*) FILTER(WHERE u.state='reserved')::int AS reserved,
      count(*) FILTER(WHERE u.state='settled')::int AS settled,
      count(*) FILTER(WHERE u.state='review')::int AS review,
      count(*) FILTER(WHERE u.state='released')::int AS released,
      coalesce(sum(actual_fen) FILTER(WHERE state='settled'),0)::float8 AS charged,
      coalesce(sum(actual_fen) FILTER(WHERE state='settled' AND estimate_fen>0),0)::float8 AS budgeted,
      count(*) FILTER(WHERE state='settled' AND actual_fen IS NULL)::int AS unknown,
      sum(total_tokens)::float8 AS tokens,
      coalesce(sum(estimate_fen) FILTER(WHERE state IN ('reserved','review')),0)::float8 AS held
    FROM (VALUES ('image'),('text')) k(kind) LEFT JOIN usage_ledger u
      ON k.kind=u.kind AND u.library_id=$1 AND u.usage_day=${today} AND ($2::uuid IS NULL OR u.actor_id=$2)
    GROUP BY k.kind ORDER BY k.kind`,a.library,library?null:a.user)
  return {day:limit.day,budget:limit.daily_fen,rows:rows.map(r=>({...r,quota:r.kind==='image'?limit.daily_images:limit.daily_text}))}
}

export async function checkBudget(q:Query,a:Scope,kind:Kind,count:number,fen:number) {
  if(a.superuser&&localModelSelfUse(a.superuser))return
  for(const library of [false,true]){
    const {rows,budget}=await usage(q,a,library)
    const r=found(rows.find(row=>row.kind===kind))
    requireThat(r.reserved+r.settled+r.review+count<=r.quota,429,'今日额度不足')
    // 关闭预留的请求只记次数与上游用量，不占其他模型的金额预算。
    if(fen>0)requireThat(rows.reduce((total,row)=>total+row.held+row.budgeted,0)+fen*count<=budget,429,
      (library?'全库':'本人')+'今日预算不足，请调整每日预算或关闭模型的金额预留')
  }
}

// 有效回复即计入次数。仅在已预留金额但中转未报告实付，或整个回复不明时转人工核账。
export async function recordReply(q:Query,attempt:string,reply:{actual:number|null;tokens?:number}|null){
  return q.exec(`UPDATE usage_ledger SET
    state=CASE WHEN $2 OR (estimate_fen>0 AND $3::int IS NULL) THEN 'review' ELSE 'settled' END,
    actual_fen=$3,total_tokens=$4 WHERE attempt_id=$1 AND state='reserved'`,
    attempt,reply===null,reply?.actual??null,reply?.tokens??null)
}

export async function receipts(q:Query,a:Actor,all=false){
  if(all)requireThat(a.role==='admin',403)
  return q.rows(`SELECT attempt_id,usage_day::text,kind,model,model_version,state,estimate_fen,actual_fen,total_tokens,sent_at
    FROM usage_ledger WHERE library_id=$1 AND ($2::uuid IS NULL OR actor_id=$2)
    ORDER BY usage_day DESC,sent_at DESC NULLS LAST,attempt_id LIMIT 100`,a.library,all?null:a.user)
}

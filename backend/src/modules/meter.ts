import type { Query } from '../adapters/db.js'
import { found,requireThat,type Actor } from './common.js'

const today="(now() AT TIME ZONE 'Asia/Shanghai')::date"
type Scope=Pick<Actor,'library'|'user'>
type Kind='text'|'image'
type Balance={kind:Kind;reserved:number;settled:number;review:number;released:number;charged:number;held:number;quota:number}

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
      coalesce(sum(estimate_fen) FILTER(WHERE state IN ('reserved','review')),0)::float8 AS held
    FROM (VALUES ('image'),('text')) k(kind) LEFT JOIN usage_ledger u
      ON k.kind=u.kind AND u.library_id=$1 AND u.usage_day=${today} AND ($2::uuid IS NULL OR u.actor_id=$2)
    GROUP BY k.kind ORDER BY k.kind`,a.library,library?null:a.user)
  return {day:limit.day,budget:limit.daily_fen,rows:rows.map(r=>({...r,quota:r.kind==='image'?limit.daily_images:limit.daily_text}))}
}

export async function checkBudget(q:Query,a:Scope,kind:Kind,count:number,fen:number) {
  for(const library of [false,true]){
    const {rows,budget}=await usage(q,a,library)
    const r=found(rows.find(row=>row.kind===kind))
    requireThat(r.reserved+r.settled+r.review+count<=r.quota,429,'今日额度不足')
    requireThat(rows.reduce((total,row)=>total+row.held+row.charged,0)+fen*count<=budget,429,'今日预算不足')
  }
}

export async function receipts(q:Query,a:Actor,all=false){
  if(all)requireThat(a.role==='admin',403)
  return q.rows(`SELECT attempt_id,usage_day::text,kind,model,model_version,state,estimate_fen,actual_fen,sent_at
    FROM usage_ledger WHERE library_id=$1 AND ($2::uuid IS NULL OR actor_id=$2)
    ORDER BY usage_day DESC,sent_at DESC NULLS LAST,attempt_id LIMIT 100`,a.library,all?null:a.user)
}

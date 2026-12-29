import {z} from 'zod'
import type {Query} from '../adapters/db.js'
import {canSubmit} from './release.js'
import {profiles,type Profile} from '../adapters/models.js'
import {audit,current,found,id,manage,requireThat,type Actor} from './common.js'

export const modelCode=z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
const daily=z.number().int().min(0).max(10000)
const limits=z.strictObject({images:daily,text:daily,fen:z.number().int().min(0).max(10000000)})
type Member=Pick<Actor,'library'|'user'>

export async function catalog(q:Query,a:Actor,admin=false){
  if(admin)requireThat(a.role==='admin'||a.superuser,403)
  const rows=await q.rows(`SELECT c.*,c.code=ANY(m.models) AS allowed FROM model_catalog c
    CROSS JOIN memberships m WHERE m.library_id=$1 AND m.user_id=$2`,a.library,a.user)
  return profiles().flatMap(p=>{
    const row=rows.find(r=>r.code===p.code)
    if(admin?(a.superuser||row?.enabled):(row?.enabled&&row.allowed))
      return [{...p,enabled:!!row?.enabled,preferred:!!row?.preferred,allowed:!!row?.allowed}]
    return []
  })
}

export async function configure(q:Query,a:Actor,key:string,body:unknown){
  requireThat(a.superuser&&a.recent,403,'需要超管近期登录')
  const profile=found(profiles().find(p=>p.code===modelCode.parse(key)))
  const {enabled,preferred}=z.strictObject({enabled:z.boolean(),preferred:z.boolean().optional()}).parse(body)
  requireThat(enabled||!preferred)
  await q.exec('SELECT 1 FROM model_settings FOR UPDATE')
  if(preferred)await q.exec('UPDATE model_catalog SET preferred=false WHERE kind=$1',profile.kind)
  await q.exec(`INSERT INTO model_catalog(code,kind,enabled,preferred) VALUES ($1,$2,$3,coalesce($4,false))
    ON CONFLICT(code) DO UPDATE SET enabled=$3,preferred=$3 AND coalesce($4,model_catalog.preferred)`,
    profile.code,profile.kind,enabled,preferred)
  if(key==='mock')await q.exec('UPDATE model_settings SET enabled=$1',enabled)
  await audit(q,a,'model.'+(enabled?'enable.':'disable.')+key)
  return {model:key,enabled}
}

export async function allocate(q:Query,a:Actor,key:string,body:unknown){
  manage(a)
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  if(key==='library'){
    const b=limits.parse(body)
    await q.exec('UPDATE libraries SET daily_images=$1,daily_text=$2,daily_fen=$3 WHERE id=$4',b.images,b.text,b.fen,a.library)
    await audit(q,a,'library.budget',a.library)
  }else{
    const b=limits.extend({models:z.array(modelCode).max(16)}).parse(body)
    const allowed=await catalog(q,a,true)
    current(b.models.every(code=>allowed.some(p=>p.code===code&&p.enabled)))
    found(await q.one(`UPDATE memberships SET daily_images=$1,daily_text=$2,daily_fen=$3,models=$4
      WHERE library_id=$5 AND user_id=$6 AND NOT disabled RETURNING user_id`,b.images,b.text,b.fen,b.models,a.library,id.parse(key)))
    await audit(q,a,'member.budget',key)
  }
  return {updated:true}
}

export async function permitted(q:Query,a:Member,kind:Profile['kind'],code?:string){
  const row=await q.one(`SELECT c.code FROM model_catalog c CROSS JOIN memberships m
    WHERE m.library_id=$1 AND m.user_id=$2 AND NOT m.disabled AND c.enabled AND c.kind=$3
    AND (c.code=$4 OR ($4 IS NULL AND c.preferred)) AND c.code=ANY(m.models)
    FOR SHARE OF c,m`,a.library,a.user,kind,code)
  return profiles().find(p=>p.code===row?.code&&p.kind===kind)
}

export async function choose(q:Query,a:Member,kind:Profile['kind'],code?:string,confirmFen?:number){
  await canSubmit(q)
  const p=await permitted(q,a,kind,code)
  requireThat(p,409,'模型已停用或未获授权，请重新选择')
  if(p.remote)requireThat(code===p.code&&confirmFen===p.fen,409,'请重新确认模型和单次预算')
  return p
}

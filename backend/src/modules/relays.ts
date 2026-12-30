import {isDeepStrictEqual} from 'node:util'
import {z} from 'zod'
import type {Query} from '../adapters/db.js'
import {modelKind,modelOptions} from '../adapters/models.js'
import {normalizeBase,openKey,relayAllowed,seal} from '../adapters/relay-credentials.js'
import {discover,modelName,RelayProblem} from '../adapters/relay.js'
import {audit,current,found,id,requireThat,revision,text,Refused,type Actor} from './common.js'
import {canSubmit} from './release.js'
import {localModelSelfUse} from './model-mode.js'

function guard(a:Actor,write=true){
  requireThat(a.superuser,403,'仅超级管理员可管理中转服务')
  if(write)requireThat(a.recent||localModelSelfUse(a.superuser),403,'请重新登录后管理中转服务')
}
const fields={model:z.string().trim().regex(modelName),fen:z.number().int().min(0).max(100000).default(0)}
// 每类能力独立校验选项。接入新能力时，服务、密钥、发现流程和版本管理均可复用。
const capability=z.strictObject({...fields,kind:modelKind,options:z.unknown()}).transform(m=>
  ({...m,options:modelOptions[m.kind].parse(m.options)}))
const connection=z.strictObject({id:id.optional(),revision:revision.optional(),base:text(512),
  key:z.string().trim().regex(/^[!-~]{8,1024}$/).optional()})
const service=connection.extend({name:text(48),models:z.array(capability).min(1).max(32)})
const projection=`SELECT m.code,c.kind,m.model_id AS model,m.estimate_fen AS fen,m.options
  FROM relay_models m JOIN model_catalog c USING(code) WHERE m.service_id=$1 ORDER BY m.code`

export async function services(q:Query,a:Actor){
  guard(a,false)
  const selfUse=localModelSelfUse(a.superuser)
  const rows=await q.rows(`SELECT s.id,s.name,s.base_url AS base,s.revision,s.protocol,
    (SELECT json_agg(json_build_object('code',m.code,'kind',c.kind,'model',m.model_id,'fen',m.estimate_fen,
      'options',m.options,'enabled',c.enabled,'preferred',c.preferred) ORDER BY m.code)
      FROM relay_models m JOIN model_catalog c USING(code) WHERE m.service_id=s.id) AS models
    FROM relay_services s ORDER BY s.name`)
  return {services:rows.map(row=>({...row,models:row.models?.map((model:{enabled:boolean})=>
    ({...model,enabled:selfUse||model.enabled}))})),available:relayAllowed(),selfUse}
}
async function existing(q:Query,b:{id?:string;revision?:number}){
  if(!b.id){requireThat(!b.revision);return}
  const row=found(await q.one('SELECT * FROM relay_services WHERE id=$1 FOR UPDATE',b.id))
  current(row.revision===b.revision)
  return row
}
function credentials(b:z.infer<typeof connection>,old:Awaited<ReturnType<typeof existing>>){
  const base=normalizeBase(b.base)
  requireThat(b.key||old?.base_url===base,400,'新增或变更中转地址时请重新输入 API Key')
  return {base,key:b.key??openKey(old!.id,base,old!.encrypted_key)}
}
export async function discoveryGrant(q:Query,a:Actor,body:unknown){
  guard(a)
  await canSubmit(q)
  requireThat(relayAllowed(),503,'当前环境已关闭中转调用')
  const b=connection.parse(body)
  const target=credentials(b,await existing(q,b))
  await audit(q,a,'relay.discover',b.id)
  return target
}
export async function listModels(target:Awaited<ReturnType<typeof discoveryGrant>>){
  try{return {models:await discover(target)}}
  catch(error){throw new Refused(502,error instanceof RelayProblem?error.message:'未能获取模型，请检查中转配置，或手填模型 ID。')}
}

// 修改目的地、凭据或模型参数都会生成新代号，不能沿用旧授权、旧请求或旧预算。
async function retire(q:Query,codes:string[]){
  if(!codes.length)return
  // 与 permitted 的共享锁配对。等待正在入队的请求提交后，再检查预留记录。
  await q.exec('SELECT code FROM model_catalog WHERE code=ANY($1) ORDER BY code FOR UPDATE',codes)
  requireThat(!await q.one("SELECT 1 FROM usage_ledger WHERE model=ANY($1) AND state='reserved' LIMIT 1",codes),
    409,'模型仍有排队或执行中的请求，请等任务结束后再修改')
  await q.exec('DELETE FROM model_catalog WHERE code=ANY($1)',codes)
  await q.exec(`UPDATE memberships SET models=ARRAY(SELECT name FROM unnest(models) name WHERE name<>ALL($1))
    WHERE models && $1::text[]`,codes)
}
export async function saveService(q:Query,a:Actor,body:unknown){
  guard(a)
  const b=service.parse(body)
  await q.exec('SELECT 1 FROM model_settings FOR UPDATE')
  const old=await existing(q,b)
  const {base,key}=credentials(b,old)
  requireThat(!await q.one('SELECT 1 FROM relay_services WHERE lower(name)=lower($1) AND id IS DISTINCT FROM $2',b.name,b.id),409,'服务名称已使用')
  requireThat(new Set(b.models.map(m=>m.kind+' '+m.model)).size===b.models.length,400,'同类模型 ID 不能重复')
  requireThat(![base,b.name,...b.models.map(m=>m.model)].some(v=>v.includes(key)),400,'请只在密钥栏填写 API Key')
  const serviceId=old?.id??(await q.one('SELECT uuidv7() AS id'))!.id
  const encrypted=b.key?seal(serviceId,base,key,!await q.one('SELECT 1 FROM relay_services LIMIT 1')):old!.encrypted_key
  const before=await q.rows(projection,serviceId)
  const additions=b.models.filter(m=>{
    if(b.key)return true
    const index=before.findIndex(prev=>prev.kind===m.kind&&prev.model===m.model&&prev.fen===m.fen&&isDeepStrictEqual(prev.options,m.options))
    if(index===-1)return true
    before.splice(index,1)
    return false
  })
  await retire(q,before.map(m=>m.code))
  if(old)await q.exec(`UPDATE relay_services SET name=$2,base_url=$3,encrypted_key=$4,revision=revision+1
    WHERE id=$1`,serviceId,b.name,base,encrypted)
  else await q.exec('INSERT INTO relay_services(id,name,base_url,encrypted_key) VALUES($1,$2,$3,$4)',serviceId,b.name,base,encrypted)
  for(const model of additions){
    await q.exec(`WITH added AS (
      INSERT INTO model_catalog(code,kind) VALUES ('relay-'||replace(uuidv7()::text,'-',''),$1) RETURNING code
    ) INSERT INTO relay_models(code,service_id,model_id,estimate_fen,options) SELECT code,$2,$3,$4,$5 FROM added`,
      model.kind,serviceId,model.model,model.fen,JSON.stringify(model.options))
  }
  await audit(q,a,old?'relay.update':'relay.create',serviceId)
  return {id:serviceId,created:additions.length}
}
export async function removeService(q:Query,a:Actor,body:unknown){
  guard(a)
  const b=z.strictObject({id,revision}).parse(body)
  await q.exec('SELECT 1 FROM model_settings FOR UPDATE')
  await existing(q,b)
  await retire(q,(await q.rows(projection,b.id)).map(m=>m.code))
  await q.exec('DELETE FROM relay_services WHERE id=$1',b.id)
  await audit(q,a,'relay.delete',b.id)
  return {deleted:true}
}

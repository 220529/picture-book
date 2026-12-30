import type {Query} from './db.js'
import type {Profile} from './models.js'
import {openKey,relayAllowed,type Connection} from './relay-credentials.js'
import {requireThat} from '../modules/common.js'

// 只在派发路径解密。凭据不属于可序列化的 Profile，目录和授权接口不会携带它。
const routes=new WeakMap<Profile,Connection & {model:string}>()
export const routeFor=(p:Profile)=>routes.get(p)
export async function relayProfiles(q:Query){
  return q.rows<Profile>(`SELECT m.code,c.kind,m.model_id AS version,m.estimate_fen AS fen,true AS remote,
      s.name||' · '||m.model_id AS label,m.options
    FROM relay_models m JOIN relay_services s ON s.id=m.service_id JOIN model_catalog c USING(code)
    ORDER BY s.name,m.model_id`)
}
export async function bindRelay(q:Query,code:string){
  requireThat(relayAllowed(),503,'当前环境已关闭中转调用')
  const row=await q.one(`SELECT m.code,c.kind,m.estimate_fen,m.model_id,m.options,s.id,s.base_url,s.encrypted_key,s.protocol
    FROM relay_models m JOIN relay_services s ON s.id=m.service_id JOIN model_catalog c USING(code)
    WHERE m.code=$1`,code)
  if(!row)return
  requireThat(row.protocol==='openai',400,'尚未支持此中转协议')
  const profile:Profile={code,kind:row.kind,version:row.model_id,fen:row.estimate_fen,remote:true,options:row.options}
  routes.set(profile,{base:row.base_url,key:openKey(row.id,row.base_url,row.encrypted_key),model:row.model_id})
  return profile
}

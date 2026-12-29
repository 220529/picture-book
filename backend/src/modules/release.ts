import type {Query} from '../adapters/db.js'
import {mirroredSnapshot} from '../adapters/backup.js'
import {requireThat} from './common.js'

export type Mode='readonly'|'paused'|'active'
export async function mode(q:Query):Promise<Mode>{
  const row=await q.one('SELECT mode FROM release_control FOR SHARE')
  return row?.mode??'readonly'
}
export async function canSubmit(q:Query){
  requireThat(await mode(q)==='active',503,'新任务和邀请已暂停，请等待恢复')
}
export async function copyReady(q:Query) {
  const latest=await q.one(`SELECT r.id,b.vault_id FROM backup_runs r CROSS JOIN backup_binding b
    WHERE r.result='ok' AND r.mirrored AND r.snapshot_at>now()-interval '24 hours'
    ORDER BY r.snapshot_at DESC LIMIT 1`)
  if(!latest?.vault_id)return false
  try{return mirroredSnapshot(latest.vault_id,latest.id)}
  catch{return false}
}

export async function setMode(q:Query,next:Mode){
  const row=await q.one('SELECT mode FROM release_control FOR UPDATE')
  if(!row)throw Error('缺少放行记录')
  if(next==='active'&&process.env.PB_STAGE==='isolated'){
    if(!await copyReady(q))throw Error('需要 24 小时内的独立恢复点')
  }
  await q.exec('UPDATE release_control SET mode=$1,changed_at=clock_timestamp()',next)
}

export function readonlyAllowed(method:string,path:string){
  return method==='GET'||method==='HEAD'||(method==='POST'&&['/api/login','/api/logout'].includes(path))
}

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Query } from '../adapters/db.js'
import { audit,current,found,id,revision,type Actor } from './common.js'
import { own } from './works.js'
import { checkQueue } from './queue.js'

export async function requestExport(q:Query,a:Actor,input:unknown) {
  const b=z.strictObject({work:id,revision,format:z.enum(['book','images']).default('book')}).parse(input)
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  const work=await own(q,a,b.work)
  current(work.confirmed && work.revision===b.revision)
  const old=await q.one(`SELECT id FROM exports WHERE work_id=$1 AND revision=$2 AND state<>'cancelled'
    AND expires_at>now() AND format=$3 LIMIT 1`,work.id,b.revision,b.format)
  if(old)return {id:old.id}
  await checkQueue(q,a.library,1)
  const key=randomUUID()
  await q.exec(`INSERT INTO exports(id,library_id,actor_id,work_id,title,revision,state,format)
    VALUES($1,$2,$3,$4,$5,$6,'queued',$7)`,key,a.library,a.user,work.id,work.title,b.revision,b.format)
  await q.exec(`INSERT INTO export_pages(work_id,export_id,num,body,reading_id)
    SELECT work_id,$1,num,body,reading_id FROM pages WHERE work_id=$2`,key,work.id)
  await audit(q,a,'export.request',key)
  return {id:key}
}
export async function delivery(q:Query,a:Actor,key:string,download=false) {
  const row=found(await q.one(`SELECT e.id,e.state,e.expires_at,r.checksum,r.bytes,
    CASE WHEN e.state='queued' AND d.pause='worker' THEN 'worker'
      WHEN e.state='queued' THEN coalesce(d.disk_issue,e.failure_kind) END AS waiting,
    CASE WHEN e.state='queued' AND e.failure_kind IS NOT NULL THEN e.retry_at END AS retry_at
    FROM exports e CROSS JOIN dispatch_status d
    LEFT JOIN assets r ON e.id=r.id AND e.work_id=r.work_id AND r.purpose='export'
    WHERE e.id=$1 AND e.actor_id=$2 AND e.library_id=$3 AND expires_at>now() FOR SHARE OF e`,
    id.parse(key),a.user,a.library))
  if(download) {
    current(row.state==='done' && row.checksum)
    await audit(q,a,'export.download',key)
  }
  return row
}

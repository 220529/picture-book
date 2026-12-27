import {audit,conflict,found,id,type Actor,type Query} from './domain.ts'
import {release} from './books.ts'
import {uuid} from './security.mjs'

type Delivery={id:string,state:string,release_id:string,expires_at:number}
export async function requestExport(q:Query,a:Actor,key:string) {
  await release(q,a,id(key),true)
  const now=Date.now()
  const row=found(await q.get<Delivery>(`INSERT INTO exports VALUES($1,$2,$3,$4,'queued',NULL,NULL,$5)
    ON CONFLICT(library_id,actor_id,release_id) DO UPDATE SET
      id=CASE WHEN exports.expires_at<=$6 OR exports.state='failed' THEN excluded.id ELSE exports.id END,
      expires_at=CASE WHEN exports.expires_at<=$6 OR exports.state='failed' THEN excluded.expires_at ELSE exports.expires_at END,
      state=CASE WHEN exports.expires_at<=$6 OR exports.state='failed' THEN 'queued' ELSE exports.state END
    RETURNING id,state,expires_at`,uuid(),a.library,a.user,key,now+86400000,now))
  await audit(q,a,'export.request',row.id)
  return row
}
export async function delivery(q:Query,a:Actor,key:string,download=false) {
  const row=found(await q.get<Delivery>(`SELECT id,state,release_id,expires_at FROM exports
    WHERE library_id=$1 AND actor_id=$2 AND id=$3 AND expires_at>$4`,a.library,a.user,id(key),Date.now()))
  await release(q,a,row.release_id,true)
  if(download) {
    conflict(row.state==='done')
    await audit(q,a,'export.download',key)
  }
  return row
}
export async function claimExport(q:Query) {
  await q.get('SELECT id FROM dispatch_slot WHERE id=1 FOR UPDATE')
  if(await q.get("SELECT id FROM job_items WHERE state IN ('sending','uploading')")) return
  const now=Date.now()
  if(await q.get("SELECT id FROM exports WHERE state='packing' AND lease_until>$1",now)) return
  const item=await q.get<Delivery & {title:string,library_id:string}>(`SELECT x.id,x.library_id,x.release_id,d.title FROM exports x
    JOIN accounts a ON a.id=x.actor_id JOIN memberships m ON m.library_id=x.library_id AND m.user_id=a.id
    JOIN releases r ON r.id=x.release_id JOIN editions e ON e.id=r.edition_id JOIN works w ON w.id=e.work_id
    JOIN drafts d ON d.edition_id=e.id AND d.revision=r.revision
    WHERE x.expires_at>$1 AND (x.state='queued' OR (x.state='packing' AND x.lease_until<=$1))
    AND w.deleted_at IS NULL AND a.disabled_at IS NULL AND (m.role='admin' OR (m.role='creator' AND a.id=w.owner_id))
    ORDER BY x.expires_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED`,now)
  if(!item) return
  const lease=uuid()
  await q.exec("UPDATE exports SET state='packing',lease_id=$1,lease_until=$2 WHERE id=$3",lease,now+600000,item.id)
  const pages=await q.rows<{body:string,num:number,asset_id:string}>('SELECT body,num,asset_id FROM release_pages WHERE library_id=$1 AND release_id=$2 ORDER BY num',item.library_id,item.release_id)
  return {...item,pages,lease}
}

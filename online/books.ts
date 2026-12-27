import {audit,conflict,creator,ensure,found,id,input,number,text,type Actor,type Query,type Input} from './domain.ts'
import {uuid} from './security.mjs'

type Scene={text:string,prompt:string}
type Draft={last_job:string|null,id:string,owner_id:string,work_id:string,title:string,style:string,scenes:Scene[],revision:number}
type Release={id:string,owner_id:string,title:string,style:string,revision:number,edition_id:string}
export const editable=` FROM editions e JOIN works w ON w.id=e.work_id AND w.library_id=e.library_id
  JOIN drafts d ON d.library_id=e.library_id AND d.edition_id=e.id AND d.revision=e.revision
  WHERE e.library_id=$1 AND w.deleted_at IS NULL AND (w.owner_id=$2 OR $3='admin')`
const readable=` FROM releases r JOIN editions e ON e.id=r.edition_id AND e.library_id=r.library_id
  JOIN works w ON w.id=e.work_id AND w.library_id=e.library_id
  JOIN drafts d ON d.edition_id=e.id AND d.library_id=e.library_id AND d.revision=r.revision
  WHERE r.library_id=$1 AND w.deleted_at IS NULL AND
  (($3='admin' OR ($3='creator' AND w.owner_id=$2)) OR EXISTS (
    SELECT 1 FROM reading_grants g WHERE g.library_id=r.library_id AND g.release_id=r.id
    AND g.user_id=$2 AND g.revoked_at IS NULL))`

export async function shelf(q:Query,a:Actor) {
  if(a.role==='admin') await audit(q,a,'library.list')
  const drafts=a.role==='reader'?[]:await q.rows(`SELECT e.id,e.revision,d.title,d.style,e.updated_at,
    (SELECT id FROM jobs WHERE edition_id=e.id AND state IN ('active','review')) AS job`+editable+
    ' ORDER BY e.updated_at DESC LIMIT 100',a.library,a.user,a.role)
  const releases=await q.rows(`SELECT r.id,r.created_at,d.title,d.style,r.revision,
    (w.owner_id=$2 AND $3='creator' OR $3='admin') AS manage`+readable+' ORDER BY r.created_at DESC LIMIT 100',a.library,a.user,a.role)
  return {drafts,releases}
}
export async function draft(q:Query,a:Actor,edition:string,lock=false) {
  creator(a)
  const row=found(await q.get<Draft>('SELECT e.id,e.last_job,w.owner_id,w.id AS work_id,d.title,d.style,d.scenes,e.revision'+
    editable+' AND e.id=$4'+(lock?' FOR UPDATE OF e':''),a.library,a.user,a.role,id(edition)))
  if(row.owner_id!==a.user) await audit(q,a,'draft.access',edition)
  return row
}
async function pictures(q:Query,library:string,edition:string) {
  return q.rows<{num:number,asset_id:string}>('SELECT num,asset_id FROM pages WHERE library_id=$1 AND edition_id=$2 ORDER BY num',library,edition)
}
export async function detail(q:Query,a:Actor,edition:string) {
  const d=await draft(q,a,edition,true)
  const pages=await pictures(q,a.library,d.id)
  const job=await q.get<{id:string}>("SELECT id FROM jobs WHERE edition_id=$1 AND state IN ('active','review')",edition)
  return {id:d.id,title:d.title,style:d.style,scenes:d.scenes,revision:d.revision,pages,after:d.last_job,job:job?.id??null}
}
export async function save(q:Query,a:Actor,b:Input,edition?:string) {
  creator(a)
  const title=text(b.title,120),style=text(b.style,200)
  ensure(Array.isArray(b.scenes)&&b.scenes.length>0&&b.scenes.length<=48,400,'每版需要 1～48 页。')
  const scenes=b.scenes.map(raw=>{
    const page=input(raw)
    return {text:text(page.text,1500),prompt:text(page.prompt,2000)}
  })
  const key=edition?id(edition):uuid()
  let revision=1
  if(edition) {
    const current=await draft(q,a,key,true)
    conflict(number(b.revision)===current.revision)
    conflict(!await q.get("SELECT id FROM jobs WHERE edition_id=$1 AND state IN ('active','review')",key))
    for(const page of await pictures(q,a.library,key)) {
      const old=current.scenes[page.num-1],next=scenes[page.num-1]
      if(current.style!==style || !next || next.text!==old?.text || next.prompt!==old.prompt)
        await q.exec('DELETE FROM pages WHERE edition_id=$1 AND num=$2',key,page.num)
    }
    revision=current.revision+1
    await q.exec('UPDATE editions SET revision=$1,updated_at=$2 WHERE id=$3',revision,Date.now(),key)
  } else {
    const work=b.from?(await draft(q,a,id(b.from))).work_id:uuid()
    if(!b.from) await q.exec('INSERT INTO works(id,library_id,owner_id) VALUES ($1,$2,$3)',work,a.library,a.user)
    await q.exec('INSERT INTO editions VALUES ($1,$2,$3,$4,$5)',key,a.library,work,revision,Date.now())
  }
  await q.exec('INSERT INTO drafts VALUES ($1,$2,$3,$4,$5,$6)',a.library,key,revision,title,style,JSON.stringify(scenes))
  return {id:key,revision}
}

export async function publish(q:Query,a:Actor,edition:string,b:Input) {
  const d=await draft(q,a,edition,true)
  conflict(number(b.revision)===d.revision)
  const pages=await pictures(q,a.library,d.id)
  conflict(!await q.get("SELECT id FROM jobs WHERE edition_id=$1 AND state IN ('active','review')",edition))
  // 明确确认当前看到的图片，避免重画完成后意外发布另一张。
  const seen=b.assets
  conflict(pages.length===d.scenes.length && Array.isArray(seen) && seen.length===pages.length &&
    pages.every((p,i)=>p.num===i+1 && seen[i]===p.asset_id))
  const release=uuid()
  await q.exec('INSERT INTO releases VALUES ($1,$2,$3,$4,$5)',release,a.library,edition,d.revision,Date.now())
  for(const p of pages) await q.exec('INSERT INTO release_pages VALUES ($1,$2,$3,$4,$5,$6)',
    a.library,edition,release,p.num,d.scenes[p.num-1]!.text,p.asset_id)
  await audit(q,a,'release.publish',release)
  return {id:release}
}
export async function release(q:Query,a:Actor,key:string,manage=false) {
  if(manage) creator(a)
  const row=found(await q.get<Release>(`SELECT r.id,w.owner_id,r.edition_id,d.title,d.style,r.revision`+
    readable+' AND r.id=$4',a.library,a.user,a.role,id(key)))
  if(manage) ensure(row.owner_id===a.user || a.role==='admin',404,'未找到成品。')
  if(a.role==='admin'&&row.owner_id!==a.user) await audit(q,a,'release.access',key)
  return row
}
export async function read(q:Query,a:Actor,key:string) {
  const r=await release(q,a,key)
  const progress=await q.get('SELECT num,revision FROM reading_progress WHERE library_id=$1 AND user_id=$2 AND release_id=$3',a.library,a.user,key)
  const pages=await q.rows('SELECT num,body FROM release_pages WHERE library_id=$1 AND release_id=$2 ORDER BY num',a.library,key)
  return {id:key,title:r.title,style:r.style,pages,progress:progress??{num:1,revision:0}}
}
export async function progress(q:Query,a:Actor,key:string,b:Input) {
  await release(q,a,key)
  const num=number(b.num,48),revision=b.revision===0?0:number(b.revision)
  found(await q.get('SELECT num FROM release_pages WHERE library_id=$1 AND release_id=$2 AND num=$3',a.library,key,num))
  const updated=revision===0?
    await q.exec('INSERT INTO reading_progress VALUES ($1,$2,$3,$4,1) ON CONFLICT DO NOTHING',a.library,a.user,key,num):
    await q.exec(`UPDATE reading_progress SET num=$4,revision=revision+1
      WHERE library_id=$1 AND user_id=$2 AND release_id=$3 AND revision=$5`,a.library,a.user,key,num,revision)
  conflict(updated)
  return {num,revision:revision+1}
}
export async function grant(q:Query,a:Actor,key:string,b:Input) {
  await release(q,a,key,true)
  const recipient=found(await q.get<{id:string}>(`SELECT a.id FROM accounts a JOIN memberships m ON m.user_id=a.id
    WHERE m.library_id=$1 AND a.login=$2 AND a.disabled_at IS NULL AND a.password_hash IS NOT NULL`,a.library,text(b.login,40).toLowerCase()))
  ensure(recipient.id!==a.user && typeof b.revoke==='boolean')
  if(b.revoke) {
    found(await q.get(`UPDATE reading_grants SET revoked_at=$4 WHERE library_id=$1 AND user_id=$2
      AND release_id=$3 AND revoked_at IS NULL RETURNING release_id`,a.library,recipient.id,key,Date.now()))
  } else {
    await q.exec(`INSERT INTO reading_grants VALUES($1,$2,$3,NULL)
      ON CONFLICT(library_id,user_id,release_id) DO UPDATE SET revoked_at=NULL`,a.library,recipient.id,key)
  }
  await audit(q,a,b.revoke?'grant.revoke':'grant.issue',key)
  return {ok:true}
}
export async function image(q:Query,a:Actor,key:string,n:string,published:boolean) {
  ensure(/^[1-9]\d?$/.test(n))
  if(published) await release(q,a,key)
  else await draft(q,a,key)
  const source=published?'release_pages WHERE release_id':'pages WHERE edition_id'
  const row=found(await q.get<{asset_id:string}>('SELECT asset_id FROM '+source+'=$1 AND library_id=$2 AND num=$3',key,a.library,number(Number(n),48)))
  return 'reading/'+row.asset_id+'.webp'
}

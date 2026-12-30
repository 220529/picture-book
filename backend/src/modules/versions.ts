import {z} from 'zod'
import type {Query} from '../adapters/db.js'
import {audit,current,found,id,revision,type Actor} from './common.js'
import {own,idle,prune} from './works.js'

// 每批重画只在第一次替换旧图前留档。只引用现有文件，重复快照不复制图片。
export async function snapshot(q:Query,key:string,reason:string,job?:string){
  const added=await q.exec(`INSERT INTO book_versions(work_id,reason,job_id,snapshot)
    SELECT w.id,$2,$3,jsonb_build_object('title',w.title,'revision',w.revision,
      'style',b.style,'story',b.story,'characters',b.characters,'frame',b.frame,
      'options',b.options,'portrait',b.portrait,'image_model',b.image_model,
      'pages',(SELECT jsonb_agg(p ORDER BY p.num) FROM pages p WHERE p.work_id=w.id))
    FROM works w JOIN picture_books b ON b.work_id=w.id WHERE w.id=$1
    ON CONFLICT (work_id,job_id) DO NOTHING`,key,reason,job)
  if(added)await q.exec(`DELETE FROM book_versions WHERE id IN
    (SELECT id FROM book_versions WHERE work_id=$1 ORDER BY created_at DESC,id DESC OFFSET 5)`,key)
}

export async function history(q:Query,a:Actor,key:string){
  const row=await own(q,a,key)
  const versions=await q.rows(`SELECT id,reason,created_at,snapshot-'portrait' AS content FROM book_versions
    WHERE work_id=$1 ORDER BY created_at DESC,id DESC`,row.id)
  const drawings=await q.rows(`SELECT d.num,d.reading_id,d.created_at,d.params,u.state,u.actual_fen,u.total_tokens
    FROM drawing_records d LEFT JOIN usage_ledger u ON u.attempt_id=d.attempt_id AND u.actor_id=$2 AND u.library_id=$3
    WHERE d.work_id=$1 ORDER BY d.created_at DESC LIMIT 100`,row.id,a.user,a.library)
  return {versions,drawings,revision:row.revision}
}

export async function historicalImage(q:Query,a:Actor,key:string,asset:string){
  const row=await own(q,a,key)
  return found(await q.one(`SELECT r.id,r.checksum,r.bytes FROM assets r WHERE r.work_id=$1 AND r.id=$2
    AND r.purpose='reading' AND EXISTS (SELECT 1 FROM book_versions v,jsonb_array_elements(v.snapshot->'pages') p
      WHERE v.work_id=r.work_id AND p->>'reading_id'=r.id::text)`,row.id,id.parse(asset)))
}

export async function restore(q:Query,a:Actor,key:string,input:unknown){
  const b=z.strictObject({revision,version:id,page:z.number().int().min(1).max(48).optional(),
    images:z.array(id.nullable()).min(1).max(48)}).parse(input)
  const row=await own(q,a,key)
  current(row.revision===b.revision)
  await idle(q,row.id)
  const pages=await q.rows('SELECT num,reading_id FROM pages WHERE work_id=$1 ORDER BY num',row.id)
  current(pages.length===b.images.length&&pages.every((p,i)=>p.reading_id===b.images[i]))
  const v=found(await q.one('SELECT snapshot FROM book_versions WHERE work_id=$1 AND id=$2',row.id,b.version)).snapshot
  await snapshot(q,row.id,'回退前')
  if(b.page){
    const previous=found(pages[b.page-1]),image=v.pages[b.page-1]?.reading_id
    current(image&&!pages.some(p=>p.reading_id===image))
    await q.exec('UPDATE pages SET reading_id=$3 WHERE work_id=$1 AND num=$2',row.id,b.page,image)
    await q.exec(`UPDATE picture_books SET options=options-'reference'
      WHERE work_id=$1 AND options->>'reference'=$2`,row.id,previous.reading_id)
    await q.exec('DELETE FROM page_trials WHERE work_id=$1 AND num=$2',row.id,b.page)
  }else{
    await q.exec('DELETE FROM pages WHERE work_id=$1',row.id)
    await q.exec(`INSERT INTO pages SELECT * FROM jsonb_populate_recordset(NULL::pages,$1)`,JSON.stringify(v.pages))
    // 保持当下制作阶段，已出版绘本不会因恢复旧分镜退回书稿列表。
    await q.exec(`UPDATE picture_books SET story=$2,style=$3,characters=$4,frame=$5,image_model=$6,
      portrait=$7,options=($8::jsonb-'manuscript')||
      CASE WHEN options->>'manuscript'='true' THEN '{"manuscript":true}'::jsonb ELSE '{}'::jsonb END,
      reading_page=least(coalesce(reading_page,1),$9) WHERE work_id=$1`,
      row.id,v.story,v.style,v.characters,v.frame,v.image_model,v.portrait,JSON.stringify(v.options),v.pages.length)
  }
  await q.exec(`UPDATE works SET title=$2,revision=revision+1,updated_at=now(),confirmed=false,sample=false
    WHERE id=$1`,row.id,b.page?row.title:v.title)
  await prune(q,row.id)
  await audit(q,a,'book.restore',row.id)
  return {revision:row.revision+1}
}

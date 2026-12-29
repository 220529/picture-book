import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hash,type Query } from '../adapters/db.js'
import { audit,current,found,id,revision,type Actor } from './common.js'
import { idle } from './works.js'
import { checkQueue } from './queue.js'

const copy=z.strictObject({operation:id,revision,page:z.number().int().min(1).max(48),source:id,reading:id})

// 只接受本人另一作品当前页的阅读图编号。原图地址由数据库关联解析。
export async function copySource(q:Query,library:string,owner:string,reading:string) {
  return q.one(`SELECT p.work_id,r.id,r.bytes,r.checksum,r.thumbnail,o.id AS original_id,
    o.bytes AS original_bytes,o.checksum AS original_checksum
    FROM pages p JOIN works w ON w.id=p.work_id JOIN assets r ON r.id=p.reading_id
    LEFT JOIN assets o ON o.id=r.original_id
    WHERE w.library_id=$1 AND w.owner_id=$2 AND p.reading_id=$3 FOR SHARE OF w`,library,owner,reading)
}

export async function copyImage(q:Query,a:Actor,key:string,input:unknown) {
  const b=copy.parse(input),target=id.parse(key)
  current(target!==b.source)
  const fingerprint=hash(JSON.stringify(['copy',target,b.revision,b.page,b.source,b.reading]))
  // 与绘制共用同一操作号空间，先锁书库，再查重，覆盖两对不同作品同时提交的情况。
  await q.exec('SELECT 1 FROM libraries WHERE id=$1 FOR UPDATE',a.library)
  // 两件作品按固定顺序加锁，使双方互相复制时也能安全提交。
  const works=await q.rows(`SELECT id,revision FROM works WHERE library_id=$1 AND owner_id=$2
    AND id IN ($3,$4) ORDER BY id FOR UPDATE`,a.library,a.user,target,b.source)
  const work=found(works.find(w=>w.id===target))
  const seen=await q.one('SELECT id,fingerprint FROM jobs WHERE library_id=$1 AND actor_id=$2 AND operation_id=$3',
    a.library,a.user,b.operation)
  if(seen) {
    current(seen.fingerprint===fingerprint)
    return {id:seen.id}
  }
  found(works.find(w=>w.id===b.source))
  const source=found(await copySource(q,a.library,a.user,b.reading))
  current(source.work_id===b.source && work.revision===b.revision)
  await idle(q,target)
  current(await q.one('SELECT 1 FROM pages WHERE work_id=$1 AND num=$2 AND reading_id IS NULL',target,b.page))
  await checkQueue(q,a.library,1)
  const job=randomUUID()
  await q.exec(`INSERT INTO jobs(id,library_id,actor_id,work_id,operation_id,fingerprint,revision,model,state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'copy','active')`,job,a.library,a.user,target,b.operation,fingerprint,b.revision)
  await q.exec(`INSERT INTO job_items(id,library_id,actor_id,job_id,num,state,copy_from,original_id)
    VALUES ($1,$2,$3,$4,$5,'queued',$6,$7)`,randomUUID(),a.library,a.user,job,b.page,b.reading,
    source.original_id?randomUUID():null)
  await audit(q,a,'image.copy',job)
  return {id:job}
}

import { Readable } from 'node:stream'
import { strToU8,Zip,ZipPassThrough } from 'fflate'
import type { Database,Query } from '../adapters/db.js'
import { purgeWork } from '../adapters/backup.js'
import { archiveLimit,imageLimit,type FileStore,type StoredFile } from '../adapters/storage.js'
import { prune } from '../modules/works.js'
import { diskReserve } from '../modules/queue.js'

type Page={num:number;body:string;reading_id:string;checksum:string;bytes:number}
type Task={id:string;work_id:string;actor_id:string;library_id:string;title:string;format:string}
type Manifest={title:string;pages:{body:string;image:string}[]}

function offlineBook({title,pages}:Manifest){
  const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const chapters=pages.map((page,i)=>{
    const before=i>0?'<a href="#p'+i+'">上一页</a>':''
    const after=i+1<pages.length?'<a href="#p'+(i+2)+'">下一页</a>':''
    return '<article id="p'+(i+1)+'"><img loading="lazy" alt="第 '+(i+1)+' 页" src="'+page.image+'">'+
      '<p>'+escape(page.body)+'</p><nav>'+before+'<span>'+(i+1)+' / '+pages.length+'</span>'+after+'</nav></article>'
  })
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'">
<title>${escape(title)}</title><style>
body{margin:auto;max-width:900px;padding:4vw;background:#faf8f0;color:#193e35;overflow-wrap:anywhere}
article{min-height:100vh;box-sizing:border-box;padding:4vh 0;text-align:center}
img{max-width:100%;max-height:65vh}p{white-space:pre-wrap;font:clamp(20px,3vw,30px)/1.8 serif}
nav{display:flex;justify-content:center;gap:2rem}a{color:#206653}
</style></head><body><h1>${escape(title)}</h1>${chapters.join('')}</body></html>`
}

// ZipPassThrough 同步输出。每次只收集本次 push 产生的片段，等待下游消费后再读取下一块。
async function* archive(files:FileStore,title:string,pages:Page[],format:string) {
  const chunks:Uint8Array[]=[]
  const zip=new Zip((error,data)=>{
    if(error)throw error
    chunks.push(data)
  })
  const manifest:Manifest={title,pages:[]}
  for(const page of pages) {
    const image='pages/'+page.num+'.png'
    const entry=new ZipPassThrough(image)
    zip.add(entry)
    const source=await files.getStream(page.reading_id,page.checksum,imageLimit)
    for await(const chunk of source) {
      entry.push(chunk)
      yield* chunks.splice(0)
    }
    entry.push(new Uint8Array(),true)
    yield* chunks.splice(0)
    if(entry.size!==page.bytes)throw Error('导出页大小异常')
    manifest.pages.push({body:page.body,image})
  }
  if(format==='images'){
    zip.end()
    yield* chunks
    return
  }
  const index=new ZipPassThrough('book.json')
  zip.add(index)
  index.push(strToU8(JSON.stringify(manifest)),true)
  const reader=new ZipPassThrough('index.html')
  zip.add(reader)
  reader.push(strToU8(offlineBook(manifest)),true)
  zip.end()
  yield* chunks
}

async function lockExport(q:Query,task:Task) {
  const member=await q.one(`SELECT 1 FROM memberships WHERE library_id=$1 AND user_id=$2
    AND NOT disabled FOR SHARE`,task.library_id,task.actor_id)
  const work=await q.one('SELECT 1 FROM works WHERE id=$1 AND owner_id=$2 FOR UPDATE',task.work_id,task.actor_id)
  if(!work)return
  const row=await q.one(`SELECT expires_at>clock_timestamp() AS live FROM exports
    WHERE id=$1 AND state='queued' FOR UPDATE`,task.id)
  if(!row)return
  if(row.live&&member)return true
  await q.exec(`INSERT INTO pending_cleanup(asset_id,work_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
    task.id,task.work_id)
  await finishExport(q,task)
}

async function finishExport(q:Query,task:Task,file?:StoredFile) {
  if(file)await q.exec("INSERT INTO assets VALUES ($1,$2,'export',$3,$4)",task.id,task.work_id,file.checksum,file.bytes)
  await q.exec('UPDATE exports SET state=$1 WHERE id=$2',file?'done':'cancelled',task.id)
  await q.exec('DELETE FROM export_pages WHERE export_id=$1',task.id)
  await prune(q,task.work_id)
}

export async function pack(db:Database,files:FileStore,signal:AbortSignal,free:number) {
  const input=await db.tx(async q=>{
    const task=await q.one<Task>(`SELECT * FROM exports WHERE state='queued' AND expires_at>now() AND retry_at<=now()
      ORDER BY retry_at,expires_at LIMIT 1`)
    if(!task||!await lockExport(q,task))return
    const pages=await q.rows<Page>(`SELECT p.num,p.body,p.reading_id,r.checksum,r.bytes
      FROM export_pages p JOIN assets r ON p.reading_id=r.id WHERE p.export_id=$1 ORDER BY p.num`,task.id)
    return {task,pages}
  })
  if(!input)return false
  const {task,pages}=input
  const expectedBytes=pages.reduce((sum,page)=>sum+page.bytes,1024*1024)
  if(free<diskReserve+expectedBytes) {
    await db.tx(q=>q.exec(`UPDATE exports SET retry_at=now()+interval '5 seconds',failure_kind='disk'
      WHERE id=$1 AND state='queued'`,task.id))
    return true
  }
  try {
    if(!pages.length||pages.some(p=>p.bytes>imageLimit))throw Error('导出页规格异常')
    const source=Readable.from(archive(files,task.title,pages,task.format),{objectMode:false})
    const result=await files.putStream(task.id,source,archiveLimit,signal)
    signal.throwIfAborted()
    await db.tx(async q=>{
      if(await lockExport(q,task))await finishExport(q,task,result)
    })
  } catch(error) {
    await db.tx(q=>q.exec(`UPDATE exports SET retry_at=now()+retry_delay(failures),
      failures=failures+1,failure_kind='storage'
      WHERE id=$1 AND state='queued'`,task.id))
    throw error
  }
  return true
}

async function expire(q:Query) {
  const expired=await q.one('SELECT id,work_id FROM exports WHERE expires_at<=now() LIMIT 1')
  if(!expired)return false
  if(!await q.one('SELECT 1 FROM works WHERE id=$1 FOR UPDATE',expired.work_id))return false
  await q.exec('DELETE FROM exports WHERE id=$1',expired.id)
  await q.exec("DELETE FROM assets WHERE id=$1 AND purpose='export'",expired.id)
  await q.exec(`INSERT INTO pending_cleanup(asset_id,work_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
    expired.id,expired.work_id)
  await prune(q,expired.work_id)
  return true
}

export async function clean(db:Database,files:FileStore,staging:FileStore) {
  const row=await db.tx(q=>q.one(`SELECT asset_id,staged,backup,work_id,cleanup_id,first_deleted_at,
    (SELECT vault_id FROM backup_binding) AS vault_id FROM pending_cleanup WHERE retry_at<=now()
    ORDER BY retry_at LIMIT 1`))
  if(!row)return db.tx(expire)
  const store=row.staged?staging:files
  try {
    if(row.backup)purgeWork(row.vault_id,row.work_id,row.cleanup_id)
    else await store.delete(row.asset_id)
  } catch(error) {
    await db.tx(q=>q.exec(`UPDATE pending_cleanup SET retry_at=now()+retry_delay(failures),
      failures=failures+1 WHERE asset_id=$1`,row.asset_id))
    throw error
  }
  if(!row.backup&&store.deletionCheckSeconds&&!row.first_deleted_at){
    await db.tx(q=>q.exec(`UPDATE pending_cleanup SET first_deleted_at=now(),retry_at=now()+make_interval(secs=>$2)
      WHERE asset_id=$1`,row.asset_id,store.deletionCheckSeconds))
  }else await db.tx(q=>q.exec('DELETE FROM pending_cleanup WHERE asset_id=$1',row.asset_id))
  return true
}

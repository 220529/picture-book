import { z } from 'zod'
import {open} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import { BackupVault,replicaDirectory } from '../adapters/backup.js'
import { hash,type Database,type Query } from '../adapters/db.js'
import { imageLimit,type FileStore,type LocalFiles } from '../adapters/storage.js'
import {decodeReading,thumbnail} from '../adapters/png.js'
import { audit,id } from './common.js'
import { restoredPassword } from './identity.js'

const image=z.object({
  id,work_id:id,purpose:z.enum(['original','reading']),original_id:id.nullable(),
  bytes:z.number().int().min(1).max(imageLimit),checksum:z.string().regex(/^[a-f0-9]{64}$/)
})
const book=z.object({
  work:z.object({id,owner_id:id,library_id:id,confirmed:z.boolean()}).passthrough(),
  settings:z.object({work_id:id,style:z.string(),frame:z.enum(['portrait','landscape','square']).nullish()}).passthrough(),
  pages:z.array(z.object({work_id:id,num:z.number().int(),reading_id:id.nullable()}).passthrough()).min(1).max(48),
  images:z.array(image).max(6*96),
  versions:z.array(z.object({work_id:id,snapshot:z.object({
    pages:z.array(z.object({work_id:id,num:z.number().int(),reading_id:id.nullable()}).passthrough()).min(1).max(48)
  }).passthrough()}).passthrough()).max(5).default([]),
  drawings:z.array(z.object({work_id:id,attempt_id:id}).passthrough()).default([])
})
const rows=z.array(z.record(z.string(),z.unknown()))
const catalog=z.object({
  version:z.literal(1),at:z.string(),works:z.array(id),accounts:rows,libraries:rows,memberships:rows,
  ledger:rows,audit:rows
})
type Book=z.infer<typeof book>
type Catalog=z.infer<typeof catalog>

function verifyBook(input:unknown,work:string) {
  const data=book.parse(input)
  if(data.work.id!==work||data.settings.work_id!==work)throw Error('备份作品编号不一致')
  const images=new Map(data.images.map(asset=>[asset.id,asset]))
  const used=new Set<string>()
  if([...data.versions,...data.drawings].some(row=>row.work_id!==work))throw Error('历史记录归属错误')
  for(const pages of [data.pages,...data.versions.map(v=>v.snapshot.pages)])for(const [index,page] of pages.entries()) {
    if(page.num!==index+1||page.work_id!==work)throw Error('备份页序或归属错误')
    if(!page.reading_id) {
      if(pages===data.pages&&data.work.confirmed)throw Error('成品缺少阅读图')
      continue
    }
    const reading=images.get(page.reading_id)
    if(reading?.purpose!=='reading'||reading.work_id!==work)throw Error('阅读图清单错误')
    used.add(reading.id)
    if(reading.original_id) {
      const original=images.get(reading.original_id)
      if(original?.purpose!=='original'||original.work_id!==work)throw Error('原图清单错误')
      used.add(original.id)
    }
  }
  if(used.size!==data.images.length)throw Error('图片清单存在多余条目')
  return data
}

function verifyImage(asset:z.infer<typeof image>,data:Buffer) {
  if(data.length!==asset.bytes||hash(data)!==asset.checksum)throw Error('图片长度或摘要不一致')
}

// 一致性快照只读取结构化数据。持有 Worker 执行名额期间，无引用的旧文件也不会被清理。
async function capture(q:Query) {
  await q.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const at=(await q.one('SELECT now() AS at'))!.at.toISOString()
  const accounts=await q.rows('SELECT id,login,password_hash,manages_models FROM accounts')
  if(!accounts.length)throw Error('拒绝用空库生成备份')
  const libraries=await q.rows('SELECT * FROM libraries')
  const memberships=await q.rows('SELECT * FROM memberships')
  const ledger=await q.rows(`SELECT attempt_id,library_id,actor_id,usage_day::text,state,kind,
    model,model_version,estimate_fen,actual_fen,total_tokens,sent_at::text,operation_id,fingerprint FROM usage_ledger`)
  const audit=await q.rows(`SELECT id::text,library_id,actor_id,action,target_id,occurred_at::text FROM audit_events`)
  const works=await q.rows(`SELECT to_jsonb(w) AS work,to_jsonb(b) AS settings,
    (SELECT jsonb_agg(p ORDER BY p.num) FROM pages p WHERE p.work_id=w.id) AS pages,
    COALESCE((SELECT jsonb_agg(v) FROM book_versions v WHERE v.work_id=w.id),'[]') AS versions,
    COALESCE((SELECT jsonb_agg(d) FROM drawing_records d WHERE d.work_id=w.id),'[]') AS drawings,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'work_id',a.work_id,'purpose',a.purpose,
      'original_id',a.original_id,'bytes',a.bytes,'checksum',a.checksum) ORDER BY a.purpose,a.id)
      FROM assets a WHERE a.work_id=w.id AND EXISTS (
        SELECT 1 FROM assets r WHERE r.work_id=w.id AND a.id IN (r.id,r.original_id)
        AND (EXISTS (SELECT 1 FROM pages p WHERE p.work_id=w.id AND p.reading_id=r.id)
          OR EXISTS (SELECT 1 FROM book_versions v,jsonb_array_elements(v.snapshot->'pages') p
            WHERE v.work_id=w.id AND p->>'reading_id'=r.id::text)))), '[]') AS images
    FROM works w LEFT JOIN picture_books b ON b.work_id=w.id ORDER BY w.id`)
  const books=works.map(row=>verifyBook(row,row.work.id))
  const index=catalog.parse({version:1,at,accounts,libraries,memberships,ledger,audit,works:books.map(b=>b.work.id)})
  return {index,books}
}

async function bind(db:Database,password:string) {
  const binding=await db.tx(q=>q.one('SELECT vault_id FROM backup_binding WHERE EXISTS (SELECT 1 FROM accounts)'))
  if(!binding)throw Error('请先初始化账号')
  const vault=BackupVault.open(password,!binding.vault_id)
  try {
    await db.tx(async q=>{
      const row=await q.one('SELECT vault_id FROM backup_binding FOR UPDATE')
      if(row?.vault_id===vault.vault)return
      if(!row||row.vault_id||vault.hasSnapshot())throw Error('备份库与当前数据库不匹配')
      await q.exec('UPDATE backup_binding SET vault_id=$1',vault.vault)
    })
    return vault
  } catch(error) {
    vault.close()
    throw error
  }
}

export async function scheduledSecret(){
  const path=process.env.PB_BACKUP_PASSWORD_FILE
  if(!path||!isAbsolute(path)||!replicaDirectory())throw Error('定时备份需要独立副本与口令文件')
  const file=await open(path,'r')
  try{
    const info=await file.stat()
    if(!info.isFile()||(info.mode&0o077)||info.size>4096||info.uid!==process.getuid?.())throw Error('备份口令文件权限不符合要求')
    return (await file.readFile('utf8')).replace(/\r?\n$/,'')
  }finally{await file.close()}
}

export async function backup(db:Database,files:FileStore,password:string|(()=>Promise<string>)){
  const job=await db.tx(q=>q.insertId("INSERT INTO backup_runs(result) VALUES ('running') RETURNING id"))
  try{
    const result=await snapshot(db,files,typeof password==='string'?password:await password(),job)
    await db.tx(q=>q.exec(`UPDATE backup_runs SET finished_at=clock_timestamp(),result='ok',
      snapshot_at=$2,works=$3,images=$4,mirrored=$5 WHERE id=$1`,job,result.at,result.works,result.images,!!replicaDirectory()))
    return result
  }catch(error){
    await db.tx(q=>q.exec(`UPDATE backup_runs SET finished_at=clock_timestamp(),result='failed' WHERE id=$1`,job))
    throw error
  }
}

export async function backupStatus(q:Query){
  return q.one(`SELECT (SELECT max(snapshot_at) FROM backup_runs WHERE result='ok') AS last_success,
    (SELECT max(snapshot_at) FROM backup_runs WHERE result='ok' AND mirrored) AS last_copy,
    (SELECT jsonb_build_object('result',result,'started',started_at,'finished',finished_at,'works',works,'images',images)
      FROM backup_runs ORDER BY started_at DESC LIMIT 1) AS latest`)
}

async function snapshot(db:Database,files:FileStore,password:string,generation:string) {
  const result=await db.workerStep(async signal=>{
    const vault=await bind(db,password)
    try {
      const {index,books}=await db.tx(capture)
      let images=0
      for(const data of books) {
        const work=data.work.id
        if(vault.excluded(work)) {
          await db.tx(async q=>{
            if(await q.one('SELECT 1 FROM works WHERE id=$1 FOR SHARE',work))vault.keepLive(work)
          })
          if(vault.excluded(work))continue
        }
        for(const asset of data.images) {
          signal.throwIfAborted()
          const bytes=await files.get(asset.id,asset.checksum)
          verifyImage(asset,bytes)
          vault.put(generation,work,asset.id,bytes)
          images++
        }
        vault.put(generation,work,'manifest',Buffer.from(JSON.stringify(data)))
      }
      signal.throwIfAborted()
      vault.publish(generation,Buffer.from(JSON.stringify(index)))
      return {at:index.at,works:books.length,images}
    } finally {
      try {vault.discardInactive()} finally {vault.close()}
    }
  })
  if(!result)throw Error('后台正在处理文件，请稍后重试')
  return result
}

async function ensureEmpty(q:Query) {
  // 阻止初始化、签发邀请或其他写入在最终检查与提交之间插队。
  await q.exec(`LOCK TABLE relay_services,model_catalog,accounts,libraries,memberships,works,usage_ledger,model_settings,
    backup_binding,pending_cleanup,cleanups,sessions,invitations,audit_events,throttles IN ACCESS EXCLUSIVE MODE`)
  const present=await q.one(`SELECT 1 FROM accounts UNION ALL SELECT 1 FROM libraries
    UNION ALL SELECT 1 FROM backup_binding WHERE vault_id IS NOT NULL
    UNION ALL SELECT 1 FROM pending_cleanup UNION ALL SELECT 1 FROM throttles
    UNION ALL SELECT 1 FROM relay_services
    UNION ALL SELECT 1 FROM model_settings WHERE enabled
    UNION ALL SELECT 1 FROM model_catalog WHERE enabled LIMIT 1`)
  if(present)throw Error('只能恢复到已迁移的空数据库')
}

async function importCatalog(q:Query,index:Catalog) {
  await q.exec('INSERT INTO accounts SELECT * FROM jsonb_populate_recordset(NULL::accounts,$1)',JSON.stringify(index.accounts))
  await q.exec('INSERT INTO libraries SELECT id,daily_images,coalesce(daily_text,0),coalesce(daily_fen,0) FROM jsonb_populate_recordset(NULL::libraries,$1)',JSON.stringify(index.libraries))
  await q.exec(`INSERT INTO memberships SELECT library_id,user_id,role,daily_images,disabled,
    coalesce(daily_text,0),coalesce(daily_fen,0),coalesce(models,ARRAY['mock']),coalesce(typography,'{}'::jsonb),
    coalesce(creation,'{}'::jsonb),coalesce(scratch,'{}'::jsonb) FROM jsonb_populate_recordset(NULL::memberships,$1)`,JSON.stringify(index.memberships))
  // 恢复点之后可能已经发生派发。未结算项保留额度，逐笔核对，绝不自动重发。
  await q.exec(`INSERT INTO usage_ledger(attempt_id,library_id,actor_id,usage_day,state,
    kind,model,model_version,estimate_fen,actual_fen,total_tokens,sent_at,operation_id,fingerprint)
    SELECT attempt_id,library_id,actor_id,usage_day,CASE WHEN state='reserved' THEN 'review' ELSE state END,
      coalesce(kind,'image'),coalesce(model,'mock'),coalesce(model_version,'local-1'),coalesce(estimate_fen,0),
      CASE WHEN state IN ('settled','released') THEN actual_fen END,total_tokens,sent_at,operation_id,fingerprint
    FROM jsonb_populate_recordset(NULL::usage_ledger,$1)`,JSON.stringify(index.ledger))
  await q.exec(`INSERT INTO audit_events OVERRIDING SYSTEM VALUE
    SELECT * FROM jsonb_populate_recordset(NULL::audit_events,$1)`,JSON.stringify(index.audit))
  await q.exec(`SELECT setval(pg_get_serial_sequence('audit_events','id'),coalesce(max(id),1),count(*)>0) FROM audit_events`)
}

async function importBook(q:Query,data:Book) {
  await q.exec('INSERT INTO works SELECT * FROM jsonb_populate_record(NULL::works,$1)',JSON.stringify(data.work))
  await q.exec('INSERT INTO picture_books SELECT * FROM jsonb_populate_record(NULL::picture_books,$1)',JSON.stringify({scratch:{},formats:{},...data.settings}))
  await q.exec(`INSERT INTO assets(id,work_id,purpose,checksum,bytes,original_id)
    SELECT id,work_id,purpose,checksum,bytes,original_id FROM jsonb_populate_recordset(NULL::assets,$1)`,JSON.stringify(data.images))
  await q.exec('INSERT INTO pages SELECT * FROM jsonb_populate_recordset(NULL::pages,$1)',JSON.stringify(data.pages))
  await q.exec('INSERT INTO book_versions SELECT * FROM jsonb_populate_recordset(NULL::book_versions,$1)',JSON.stringify(data.versions))
  await q.exec('INSERT INTO drawing_records SELECT * FROM jsonb_populate_recordset(NULL::drawing_records,$1)',JSON.stringify(data.drawings))
}

export async function restore(db:Database,files:LocalFiles,password:string,newPassword?:()=>Promise<string>) {
  const result=await db.workerStep(async signal=>{
    await db.tx(ensureEmpty)
    const vault=BackupVault.open(password)
    try {
      const {generation,catalog:encoded,disabled,revoked}=vault.startRestore()
      const index=catalog.parse(JSON.parse(encoded.toString()))
      // 不复活恢复点之后已撤销的口令。只有解锁备份并且目标为空时才允许本人重设唯一超管。
      const owners=index.accounts.filter(a=>a.manages_models&&index.memberships.some(m=>
        m.user_id===a.id&&m.role==='admin'&&!m.disabled&&!disabled.some(d=>d.library===m.library_id&&d.member===a.id)))
      let reset:{user:string;library:string}|undefined
      for(const record of index.accounts){
        const previous=record.password_hash
        if(typeof previous!=='string'||!revoked.some(r=>r.member===record.id&&r.verifier===hash(previous)))continue
        record.password_hash=null
        if(owners.length===1&&owners[0]===record){
          if(!newPassword)throw Error('请在本人终端重新设置已撤销的管理员口令')
          const membership=index.memberships.find(m=>m.user_id===record.id&&m.role==='admin'&&!m.disabled&&
            !disabled.some(d=>d.library===m.library_id&&d.member===record.id))
          reset={user:id.parse(record.id),library:id.parse(membership?.library_id)}
          record.password_hash=await restoredPassword(previous,await newPassword())
        }
      }
      const books:Book[]=[]
      let images=0
      // 先逐件认证和核验全部图片，避免损坏的快照写入目标。第二遍仍按单图解密。
      for(const work of index.works) {
        if(vault.excluded(work))continue
        const data=verifyBook(JSON.parse(vault.get(generation,work,'manifest').toString()),work)
        for(const asset of data.images) {
          verifyImage(asset,vault.get(generation,work,asset.id))
          images++
        }
        books.push(data)
      }
      const planned=new Set(books.flatMap(data=>data.images.map(asset=>asset.id)))
      if(planned.size!==images)throw Error('备份中的图片编号重复')
      const covers=new Map<string,Buffer>()
      const finish=await files.beginRestore(generation,planned)
      for(const data of books) {
        for(const asset of data.images) {
          signal.throwIfAborted()
          const bytes=vault.get(generation,data.work.id,asset.id)
          if(await files.put(asset.id,bytes)!==asset.checksum)throw Error('恢复写入校验失败')
          verifyImage(asset,await files.get(asset.id,asset.checksum))
          if(asset.purpose==='reading'&&asset.id===data.pages[0]?.reading_id){
            const decoded=decodeReading(bytes)
            if(decoded)covers.set(asset.id,thumbnail(decoded))
          }
        }
      }
      await db.tx(async q=>{
        await ensureEmpty(q)
        await importCatalog(q,index)
        if(reset)await audit(q,reset,'account.restore')
        for(const row of disabled)await q.exec('UPDATE memberships SET disabled=true WHERE library_id=$1 AND user_id=$2',
          row.library,row.member)
        for(const data of books)await importBook(q,data)
        for(const [key,bytes] of covers)await q.exec('UPDATE assets SET thumbnail=$1 WHERE id=$2',bytes,key)
        await q.exec('UPDATE backup_binding SET vault_id=$1',vault.vault)
        signal.throwIfAborted()
        vault.finishRestore()
      })
      await finish()
      return {at:index.at,works:books.length,images,excluded:index.works.length-books.length,
        review:index.ledger.filter(entry=>entry.state==='reserved'||entry.state==='review').length}
    } finally {vault.close()}
  })
  if(!result)throw Error('后台正在处理文件，请稍后重试')
  return result
}

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { BackupVault } from '../adapters/backup.js'
import { hash,type Database,type Query } from '../adapters/db.js'
import { imageLimit,type FileStore,type LocalFiles } from '../adapters/storage.js'
import { id } from './common.js'

const image=z.object({
  id,work_id:id,purpose:z.enum(['original','reading']),original_id:id.nullable(),
  bytes:z.number().int().min(1).max(imageLimit),checksum:z.string().regex(/^[a-f0-9]{64}$/)
})
const book=z.object({
  work:z.object({id,owner_id:id,library_id:id,confirmed:z.boolean()}).passthrough(),
  settings:z.object({work_id:id,style:z.string()}).passthrough(),
  pages:z.array(z.object({work_id:id,num:z.number().int(),reading_id:id.nullable()}).passthrough()).min(1).max(48),
  images:z.array(image).max(96)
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
  for(const [index,page] of data.pages.entries()) {
    if(page.num!==index+1||page.work_id!==work)throw Error('备份页序或归属错误')
    if(!page.reading_id) {
      if(data.work.confirmed)throw Error('成品缺少阅读图')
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
  const libraries=await q.rows('SELECT id,daily_images FROM libraries')
  const memberships=await q.rows('SELECT library_id,user_id,role,daily_images,disabled FROM memberships')
  const ledger=await q.rows(`SELECT attempt_id,library_id,actor_id,usage_day::text,state FROM usage_ledger`)
  const audit=await q.rows(`SELECT id::text,library_id,actor_id,action,target_id,occurred_at::text FROM audit_events`)
  const works=await q.rows(`SELECT to_jsonb(w) AS work,to_jsonb(b) AS settings,
    (SELECT jsonb_agg(p ORDER BY p.num) FROM pages p WHERE p.work_id=w.id) AS pages,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'work_id',a.work_id,'purpose',a.purpose,
      'original_id',a.original_id,'bytes',a.bytes,'checksum',a.checksum) ORDER BY a.purpose,a.id)
      FROM assets a WHERE a.work_id=w.id AND EXISTS (
        SELECT 1 FROM pages p JOIN assets r ON r.id=p.reading_id
        WHERE p.work_id=w.id AND a.id IN (r.id,r.original_id))), '[]') AS images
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

export async function backup(db:Database,files:FileStore,password:string) {
  const result=await db.workerStep(async signal=>{
    const vault=await bind(db,password)
    try {
      const {index,books}=await db.tx(capture)
      const generation=randomUUID()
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
  await q.exec(`LOCK TABLE accounts,libraries,memberships,works,usage_ledger,model_settings,
    backup_binding,pending_cleanup,cleanups,sessions,invitations,audit_events,throttles IN ACCESS EXCLUSIVE MODE`)
  const present=await q.one(`SELECT 1 FROM accounts UNION ALL SELECT 1 FROM libraries
    UNION ALL SELECT 1 FROM backup_binding WHERE vault_id IS NOT NULL
    UNION ALL SELECT 1 FROM pending_cleanup UNION ALL SELECT 1 FROM throttles
    UNION ALL SELECT 1 FROM model_settings WHERE enabled LIMIT 1`)
  if(present)throw Error('只能恢复到已迁移的空数据库')
}

async function importCatalog(q:Query,index:Catalog) {
  await q.exec('INSERT INTO accounts SELECT * FROM jsonb_populate_recordset(NULL::accounts,$1)',JSON.stringify(index.accounts))
  await q.exec('INSERT INTO libraries SELECT * FROM jsonb_populate_recordset(NULL::libraries,$1)',JSON.stringify(index.libraries))
  await q.exec('INSERT INTO memberships SELECT * FROM jsonb_populate_recordset(NULL::memberships,$1)',JSON.stringify(index.memberships))
  // 恢复点之后可能已经发生派发。未结算项保留额度，逐笔核对，绝不自动重发。
  await q.exec(`INSERT INTO usage_ledger(attempt_id,library_id,actor_id,usage_day,state)
    SELECT attempt_id,library_id,actor_id,usage_day,CASE WHEN state='reserved' THEN 'review' ELSE state END
    FROM jsonb_populate_recordset(NULL::usage_ledger,$1)`,JSON.stringify(index.ledger))
  await q.exec(`INSERT INTO audit_events OVERRIDING SYSTEM VALUE
    SELECT * FROM jsonb_populate_recordset(NULL::audit_events,$1)`,JSON.stringify(index.audit))
  await q.exec(`SELECT setval(pg_get_serial_sequence('audit_events','id'),coalesce(max(id),1),count(*)>0) FROM audit_events`)
}

async function importBook(q:Query,data:Book) {
  await q.exec('INSERT INTO works SELECT * FROM jsonb_populate_record(NULL::works,$1)',JSON.stringify(data.work))
  await q.exec('INSERT INTO picture_books SELECT * FROM jsonb_populate_record(NULL::picture_books,$1)',JSON.stringify(data.settings))
  await q.exec(`INSERT INTO assets(id,work_id,purpose,checksum,bytes,original_id)
    SELECT id,work_id,purpose,checksum,bytes,original_id FROM jsonb_populate_recordset(NULL::assets,$1)`,JSON.stringify(data.images))
  await q.exec('INSERT INTO pages SELECT * FROM jsonb_populate_recordset(NULL::pages,$1)',JSON.stringify(data.pages))
}

export async function restore(db:Database,files:LocalFiles,password:string) {
  const result=await db.workerStep(async signal=>{
    await db.tx(ensureEmpty)
    const vault=BackupVault.open(password)
    try {
      const {generation,catalog:encoded,disabled}=vault.startRestore()
      const index=catalog.parse(JSON.parse(encoded.toString()))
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
      const finish=await files.beginRestore(generation,planned)
      for(const data of books) {
        for(const asset of data.images) {
          signal.throwIfAborted()
          const bytes=vault.get(generation,data.work.id,asset.id)
          if(await files.put(asset.id,bytes)!==asset.checksum)throw Error('恢复写入校验失败')
          verifyImage(asset,await files.get(asset.id,asset.checksum))
        }
      }
      await db.tx(async q=>{
        await ensureEmpty(q)
        await importCatalog(q,index)
        for(const row of disabled)await q.exec('UPDATE memberships SET disabled=true WHERE library_id=$1 AND user_id=$2',
          row.library,row.member)
        for(const data of books)await importBook(q,data)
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

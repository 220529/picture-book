import {databaseOptions} from './runtime.js'
import { Pool, type PoolClient, type QueryResultRow } from 'pg'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export const hash = (input:string|Buffer) => createHash('sha256').update(input).digest('hex')

export const environment=databaseOptions

export class Query {
  constructor(private readonly client:PoolClient) {}
  async rows<T extends QueryResultRow=QueryResultRow>(sql:string,...params:unknown[]) {
    return (await this.client.query<T>(sql,params)).rows
  }
  async one<T extends QueryResultRow=QueryResultRow>(sql:string,...params:unknown[]) {
    return (await this.rows<T>(sql,...params))[0]
  }
  // 插入语句通过 RETURNING id（或 AS id）取回数据库分配的业务编号。
  async insertId(sql:string,...params:unknown[]) {
    const row=await this.one<{id:string}>(sql,...params)
    if(!row?.id)throw Error('缺少新记录编号')
    return row.id
  }
  async exec(sql:string,...params:unknown[]) {
    return (await this.client.query(sql,params)).rowCount ?? 0
  }
}

export class Database {
  private readonly pool:Pool
  constructor(target:'main'|'drill'='main') {
    const {port,password,database,stage,user}=environment()
    if(target==='drill'&&stage!=='test')throw Error('恢复演练仅限临时测试库')
    this.pool=new Pool({host:'127.0.0.1',user,password,port,database:target==='drill'?'pb_drill':database,ssl:false,
      max:6,connectionTimeoutMillis:4000,statement_timeout:12000,idle_in_transaction_session_timeout:15000})
    this.pool.on('error',()=>console.error('数据库连接中断'))
  }
  async tx<T>(run:(q:Query)=>Promise<T>) {
    const c=await this.pool.connect()
    try {
      await c.query('BEGIN')
      const result=await run(new Query(c))
      await c.query('COMMIT')
      return result
    } catch(error) {
      const code=(error as {code?:string}).code
      if(typeof code==='string'&&/^[A-Z0-9_]{5,24}$/.test(code))console.error('数据库事务异常',code)
      await c.query('ROLLBACK').catch(()=>{})
      throw error
    } finally { c.release() }
  }
  // 本机只有一个重任务执行名额。跨进程互斥，文件传输期间不持有事务或行锁。
  async workerStep<T>(run:(signal:AbortSignal)=>Promise<T>):Promise<T|false> {
    const client=await this.pool.connect()
    const controller=new AbortController()
    const disconnected=()=>controller.abort()
    client.on('error',disconnected)
    let reusable=false
    try {
      const q=new Query(client)
      const lock=await q.one('SELECT pg_try_advisory_lock(51835268) AS acquired')
      if(!lock?.acquired) {
        reusable=true
        return false
      }
      try {
        return await run(controller.signal)
      } finally {
        await q.exec('SELECT pg_advisory_unlock(51835268)')
        reusable=true
      }
    } finally {
      client.off('error',disconnected)
      client.release(!reusable||controller.signal.aborted)
    }
  }
  close() { return this.pool.end() }
}

export async function migrate(db:Database) {
  await db.tx(async q=>{
    await q.exec('SELECT pg_advisory_xact_lock(51835265)')
    await q.exec('CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY,digest text NOT NULL)')
    const migrations=['001_core.sql','002_password_only.sql','003_storage.sql','004_images.sql',
      '005_copy_cleanup.sql','006_backup.sql','007_queue.sql','008_storyboard.sql','009_reading.sql',
      '010_save_receipts.sql','011_models.sql','012_object_check.sql','013_accounts.sql','014_backup_runs.sql','015_release.sql','016_covers.sql','017_library.sql','018_creation.sql',
      '019_business_ids.sql','020_dictionary.sql','021_relays.sql','022_optional_budget.sql','023_disable_budget_by_default.sql']
    for(const name of migrations) {
      const source=await readFile(new URL('../../db/'+name,import.meta.url),'utf8')
      const seen=await q.one('SELECT digest FROM migrations WHERE name=$1',name)
      if(seen && seen.digest!==hash(source)) throw Error('禁止改动已应用的建表脚本')
      if(!seen) {
        await q.exec(source)
        if(name==='015_release.sql'&&environment().stage!=='isolated')await q.exec("UPDATE release_control SET mode='active'")
        await q.exec('INSERT INTO migrations VALUES ($1,$2)',name,hash(source))
      }
    }
  })
}

import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'

export const versions = ['001_library','002_jobs']
export const migration = name => readFile(new URL('./migrations/'+name+'.sql',import.meta.url),'utf8')

export async function connect(url, max=4) {
  if (!url) throw Error('缺少独立的线上数据库配置')
  const {default: pg} = await import('pg')
  pg.types.setTypeParser(20, Number)
  const pool = new pg.Pool({connectionString:url,max,connectionTimeoutMillis:5000,
    statement_timeout:10000, idle_in_transaction_session_timeout:30000})
  pool.on('error',()=>console.error('数据库连接中断'))
  async function tx(run) {
    const client = await pool.connect()
    const rows = async (sql, ...params) => (await client.query(sql,params)).rows
    const get = async (...args) => (await rows(...args))[0]
    const exec = async (sql, ...params) => (await client.query(sql,params)).rowCount
    try {
      await client.query('BEGIN')
      const value = await run({rows,get,exec})
      await client.query('COMMIT')
      return value
    } catch(err) {
      await client.query('ROLLBACK').catch(()=>{})
      throw err
    } finally { client.release() }
  }
  return {tx,close:()=>pool.end()}
}

export async function migrate(db) {
  await db.tx(async q=>{
    await q.exec('SELECT pg_advisory_xact_lock(52402471)')
    await q.exec('CREATE TABLE IF NOT EXISTS book_migrations (name text PRIMARY KEY, checksum text NOT NULL)')
    for(const name of versions) {
      const sql=await migration(name)
      const hash=createHash('sha256').update(sql).digest('hex')
      const seen=await q.get('SELECT checksum FROM book_migrations WHERE name=$1',name)
      if(seen && seen.checksum!==hash) throw Error('已执行迁移被更改 '+name)
      if(seen) continue
      await q.exec(sql)
      await q.exec('INSERT INTO book_migrations VALUES ($1,$2)',name,hash)
    }
  })
}

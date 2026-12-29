import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Pool, PoolClient } from 'pg'

// 只有隔离实验使用内存会话。请求不接收身份、书库或角色字段。
export type Actor = { library: string; user: string }
type Command = { operation: string; revision: number; page: number; model: string }
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export class Refused extends Error {
  constructor(readonly status: number) { super('Rejected') }
}

function command(input: unknown): Command {
  if (!input || typeof input !== 'object') throw new Refused(400)
  const b = input as Command
  if (Object.keys(b).sort().join() !== 'model,operation,page,revision' ||
      typeof b.operation !== 'string' || !uuid.test(b.operation) ||
      typeof b.model !== 'string' || !b.model ||
      !Number.isSafeInteger(b.revision) || b.revision < 1 ||
      !Number.isSafeInteger(b.page) || b.page < 1 || b.page > 48) throw new Refused(400)
  return b
}

export class Studio {
  constructor(private pool: Pool, private sessions: Map<string, Actor>) {}
  // 只用于观察连接中断后的流是否回收，测试数据不写盘。
  openUploads = 0
  completedUploads = 0

  async reference(token: string | undefined, work: string, input: unknown) {
    if (!(await this.read(token,work)).editable) throw new Refused(404)
    if (!(input instanceof Readable)) throw new Refused(400)
    this.openUploads++
    let size = 0
    try {
      for await (const chunk of input) {
        size += chunk.length
        if (size > 4*1024*1024) throw new Refused(413)
      }
      if (size === 0) throw new Refused(400)
      this.completedUploads++
      return { size }
    } finally { this.openUploads-- }
  }

  private actor(token: string | undefined, work: string) {
    const a = this.sessions.get(token ?? '')
    if (!a) throw new Refused(401)
    if (!uuid.test(work)) throw new Refused(400)
    return a
  }

  private async transaction<T>(fn: (q: PoolClient) => Promise<T>) {
    const q = await this.pool.connect()
    try {
      await q.query('BEGIN')
      const value = await fn(q)
      await q.query('COMMIT')
      return value
    } catch (err) {
      await q.query('ROLLBACK').catch(() => {})
      throw err
    } finally { q.release() }
  }

  async read(token: string | undefined, work: string) {
    const a = this.actor(token,work)
    const { rows } = await this.pool.query(`
      SELECT w.id,w.title,w.revision,w.owner_id=m.user_id AS editable
      FROM works w JOIN memberships m ON m.library_id=w.library_id
      WHERE w.id=$1 AND w.library_id=$2 AND m.user_id=$3 AND NOT m.disabled
        AND (w.owner_id=m.user_id OR m.role='admin')`, [work,a.library,a.user])
    if (!rows.length) throw new Refused(404)
    return rows[0]
  }

  // 接单与 Worker 派发都在同一事务中复核成员和作品归属。
  private async owner(q: PoolClient, a: Actor, work: string) {
    const result = await q.query(`
      SELECT w.revision,m.daily_images FROM works w
      JOIN memberships m ON (m.library_id,m.user_id)=(w.library_id,w.owner_id)
      WHERE w.id=$1 AND w.library_id=$2 AND w.owner_id=$3 AND NOT m.disabled
        AND w.kind='book' FOR UPDATE OF w FOR SHARE OF m`, [work,a.library,a.user])
    return result.rows[0]
  }

  async draw(token: string | undefined, work: string, body: unknown) {
    const a = this.actor(token,work)
    const b = command(body)
    return this.transaction(async q => {
      const library = await q.query('SELECT daily_images FROM libraries WHERE id=$1 FOR UPDATE',[a.library])
      const row = await this.owner(q,a,work)
      if (!row) throw new Refused(404)
      const old = (await q.query(`SELECT * FROM jobs
        WHERE library_id=$1 AND actor_id=$2 AND operation_id=$3`, [a.library,a.user,b.operation])).rows[0]
      if (old) {
        if (old.work_id!==work || old.revision!==b.revision ||
            old.page_num!==b.page || old.model!==b.model) throw new Refused(409)
        return { id: old.id }
      }
      if (row.revision!==b.revision || b.model!=='simulated') throw new Refused(409)
      if (!(await q.query('SELECT 1 FROM pages WHERE work_id=$1 AND num=$2',[work,b.page])).rowCount)
        throw new Refused(400)
      if ((await q.query(`SELECT 1 FROM jobs WHERE work_id=$1
          AND state IN ('queued','sending','review')`,[work])).rowCount) throw new Refused(409)
      const totals = (await q.query(`SELECT count(*)::int AS used,
        count(*) FILTER (WHERE actor_id=$2)::int AS personal
        FROM usage_ledger WHERE library_id=$1 AND state<>'released'
        AND usage_day=(now() AT TIME ZONE 'Asia/Shanghai')::date`,[a.library,a.user])).rows[0]
      if (totals.used>=library.rows[0].daily_images || totals.personal>=row.daily_images)
        throw new Refused(429)
      const id = randomUUID()
      await q.query(`INSERT INTO jobs
        (id,library_id,actor_id,work_id,operation_id,revision,page_num,model,state)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued')`,[id,a.library,a.user,work,b.operation,b.revision,b.page,b.model])
      await q.query(`INSERT INTO usage_ledger(attempt_id,library_id,actor_id,job_id,state)
        VALUES($1,$2,$3,$4,'reserved')`,[randomUUID(),a.library,a.user,id])
      return { id }
    })
  }

  // 只模拟发送前最后一次检查。无真实模型、租约和媒体 I/O。
  async claim(id: string) {
    return this.transaction(async q => {
      const job = (await q.query("SELECT * FROM jobs WHERE id=$1 AND state='queued'",[id])).rows[0]
      if (!job) return false
      const row = await this.owner(q,{ library: job.library_id,user: job.actor_id },job.work_id)
      const ok = row?.revision === job.revision
      const changed = await q.query("UPDATE jobs SET state=$1 WHERE id=$2 AND state='queued'",
        [ok ? 'sending' : 'cancelled',id])
      if (!changed.rowCount) return false
      if (!ok) await q.query("UPDATE usage_ledger SET state='released' WHERE job_id=$1 AND state='reserved'",[id])
      return ok
    })
  }

  async remove(token: string, work: string, revision: number) {
    const a = this.actor(token,work)
    return this.transaction(async q => {
      const row = await this.owner(q,a,work)
      if (!row) throw new Refused(404)
      if (row.revision!==revision) throw new Refused(409)
      const cleanup = randomUUID()
      await q.query(`INSERT INTO pending_cleanup(asset_id,cleanup_id,requester)
         SELECT id,$2,$3 FROM assets WHERE work_id=$1`,[work,cleanup,a.user])
      await q.query(`UPDATE usage_ledger u
         SET state=CASE WHEN j.state='queued' THEN 'released' ELSE 'review' END
         FROM jobs j WHERE j.work_id=$1 AND u.job_id=j.id AND u.state='reserved'`,[work])
      await q.query('DELETE FROM works WHERE id=$1',[work])
      return cleanup
    })
  }
}

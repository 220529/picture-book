import type { Query } from '../adapters/db.js'
import {canSubmit} from './release.js'
import { imageLimit } from '../adapters/storage.js'
import { found,requireThat,type Actor } from './common.js'

// 本机单路开发值。一次绘制可能同时占用暂存、原图和阅读图。
export const diskReserve=256*1024*1024
export const dispatchMinimum=diskReserve+3*imageLimit
const queueLimit=96

// 调用方已锁定书库行。重复操作直接返回原回执，只有新任务才检查新增量。
export async function checkQueue(q:Query,library:string,units:number) {
  await canSubmit(q)
  const row=found(await q.one(`SELECT (
    (SELECT count(*) FROM job_items WHERE library_id=$1 AND state IN ('queued','sending'))+
    (SELECT count(*) FROM exports WHERE library_id=$1 AND state='queued' AND expires_at>now())
    )::int AS occupied`,library))
  requireThat(row.occupied+units<=queueLimit,429,'本库后台任务较多，请稍后再提交')
}

export async function queueStatus(q:Query,a:Actor) {
  requireThat(a.role==='admin',403,'需要管理员权限')
  const row=found(await q.one(`WITH images AS (
    SELECT count(*) FILTER (WHERE i.state='queued')::int AS queued,
      count(*) FILTER (WHERE i.state='sending')::int AS sending,
      count(*) FILTER (WHERE i.state='sending' AND i.failure_kind IS NOT NULL)::int AS retrying,
      count(*) FILTER (WHERE i.upload_wait_at IS NOT NULL AND NOT i.original_ready)::int AS uploading,
      min(i.upload_wait_at) FILTER (WHERE NOT i.original_ready) AS oldest_upload,
      min(j.created_at) AS oldest
    FROM job_items i JOIN jobs j ON j.id=i.job_id
    WHERE i.library_id=$1 AND i.state IN ('queued','sending')
  ), packages AS (
    SELECT count(*)::int AS exports,min(created_at) AS oldest
    FROM exports WHERE library_id=$1 AND state='queued' AND expires_at>now()
  )
  SELECT i.queued,i.sending,i.retrying,i.uploading,p.exports,
    greatest(0,floor(extract(epoch FROM now()-least(i.oldest,p.oldest))))::int AS waiting_seconds,
    greatest(0,floor(extract(epoch FROM now()-i.oldest_upload)))::int AS upload_seconds,
    (SELECT count(*)::int FROM usage_ledger WHERE library_id=$1 AND state='review') AS reviews,
    d.checked_at,d.pause,d.free_bytes::float8 AS free_bytes,
    CASE WHEN d.model_retry_at>now() THEN d.model_retry_at END AS model_retry_at
    FROM images i CROSS JOIN packages p CROSS JOIN dispatch_status d`,a.library))
  return {...row,limit:queueLimit,minimum_bytes:dispatchMinimum}
}

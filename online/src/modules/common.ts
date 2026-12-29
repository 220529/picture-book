import { z } from 'zod'
import type { Query } from '../adapters/db.js'

export class Refused extends Error {
  constructor(readonly status:number,message:string) { super(message) }
}
export function requireThat(test:unknown,status=400,message='请检查输入内容'):asserts test {
  if (!test) throw new Refused(status,message)
}
export function found<T>(row:T|undefined|null):T {
  requireThat(row!==undefined && row!==null,404,'作品或记录不可用')
  return row
}
export function current(test:unknown) {
  requireThat(test,409,'内容或任务状态已变化，请刷新后核对')
}
export const id=z.uuid().transform(s=>s.toLowerCase())
export const revision=z.number().int().positive().max(2147483647)
export const text=(max:number)=>z.string().trim().min(1).max(max).refine(t=>!t.includes('\0'))
export type Actor={ library:string;user:string;login:string;session:string;role:'creator'|'admin';superuser:boolean;recent:boolean }
export function manage(a:Actor) {
  requireThat(a.role==='admin',403,'需要本库管理员权限')
  requireThat(a.recent,403,'请重新登录后操作')
}
export async function audit(q:Query,a:Pick<Actor,'library'|'user'>,action:string,target:string|null=null) {
  await q.exec('INSERT INTO audit_events(library_id,actor_id,action,target_id) VALUES ($1,$2,$3,$4)',
    a.library,a.user,action,target)
}

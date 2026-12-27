import {uuid} from './security.mjs'
export type Role = 'admin'|'creator'|'reader'
export type Actor = {library:string, user:string, role:Role, login:string, session:string, issued:number}
export type Input = Record<string, unknown>
type Value = string|number|null
export interface Query {
  rows<T>(sql:string, ...values:Value[]):Promise<T[]>
  get<T>(sql:string, ...values:Value[]):Promise<T|undefined>
  exec(sql:string, ...values:Value[]):Promise<number>
}
export interface Database {
  tx<T>(fn:(q:Query)=>Promise<T>):Promise<T>
}
export class Problem extends Error {
  status:number
  constructor(status:number, message:string) {
    super(message)
    this.status=status
  }
}
export function ensure(condition:unknown,status=400,message='请检查输入内容。'):asserts condition {
  if(!condition) throw new Problem(status,message)
}
export function found<T>(value:T|undefined):T {
  ensure(value,404,'未找到内容或未获授权。')
  return value
}
export function conflict(condition:unknown):asserts condition {
  ensure(condition,409,'内容或任务状态已变化，请核对后再提交。')
}
export function id(value:unknown) {
  ensure(typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value))
  return value
}
export function input(value:unknown):Input {
  ensure(value && typeof value==='object' && !Array.isArray(value))
  return value as Input
}
export function text(value:unknown, max:number) {
  ensure(typeof value==='string' && value.trim() && value.length<=max && !value.includes('\0'))
  return value.trim()
}
export function number(value:unknown,max=2147483647) {
  ensure(typeof value==='number' && Number.isInteger(value) && value>0 && value<=max)
  return value
}
export function creator(a:Actor) {
  ensure(a.role!=='reader',403,'仅创作者和管理员可以操作。')
}
export function admin(a:Actor,recent=false) {
  ensure(a.role==='admin',403,'仅管理员可以操作。')
  if(recent) ensure(a.issued>Date.now()-600000,403,'请重新登录后再执行此操作。')
}
export async function audit(q:Query,a:Pick<Actor,'library'|'user'>,action:string,target:string|null=null) {
  await q.exec('INSERT INTO audit_events VALUES ($1,$2,$3,$4,$5,$6)',uuid(),a.library,a.user,action,target,Date.now())
}

import {admin,audit,conflict,ensure,found,id,text,type Actor,type Database,type Input,type Query,type Role} from './domain.ts'
import {csrf,digest,matches,passwordHash,token,uuid} from './security.mjs'

export type Factors={
  enroll(user:string):{seed:string,encrypted:string}
  step(user:string,encrypted:string,code:string):number|null
}
type Account={id:string,login:string,password_hash:string|null,factor:string|null,last_step:number|null}
type Invitation={library_id:string,user_id:string|null,role:Role}
const day=86400000
function loginName(raw:unknown) {
  const name=text(raw,40).toLowerCase()
  ensure(/^[a-z0-9][a-z0-9._-]{2,39}$/.test(name),400,'账号请用 3～40 位字母、数字、点、横线或下划线。')
  return name
}
function password(raw:unknown) {
  ensure(typeof raw==='string' && raw.length>=12 && raw.length<=128,400,'密码需要 12～128 个字符。')
  return raw
}
async function reserveAccount(q:Query,library:string,login:string,role:Role,factor:string|null,user=uuid()) {
  const inserted=await q.exec('INSERT INTO accounts(id,login,factor) VALUES ($1,$2,$3) ON CONFLICT(login) DO NOTHING',user,login,factor)
  ensure(inserted,409,'请换一个账号名。')
  await q.exec('INSERT INTO memberships VALUES ($1,$2,$3,$4)',library,user,role,60)
  return user
}
async function ticket(q:Query,library:string,role:Role,user:string|null) {
  const code=token()
  await q.exec('INSERT INTO invitations VALUES ($1,$2,$3,$4,$5)',digest(code),library,role,user,Date.now()+day)
  return code
}
export async function bootstrap(q:Query,name:string,f:Factors) {
  await q.get('SELECT id FROM dispatch_slot WHERE id=1 FOR UPDATE')
  ensure(!await q.get('SELECT id FROM accounts LIMIT 1'),409,'已有账号，禁止重复初始化。')
  const library=uuid(), user=uuid()
  const {seed,encrypted}=f.enroll(user)
  await q.exec('INSERT INTO libraries VALUES ($1, $2)',library,100)
  await reserveAccount(q,library,loginName(name),'admin',encrypted,user)
  return {seed,code:await ticket(q,library,'admin',user)}
}
export async function invite(q:Query,a:Actor,b:Input) {
  admin(a,true)
  ensure(b.role==='creator'||b.role==='reader')
  const user=b.login===undefined?null:await reserveAccount(q,a.library,loginName(b.login),b.role,null)
  const code=await ticket(q,a.library,b.role,user)
  await audit(q,a,user?'account.create':'invite.create',user)
  return {code}
}

// 在独立事务内计数，认证失败回滚时也保留。来源由可信代理提供。
export async function throttle(db:Database,source:string,login:unknown) {
  const now=Date.now()
  const allowed=await db.tx(async q=>{
    await q.exec('DELETE FROM throttles WHERE expires_at <= $1',now)
    for(const [name,limit] of [['source:'+source,30],['account:'+String(login).trim().toLowerCase().slice(0,40),8]] as const) {
      const row=found(await q.get<{attempts:number}>(`INSERT INTO throttles VALUES($1,1,$2)
        ON CONFLICT(key_hash) DO UPDATE SET attempts=throttles.attempts+1 RETURNING attempts`,digest(name),now+600000))
      if(row.attempts>limit) return false
    }
    return true
  })
  ensure(allowed,429,'操作过于频繁，请稍后再试。')
}
function verified(ok:unknown):asserts ok {
  ensure(ok,401,'账号、密码或验证码无效。')
}
async function secondFactor(q:Query,row:Account,role:Role,b:Input,f:Factors,allowRecovery:boolean) {
  if(!row.factor){verified(role!=='admin');return}
  const code=typeof b.otp==='string'?b.otp.trim():''
  const step=f.step(row.id,row.factor,code)
  if(step===null) {
    verified(allowRecovery && code.length>=20 && await q.exec('DELETE FROM recovery_codes WHERE user_id=$1 AND digest=$2',row.id,digest(code)))
    await q.exec('DELETE FROM sessions WHERE user_id=$1',row.id)
    return
  }
  verified(row.last_step===null || step>row.last_step)
  await q.exec('UPDATE accounts SET last_step=$1 WHERE id=$2',step,row.id)
}
async function startSession(q:Query,user:string,library:string,action:string) {
  const value=token(),now=Date.now()
  await q.exec('DELETE FROM sessions WHERE issued_at < $1',now-30*day)
  await q.exec('INSERT INTO sessions VALUES ($1,$2,$3,$4,$5,$5)',digest(value),uuid(),library,user,now)
  await audit(q,{library,user},action)
  return value
}
export async function activate(q:Query,b:Input,f:Factors) {
  const name=loginName(b.login), pass=password(b.password)
  const key=digest(text(b.code,64))
  const invitation=await q.get<Invitation>('DELETE FROM invitations WHERE digest=$1 AND expires_at>$2 RETURNING library_id,user_id,role',key,Date.now())
  ensure(invitation,400,'激活码已失效。')
  const {library_id:library,role}=invitation
  const user=invitation.user_id??await reserveAccount(q,library,name,role,null)
  const row=found(await q.get<Account>('SELECT * FROM accounts WHERE id=$1 AND disabled_at IS NULL FOR UPDATE',user))
  ensure(row.login===name && !row.password_hash,400,'请核对激活账号。')
  await secondFactor(q,row,role,b,f,false)
  await q.exec('UPDATE accounts SET password_hash=$1 WHERE id=$2',await passwordHash(pass),user)
  const recovery:string[]=[]
  if(role==='admin') for(let i=0;i<6;i++){
    const code=token().slice(0,24)
    await q.exec('INSERT INTO recovery_codes VALUES ($1,$2)',user,digest(code))
    recovery.push(code)
  }
  return {value:await startSession(q,user,library,'account.activate'),recovery}
}
export async function login(q:Query,b:Input,f:Factors) {
  const name=loginName(b.login)
  const row=await q.get<Account & {library_id:string,role:Role}>(`SELECT a.*,m.role,m.library_id FROM accounts a
    JOIN memberships m ON m.user_id=a.id WHERE login=$1 AND disabled_at IS NULL FOR UPDATE OF a`,name)
  const valid=await matches(password(b.password),row?.password_hash)
  verified(row && valid)
  await secondFactor(q,row,row.role,b,f,true)
  return {value:await startSession(q,row.id,row.library_id,'session.login'),recovery:[]}
}
export async function authenticate(q:Query,value:string,active:boolean):Promise<Actor> {
  const row=value && await q.get<Actor & {active_at:number}>(`SELECT s.id AS session,s.library_id AS library,
    s.user_id AS "user",s.issued_at AS issued,s.active_at,a.login,m.role FROM sessions s
    JOIN accounts a ON a.id=s.user_id JOIN memberships m ON m.user_id=s.user_id AND m.library_id=s.library_id
    WHERE s.digest=$1 AND a.disabled_at IS NULL AND a.password_hash IS NOT NULL FOR SHARE OF a,s,m`,digest(value))
  const now=Date.now()
  ensure(row && row.active_at>now-(row.role==='admin'?1800000:7*day) && row.issued>now-30*day,401,'请重新登录。')
  if(active && now-row.active_at>60000) await q.exec('UPDATE sessions SET active_at=$1 WHERE id=$2',now,row.session)
  return row
}
export function me(a:Actor,value:string) {
  return {id:a.user,login:a.login,role:a.role,csrf:csrf(value)}
}
export async function sessions(q:Query,a:Actor) {
  return q.rows(`SELECT id,issued_at,active_at,id=$1 AS current FROM sessions
    WHERE user_id=$2 AND active_at>$3 AND issued_at>$4 ORDER BY active_at DESC`,a.session,a.user,
    Date.now()-(a.role==='admin'?1800000:7*day),Date.now()-30*day)
}
export async function logout(q:Query,a:Actor,which:unknown) {
  if(which==='all') await q.exec('DELETE FROM sessions WHERE user_id=$1',a.user)
  else conflict(await q.exec('DELETE FROM sessions WHERE id=$1 AND user_id=$2',id(which??a.session),a.user))
  await audit(q,a,'session.end')
  return {signedOut:!which||which===a.session||which==='all'}
}
export async function members(q:Query,a:Actor) {
  admin(a)
  return q.rows(`SELECT a.id,a.login,m.role,a.disabled_at,a.password_hash IS NOT NULL AS activated
    FROM memberships m JOIN accounts a ON m.user_id=a.id WHERE m.library_id=$1 ORDER BY a.login`,a.library)
}

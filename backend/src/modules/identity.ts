import { createHmac,randomBytes,scrypt,timingSafeEqual } from 'node:crypto'
import { revokePassword } from '../adapters/backup.js'
import {canSubmit} from './release.js'
import { configure } from './models.js'
import { z } from 'zod'
import { hash,type Database,type Query } from '../adapters/db.js'
import { audit,current,found,id,manage,requireThat,type Actor } from './common.js'

const token=()=>randomBytes(32).toString('base64url')
export const csrf=(session:string)=>createHmac('sha256',session).update('pb:csrf').digest('base64url')
const loginName=z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/)
const credentials=z.strictObject({login:loginName,password:z.string().min(12).max(128)})
const activation=credentials.extend({code:z.string().length(43)})
const inviteOptions=z.strictObject({dailyImages:z.number().int().min(0).max(1000).default(0)})
const derive=(password:string,salt:string)=>new Promise<Buffer>((resolve,reject)=>{
  scrypt(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024},(err,key)=>err?reject(err):resolve(key))
})
// 仅在空库恢复过程中，唯一超管的快照口令已被撤销时调用。
export async function restoredPassword(previous:string,password:string) {
  const next=credentials.shape.password.parse(password)
  const [oldSalt,oldDigest]=previous.split('.')
  requireThat(oldSalt&&oldDigest)
  requireThat(!timingSafeEqual(await derive(next,oldSalt),Buffer.from(oldDigest,'base64url')),400,'不能沿用已撤销的口令')
  const salt=token()
  return salt+'.'+(await derive(next,salt)).toString('base64url')
}
function verified(ok:unknown):asserts ok {
  requireThat(ok,401,'账号或密码无效')
}

export class Identity {
  async bootstrap(q:Query,name:string,password:string) {
    await q.exec('SELECT pg_advisory_xact_lock(51835266)')
    const login=loginName.parse(name),secret=z.string().min(12).max(128).parse(password)
    const salt=token(),passwordHash=salt+'.'+(await derive(secret,salt)).toString('base64url')
    const total=Number((await q.one('SELECT count(*) AS n FROM accounts'))?.n??0)
    let library:string,user:string
    if(total===0) {
      library=await q.insertId('INSERT INTO libraries(daily_images) VALUES (100) RETURNING id')
      user=await q.insertId('INSERT INTO accounts(login,password_hash,manages_models) VALUES ($1,$2,true) RETURNING id',
        login,passwordHash)
      await q.exec("INSERT INTO memberships(library_id,user_id,role,daily_images,daily_text) VALUES ($1,$2,'admin',100,100)",library,user)
    } else {
      const pending=await q.one(`SELECT a.id,m.library_id FROM accounts a JOIN memberships m ON m.user_id=a.id
        WHERE a.password_hash IS NULL AND m.role='admin' AND NOT m.disabled FOR UPDATE OF a`)
      requireThat(total===1 && pending,409,'已有账号，不能重复初始化')
      current(!await q.one('SELECT 1 FROM works WHERE library_id=$1',pending.library_id))
      user=pending.id;library=pending.library_id
      await q.exec('DELETE FROM invitations WHERE user_id=$1',user)
      await q.exec('DELETE FROM sessions WHERE user_id=$1',user)
      current(await q.exec('UPDATE accounts SET login=$2,password_hash=$3,manages_models=true WHERE id=$1 AND password_hash IS NULL',
        user,login,passwordHash))
    }
    return {login}
  }
  async invite(q:Query,a:Actor,input:unknown) {
    manage(a)
    await canSubmit(q)
    const {dailyImages}=inviteOptions.parse(input)
    const code=token()
    await q.exec('INSERT INTO invitations(digest,library_id,daily_images) VALUES ($1,$2,$3)',hash(code),a.library,dailyImages)
    await audit(q,a,'invite.issue')
    return {code}
  }
  // 计数单独提交，失败的认证事务不能撤销限流。
  async throttle(db:Database,source:string,body:unknown) {
    const parsed=z.object({login:loginName}).safeParse(body)
    const allowed=await db.tx(async q=>{
      await q.exec('DELETE FROM throttles WHERE expires_at<=now()')
      const entries:[string,number][]=[['ip:'+source,60],['name:'+(parsed.success?parsed.data.login:'invalid'),12]]
      for(const [key,limit] of entries) {
        const n=found(await q.one(`INSERT INTO throttles VALUES ($1,1,now()+interval '10 minutes')
          ON CONFLICT (key) DO UPDATE SET attempts=throttles.attempts+1 RETURNING attempts`,hash(key)))
        if(n.attempts>limit)return false
      }
      return true
    })
    requireThat(allowed,429,'操作过于频繁，请稍后重试')
  }
  private async issue(q:Query,library:string,user:string,previous:string) {
    const value=token()
    await q.exec("DELETE FROM sessions WHERE digest=$1 OR issued_at<now()-interval '30 days'",hash(previous))
    await q.exec('INSERT INTO sessions(digest,library_id,user_id) VALUES ($1,$2,$3)',
      hash(value),library,user)
    await audit(q,{library,user},'session.start')
    return value
  }
  async activate(q:Query,body:unknown,previous:string) {
    const b=activation.parse(body)
    const ticket=await q.one(`DELETE FROM invitations WHERE digest=$1 AND expires_at>now()
      RETURNING library_id,user_id,daily_images`,hash(b.code))
    requireThat(ticket,400,'激活码无效或已过期')
    let user=ticket.user_id
    if(!user) {
      const created=await q.one('INSERT INTO accounts(login) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id',b.login)
      current(created)
      user=created!.id
      await q.exec("INSERT INTO memberships(library_id,user_id,role,daily_images) VALUES ($1,$2,'creator',$3)",
        ticket.library_id,user,ticket.daily_images)
    }
    found(await q.one(`SELECT 1 FROM accounts a JOIN memberships m ON a.id=m.user_id
      WHERE a.id=$1 AND a.login=$2 AND a.password_hash IS NULL AND m.library_id=$3 AND NOT m.disabled FOR UPDATE OF a`,
      user,b.login,ticket.library_id))
    const salt=token()
    await q.exec('UPDATE accounts SET password_hash=$1 WHERE id=$2',
      salt+'.'+(await derive(b.password,salt)).toString('base64url'),user)
    return {value:await this.issue(q,ticket.library_id,user,previous)}
  }
  async recoveryCode(q:Query,a:Actor) {
    requireThat(a.recent,403,'请重新登录后生成找回码')
    const code=token()
    await q.exec(`INSERT INTO account_recovery(user_id,digest) VALUES ($1,$2) ON CONFLICT (user_id)
      DO UPDATE SET digest=excluded.digest,created_at=now()`,a.user,hash(code))
    await audit(q,a,'account.recovery-code')
    return {code}
  }
  async recover(q:Query,input:unknown){
    const b=activation.parse(input)
    const row=await q.one(`SELECT a.id,a.password_hash,m.library_id FROM accounts a JOIN memberships m ON m.user_id=a.id
      JOIN account_recovery r ON r.user_id=a.id WHERE a.login=$1 AND NOT m.disabled AND r.digest=$2
      ORDER BY m.library_id LIMIT 1 FOR UPDATE OF a,r`,b.login,hash(b.code))
    const salt=token(),passwordHash=salt+'.'+(await derive(b.password,salt)).toString('base64url')
    requireThat(row,400,'账号或找回码无效')
    await q.exec('UPDATE accounts SET password_hash=$1 WHERE id=$2',passwordHash,row.id)
    await q.exec('DELETE FROM sessions WHERE user_id=$1',row.id)
    await q.exec('DELETE FROM invitations WHERE user_id=$1',row.id)
    await q.exec('DELETE FROM account_recovery WHERE user_id=$1',row.id)
    const binding=await q.one('SELECT vault_id FROM backup_binding FOR SHARE')
    if(binding?.vault_id)revokePassword(binding.vault_id,row.id,hash(row.password_hash))
    await audit(q,{user:row.id,library:row.library_id},'account.recovered')
    return {reset:true}
  }
  async revokeInvite(q:Query,a:Actor,key:string){
    manage(a)
    current(await q.exec('DELETE FROM invitations WHERE library_id=$1 AND id=$2',a.library,id.parse(key)))
    await audit(q,a,'invite.revoked',key)
    return {revoked:true}
  }
  async login(q:Query,body:unknown,previous:string) {
    const b=credentials.extend({library:id.optional()}).parse(body)
    const row=await q.one(`SELECT a.*,m.library_id,m.role FROM accounts a JOIN memberships m ON m.user_id=a.id
      WHERE a.login=$1 AND NOT m.disabled AND ($2::uuid IS NULL OR m.library_id=$2)
      ORDER BY m.library_id LIMIT 1 FOR UPDATE OF a`,b.login,b.library)
    const [salt,expected]=String(row?.password_hash??'').split('.')
    const actual=await derive(b.password,salt||'unused')
    verified(row && expected && timingSafeEqual(actual,Buffer.from(expected,'base64url')))
    return {value:await this.issue(q,row.library_id,row.id,previous)}
  }
  async authenticate(q:Query,token:string,write:boolean,editPreferences=false) {
    const a=token && await q.one<Actor>(`SELECT s.id AS session,s.library_id AS library,s.user_id AS "user",
      a.login,m.role,a.manages_models AS superuser,s.issued_at>now()-interval '10 minutes' AS recent
      FROM sessions s JOIN accounts a ON a.id=s.user_id
      JOIN memberships m ON m.library_id=s.library_id AND m.user_id=s.user_id
      WHERE s.digest=$1 AND NOT m.disabled AND s.issued_at>now()-interval '30 days'
      AND s.active_at>now()-CASE WHEN m.role='admin' THEN interval '30 minutes' ELSE interval '7 days' END
      FOR ${editPreferences?'UPDATE':'SHARE'} OF m FOR UPDATE OF s`,hash(token))
    requireThat(a,401,'请重新登录')
    if(write)await q.exec("UPDATE sessions SET active_at=now() WHERE id=$1 AND active_at<now()-interval '1 minute'",a.session)
    return a
  }
  async logout(q:Query,a:Actor,which:unknown) {
    if(which==='all')await q.exec('DELETE FROM sessions WHERE user_id=$1',a.user)
    else current(await q.exec('DELETE FROM sessions WHERE id=$1 AND user_id=$2',id.parse(which??a.session),a.user))
    await audit(q,a,'session.end')
    return {signedOut:!which||which==='all'||which===a.session}
  }
  async configure(q:Query,a:Actor,key:string,body:unknown) {
    return configure(q,a,key,body)
  }
}

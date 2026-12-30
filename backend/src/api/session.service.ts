import {Injectable} from '@nestjs/common'
import type {FastifyRequest as Request} from 'fastify'
import {Database,type Query} from '../adapters/db.js'
import {csrf,Identity} from '../modules/identity.js'
import {mode,readonlyAllowed} from '../modules/release.js'
import {requireThat,type Actor} from '../modules/common.js'

export const sessionName='__Host-picture'
export const attributes={secure:true,httpOnly:true,sameSite:'lax' as const,path:'/'}
export const value=(r:Request)=>r.cookies[sessionName]??''

// 权限判断、只读模式与业务操作共享事务，避免验证后用户权限变化。
@Injectable()
export class SessionService {
  constructor(private readonly db:Database,private readonly identity:Identity){}
  run<T>(r:Request,run:(q:Query,a:Actor)=>Promise<T>,editMembership=false) {
    const token=value(r)
    const write=r.method!=='GET' && r.method!=='HEAD'
    return this.db.tx(async q=>{
      if(write&&!readonlyAllowed(r.method,r.url.split('?')[0]!))
        requireThat(await mode(q)!=='readonly',503,'当前处于只读核对模式')
      // 并发保存个人偏好或新书草稿时直接取得写锁，避免两个会话同时升级共享锁。
      const a=await this.identity.authenticate(q,token,write,editMembership)
      if(write)requireThat(r.headers['x-book-csrf']===csrf(token),403,'会话已变化，请刷新')
      return run(q,a)
    })
  }
}

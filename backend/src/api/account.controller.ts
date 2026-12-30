import {Controller, Get, Post, HttpCode, Req, Res} from '@nestjs/common'
import type {FastifyRequest as Request,FastifyReply as Reply} from 'fastify'
import {SessionService,sessionName,attributes,value} from './session.service.js'
import {Database,type Query} from '../adapters/db.js'
import {Identity,csrf} from '../modules/identity.js'
import {z} from 'zod'
import {mode,canSubmit} from '../modules/release.js'
import {requireThat,type Actor} from '../modules/common.js'
import {catalog} from '../modules/models.js'
import * as works from '../modules/works.js'
import {localModelSelfUse} from '../modules/model-mode.js'

@Controller('api')
export class AccountController {
  constructor(private readonly session:SessionService, private readonly db:Database, private readonly identity:Identity) {}

  private async issue(r:Request,res:Reply,activate:boolean) {
    await this.identity.throttle(this.db,r.ip,r.body)
    const result=await this.db.tx(async q=>{
      if(activate)await canSubmit(q)
      return activate?this.identity.activate(q,r.body,value(r)):this.identity.login(q,r.body,value(r))
    })
    res.setCookie(sessionName,result.value,attributes)
    return {authenticated:true}
  }
  @Post('recover') @HttpCode(200)
  async recover(@Req() r:Request){
    await this.identity.throttle(this.db,r.ip,r.body)
    return this.db.tx(async q=>{
      requireThat(await mode(q)!=='readonly',503,'当前处于只读核对模式')
      return this.identity.recover(q,r.body)
    })
  }
  @Post('recovery-code') @HttpCode(200)
  recoveryCode(@Req() r:Request){return this.session.run(r,(q,a)=>this.identity.recoveryCode(q,a))}
  @Post('activate') @HttpCode(200)
  activate(@Req() r:Request,@Res({passthrough:true}) res:Reply) { return this.issue(r,res,true) }
  @Post('login') @HttpCode(200)
  login(@Req() r:Request,@Res({passthrough:true}) res:Reply) { return this.issue(r,res,false) }
  private async profile(q:Query,a:Actor,r:Request){
    const models=await catalog(q,a)
    return {mode:await mode(q),id:a.user,library:a.library,login:a.login,role:a.role,managesModels:a.superuser,
      localSelfUse:localModelSelfUse(a.superuser),
      preferences:(await q.one('SELECT creation FROM memberships WHERE library_id=$1 AND user_id=$2',a.library,a.user))?.creation,
      session:a.session,models,csrf:csrf(value(r)),enabled:(await q.one('SELECT enabled FROM model_settings'))?.enabled}
  }
  @Get('me')
  me(@Req() r:Request) {return this.session.run(r,(q,a)=>this.profile(q,a,r))}
  @Get('studio')
  studio(@Req() r:Request) {
    return this.session.run(r,async(q,a)=>({user:await this.profile(q,a,r),books:await works.list(q,a,false)}))
  }
  @Get('sessions')
  sessions(@Req() r:Request) {
    return this.session.run(r,(q,a)=>q.rows(`SELECT id,issued_at,active_at,id=$2 AS current,library_id FROM sessions
      JOIN memberships USING(library_id,user_id)
      WHERE user_id=$1 AND NOT disabled AND issued_at>now()-interval '30 days'
      AND active_at>now()-CASE WHEN role='admin' THEN interval '30 minutes' ELSE interval '7 days' END
      ORDER BY active_at DESC`,a.user,a.session))
  }
  @Post('logout') @HttpCode(200)
  async logout(@Req() r:Request,@Res({passthrough:true}) res:Reply) {
    const b=z.strictObject({session:z.string().optional()}).parse(r.body)
    const result=await this.session.run(r,(q,a)=>this.identity.logout(q,a,b.session))
    if(result.signedOut)res.clearCookie(sessionName,attributes)
    return result
  }
}

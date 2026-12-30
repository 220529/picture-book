import {Controller, Get, Post, Put, Delete, HttpCode, Param, Req} from '@nestjs/common'
import type {FastifyRequest as Request} from 'fastify'
import {SessionService} from './session.service.js'
import {Database} from '../adapters/db.js'
import * as relays from '../modules/relays.js'
import {reserveProbe,completeProbe} from '../modules/relay-probes.js'
import {Identity} from '../modules/identity.js'
import {requireThat} from '../modules/common.js'
import {allocate,catalog} from '../modules/models.js'
import {backupStatus} from '../modules/backup.js'
import * as generation from '../modules/generation.js'

@Controller('api')
export class AdminController {
  constructor(private readonly session:SessionService, private readonly identity:Identity, private readonly db:Database) {}

  @Get('invites')
  invitations(@Req() r:Request){return this.session.run(r,(q,a)=>{
    requireThat(a.role==='admin',403)
    return q.rows('SELECT id,expires_at FROM invitations WHERE library_id=$1 AND expires_at>now() ORDER BY expires_at',a.library)
  })}
  @Delete('invites/:id')
  revokeInvite(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>this.identity.revokeInvite(q,a,key))}
  @Get('admin/backups')
  backups(@Req() r:Request){return this.session.run(r,(q,a)=>{
    requireThat(a.role==='admin'&&a.superuser,403)
    return backupStatus(q)
  })}
  @Get('admin/audit')
  events(@Req() r:Request){return this.session.run(r,(q,a)=>{
    requireThat(a.role==='admin',403)
    return q.rows(`SELECT u.login,e.action,e.occurred_at FROM audit_events e JOIN accounts u ON u.id=e.actor_id
      WHERE e.library_id=$1 ORDER BY e.id DESC LIMIT 100`,a.library)
  })}
  @Post('invites')
  invite(@Req() r:Request) {return this.session.run(r,(q,a)=>this.identity.invite(q,a,r.body))}
  @Get('admin/relays')
  relays(@Req() r:Request){return this.session.run(r,relays.services)}
  @Put('admin/relays')
  save(@Req() r:Request){return this.session.run(r,(q,a)=>relays.saveService(q,a,r.body),true)}
  @Delete('admin/relays')
  remove(@Req() r:Request){return this.session.run(r,(q,a)=>relays.removeService(q,a,r.body),true)}
  @Post('admin/relays/discover') @HttpCode(200)
  async discover(@Req() r:Request){
    return relays.listModels(await this.session.run(r,(q,a)=>relays.discoveryGrant(q,a,r.body)))
  }
  @Post('admin/relays/probe') @HttpCode(200)
  async probe(@Req() r:Request){
    return completeProbe(this.db,await this.session.run(r,(q,a)=>reserveProbe(q,a,r.body)))
  }
  @Get('admin/models')
  catalog(@Req() r:Request){return this.session.run(r,(q,a)=>catalog(q,a,true))}
  @Put('models/:code')
  configure(@Req() r:Request,@Param('code') code:string) {return this.session.run(r,(q,a)=>this.identity.configure(q,a,code,r.body))}
  @Put('budgets/:id')
  allocate(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>allocate(q,a,key,r.body))}
  @Get('members')
  members(@Req() r:Request) {
    return this.session.run(r,(q,a)=>{
      requireThat(a.role==='admin',403)
      return q.rows(`SELECT u.id,u.login,m.role,m.daily_images,m.daily_text,m.daily_fen,m.models,m.disabled FROM accounts u
        JOIN memberships m ON m.user_id=u.id WHERE m.library_id=$1 ORDER BY u.login`,a.library)
    })
  }
  @Post('members/:id/disable') @HttpCode(200)
  disable(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>generation.disable(q,a,key))}
}

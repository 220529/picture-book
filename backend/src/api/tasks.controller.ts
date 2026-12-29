import {Controller, Get, Post, HttpCode, Param, Req} from '@nestjs/common'
import type {FastifyRequest as Request} from 'fastify'
import {SessionService} from './session.service.js'
import {requireThat} from '../modules/common.js'
import {usage,receipts} from '../modules/meter.js'
import {queueStatus} from '../modules/queue.js'
import * as generation from '../modules/generation.js'
import {copyImage} from '../modules/copies.js'

@Controller('api')
export class TasksController {
  constructor(private readonly session:SessionService) {}

  @Post('works/:id/draws') @HttpCode(202)
  draw(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>generation.enqueue(q,a,key,r.body))}
  @Post('works/:id/copies') @HttpCode(202)
  copy(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>copyImage(q,a,key,r.body))}
  @Get('jobs/:id')
  job(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>generation.status(q,a,key))}
  @Post('jobs/:id/cancel') @HttpCode(200)
  cancel(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>generation.cancel(q,a,key))}
  @Get('usage')
  mine(@Req() r:Request){return this.session.run(r,usage)}
  @Get('admin/usage')
  totals(@Req() r:Request){return this.session.run(r,(q,a)=>{
    requireThat(a.role==='admin',403)
    return usage(q,a,true)
  })}
  @Get('receipts')
  receipts(@Req() r:Request){return this.session.run(r,receipts)}
  @Get('admin/receipts')
  allReceipts(@Req() r:Request){return this.session.run(r,(q,a)=>receipts(q,a,true))}
  @Get('admin/reviews')
  pending(@Req() r:Request) {return this.session.run(r,(q,a)=>generation.pending(q,a))}
  @Get('admin/queue')
  queue(@Req() r:Request) {return this.session.run(r,queueStatus)}
  @Post('admin/reviews/:id') @HttpCode(200)
  review(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>generation.review(q,a,key,r.body))}
}

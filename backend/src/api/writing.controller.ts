import {Controller, Get, Post, Delete, HttpCode, Param, Req} from '@nestjs/common'
import type {FastifyRequest as Request} from 'fastify'
import {SessionService} from './session.service.js'
import {Database} from '../adapters/db.js'
import {chats} from '../modules/chats.js'
import * as writing from '../modules/writing.js'

@Controller('api')
export class WritingController {
  constructor(private readonly session:SessionService, private readonly db:Database) {}

  @Post('writing') @HttpCode(200)
  async write(@Req() r:Request){
    return writing.complete(this.db,await this.session.run(r,(q,a)=>writing.begin(q,a,r.body)))
  }
  @Post('chats/:action') @HttpCode(200)
  threads(@Req() r:Request,@Param('action') action:string){return this.session.run(r,(q,a)=>chats(q,a,action,r.body))}
  @Get(['conversation','conversation/:id'])
  conversation(@Req() r:Request,@Param('id') key?:string){return this.session.run(r,(q,a)=>writing.history(q,a,key))}
  @Delete(['conversation','conversation/:id'])
  clearHistory(@Req() r:Request,@Param('id') key?:string){return this.session.run(r,(q,a)=>writing.clearHistory(q,a,key))}
}

import {Controller, Get, Post, HttpCode, Param, Req, StreamableFile} from '@nestjs/common'
import type {FastifyRequest as Request} from 'fastify'
import {SessionService} from './session.service.js'
import {FileStore} from '../adapters/storage.js'
import * as delivery from '../modules/delivery.js'

@Controller('api')
export class ExportsController {
  constructor(private readonly session:SessionService, private readonly files:FileStore) {}

  @Post('exports') @HttpCode(202)
  export(@Req() r:Request) {return this.session.run(r,(q,a)=>delivery.requestExport(q,a,r.body))}
  @Get('exports/:id')
  delivery(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>delivery.delivery(q,a,key))}
  @Get('exports/:id/download')
  async download(@Req() r:Request,@Param('id') key:string) {
    const row=await this.session.run(r,(q,a)=>delivery.delivery(q,a,key,true))
    return new StreamableFile(await this.files.getStream(row.id,row.checksum),
      {type:'application/zip',length:row.bytes,disposition:'attachment; filename="picture-book.zip"'})
  }
}

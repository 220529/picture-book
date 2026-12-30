import {Controller, Get, Post, Put, Delete, HttpCode, Param, Req, StreamableFile} from '@nestjs/common'
import type {FastifyRequest as Request} from 'fastify'
import {SessionService} from './session.service.js'
import {FileStore,imageLimit} from '../adapters/storage.js'
import * as generation from '../modules/generation.js'
import * as works from '../modules/works.js'
import * as versions from '../modules/versions.js'
import * as sync from '../modules/sync.js'
import * as library from '../modules/library.js'

@Controller('api')
export class BooksController {
  constructor(private readonly session:SessionService, private readonly files:FileStore) {}

  @Get('sync/drafts/:scope')
  draft(@Req() r:Request,@Param('scope') scope:string){return this.session.run(r,(q,a)=>sync.draft(q,a,scope))}
  @Put('sync/drafts/:scope')
  saveDraft(@Req() r:Request,@Param('scope') scope:string){return this.session.run(r,(q,a)=>sync.draft(q,a,scope,r.body),scope==='new')}
  @Put('sync/defaults')
  defaults(@Req() r:Request){return this.session.run(r,(q,a)=>sync.defaults(q,a,r.body),true)}
  @Put('works/:id/formats')
  formats(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>sync.formats(q,a,key,r.body))}
  @Get('works/:id/history')
  history(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>versions.history(q,a,key))}
  @Post('works/:id/restore') @HttpCode(200)
  restore(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>versions.restore(q,a,key,r.body))}
  @Get('works/:id/history/:asset')
  async previous(@Req() r:Request,@Param('id') key:string,@Param('asset') asset:string){
    const row=await this.session.run(r,(q,a)=>versions.historicalImage(q,a,key,asset))
    return new StreamableFile(await this.files.getStream(row.id,row.checksum,imageLimit),{type:'image/png',length:row.bytes})
  }

  @Get('preferences/:scope')
  prefs(@Req() r:Request,@Param('scope') scope:string){return this.session.run(r,(q,a)=>library.preferences(q,a,scope))}
  @Put('preferences/:scope')
  updatePrefs(@Req() r:Request,@Param('scope') scope:string){return this.session.run(r,(q,a)=>library.preferences(q,a,scope,r.body),true)}
  @Put('works/:id/page')
  page(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>library.edit(q,a,key,r.body))}
  @Put('works/:id/reference')
  reference(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>library.reference(q,a,key,r.body))}
  @Get('works/:id/info')
  info(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>library.info(q,a,key))}
  @Put('works/:id/options')
  options(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>library.options(q,a,key,r.body))}
  @Post('works/:id/publish') @HttpCode(200)
  publish(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>library.publish(q,a,key,r.body))}
  @Post('works/:id/unadopt') @HttpCode(200)
  unadopt(@Req() r:Request,@Param('id') key:string){return this.session.run(r,(q,a)=>library.undoTrial(q,a,key,r.body))}
  @Get('works')
  list(@Req() r:Request) {return this.session.run(r,(q,a)=>works.list(q,a,false))}
  @Get('admin/works')
  all(@Req() r:Request) {return this.session.run(r,(q,a)=>works.list(q,a,true))}
  @Post('works')
  create(@Req() r:Request) {return this.session.run(r,(q,a)=>works.save(q,a,r.body,undefined,r.headers['x-book-operation']),true)}
  @Get('works/:id')
  detail(@Req() r:Request,@Param('id') key:string) {
    return this.session.run(r,async(q,a)=>{
      const book=await works.detail(q,a,key)
      const job=book.editable?await generation.unfinished(q,a,book.id):undefined
      return {...book,job}
    })
  }
  @Get('works/:id/result')
  result(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>works.detail(q,a,key,true))}
  @Put('works/:id/draft')
  save(@Req() r:Request,@Param('id') key:string) {
    return this.session.run(r,(q,a)=>works.save(q,a,r.body,{edit:key},r.headers['x-book-operation']))
  }
  @Put('works/:id/progress')
  progress(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>works.progress(q,a,key,r.body))}
  @Put('works/:id/sample')
  sample(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>works.sample(q,a,key,r.body))}
  @Post('works/:id/apply-settings')
  apply(@Req() r:Request,@Param('id') key:string) {
    return this.session.run(r,(q,a)=>works.save(q,a,r.body,{sample:key},r.headers['x-book-operation']))
  }
  @Post('works/:id/confirm') @HttpCode(200)
  confirm(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>works.confirm(q,a,key,r.body))}
  @Post('works/:id/adopt') @HttpCode(200)
  adopt(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>works.adopt(q,a,key,r.body))}
  @Post('works/remove') @HttpCode(202)
  batchRemove(@Req() r:Request){return this.session.run(r,(q,a)=>works.removeBatch(q,a,r.body))}
  @Delete('works/:id') @HttpCode(202)
  remove(@Req() r:Request,@Param('id') key:string) {
    return this.session.run(r,(q,a)=>works.remove(q,a,key,r.headers['if-match']))
  }
  @Get('cleanups/:id')
  cleanup(@Req() r:Request,@Param('id') key:string) {return this.session.run(r,(q,a)=>works.cleanupStatus(q,a,key))}
  @Get('works/:id/covers/:asset')
  async cover(@Req() r:Request,@Param('id') key:string,@Param('asset') asset:string){
    const row=await this.session.run(r,(q,a)=>works.preview(q,a,key,asset))
    const data=row.thumbnail??await this.files.getStream(row.id,row.checksum,imageLimit)
    return new StreamableFile(data,{type:'image/png',length:row.thumbnail?.length??row.bytes})
  }
  @Get('works/:id/originals/:asset')
  async original(@Req() r:Request,@Param('id') key:string,@Param('asset') asset:string){
    const row=await this.session.run(r,(q,a)=>works.original(q,a,key,asset))
    return new StreamableFile(await this.files.getStream(row.id,row.checksum,imageLimit),
      {type:'image/png',length:row.bytes})
  }
  @Get('works/:id/images/:asset')
  async image(@Req() r:Request,@Param('id') key:string,@Param('asset') asset:string) {
    const row=await this.session.run(r,(q,a)=>works.preview(q,a,key,asset))
    return new StreamableFile(await this.files.getStream(row.id,row.checksum,imageLimit),
      {type:'image/png',length:row.bytes})
  }
}

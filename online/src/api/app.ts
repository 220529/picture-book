import 'reflect-metadata'
import { readFile } from 'node:fs/promises'
import { Catch,Controller,Delete,Get,Header,HttpCode,Module,Param,Post,Put,Req,Res,StreamableFile } from '@nestjs/common'
import type { ArgumentsHost } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter,type NestFastifyApplication } from '@nestjs/platform-fastify'
import cookie from '@fastify/cookie'
import type { FastifyReply,FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Database,type Query } from '../adapters/db.js'
import { FileStore,imageLimit } from '../adapters/storage.js'
import { Refused,requireThat,type Actor } from '../modules/common.js'
import { csrf,Identity } from '../modules/identity.js'
import * as works from '../modules/works.js'
import * as generation from '../modules/generation.js'
import { copyImage } from '../modules/copies.js'
import { queueStatus } from '../modules/queue.js'
import * as delivery from '../modules/delivery.js'

const sessionName='__Host-picture'
const attributes={secure:true,httpOnly:true,sameSite:'lax' as const,path:'/'}
const value=(r:FastifyRequest)=>r.cookies[sessionName]??''
type Request=FastifyRequest
type Reply=FastifyReply

@Catch(Refused,z.ZodError)
class ProblemFilter {
  catch(e:Refused|z.ZodError,ctx:ArgumentsHost) {
    const res=ctx.switchToHttp().getResponse<Reply>()
    const status=e instanceof Refused?e.status:400
    res.code(status).send({status,message:e instanceof Refused?e.message:'请检查输入内容'})
  }
}

@Controller('api')
class Api {
  constructor(private db:Database, private identity:Identity, private files:FileStore) {}
  private withUser<T>(r:Request,run:(q:Query,a:Actor)=>Promise<T>) {
    const token=value(r)
    const write=r.method!=='GET' && r.method!=='HEAD'
    return this.db.tx(async q=>{
      const a=await this.identity.authenticate(q,token,write)
      if(write)requireThat(r.headers['x-book-csrf']===csrf(token),403,'会话已变化，请刷新')
      return run(q,a)
    })
  }
  private async issue(r:Request,res:Reply,activate:boolean) {
    await this.identity.throttle(this.db,r.ip,r.body)
    const result=await this.db.tx(q=>activate?this.identity.activate(q,r.body,value(r)):
      this.identity.login(q,r.body,value(r)))
    res.setCookie(sessionName,result.value,attributes)
    return {authenticated:true}
  }
  @Post('activate') @HttpCode(200)
  activate(@Req() r:Request,@Res({passthrough:true}) res:Reply) { return this.issue(r,res,true) }
  @Post('login') @HttpCode(200)
  login(@Req() r:Request,@Res({passthrough:true}) res:Reply) { return this.issue(r,res,false) }
  @Get('me')
  me(@Req() r:Request) {
    return this.withUser(r,async(q,a)=>({
      id:a.user,login:a.login,role:a.role,managesModels:a.superuser,session:a.session,
      csrf:csrf(value(r)),model:'mock',enabled:(await q.one('SELECT enabled FROM model_settings'))?.enabled
    }))
  }
  @Get('sessions')
  sessions(@Req() r:Request) {
    return this.withUser(r,(q,a)=>q.rows(`SELECT id,issued_at,active_at,id=$2 AS current FROM sessions
      WHERE user_id=$1 AND issued_at>now()-interval '30 days' ORDER BY active_at DESC`,a.user,a.session))
  }
  @Post('logout') @HttpCode(200)
  async logout(@Req() r:Request,@Res({passthrough:true}) res:Reply) {
    const b=z.strictObject({session:z.string().optional()}).parse(r.body)
    const result=await this.withUser(r,(q,a)=>this.identity.logout(q,a,b.session))
    if(result.signedOut)res.clearCookie(sessionName,attributes)
    return result
  }
  @Post('invites')
  invite(@Req() r:Request) {return this.withUser(r,(q,a)=>this.identity.invite(q,a,r.body))}
  @Put('models/mock')
  configure(@Req() r:Request) {return this.withUser(r,(q,a)=>this.identity.configure(q,a,r.body))}
  @Get('members')
  members(@Req() r:Request) {
    return this.withUser(r,(q,a)=>{
      requireThat(a.role==='admin',403)
      return q.rows(`SELECT u.id,u.login,m.role,m.daily_images,m.disabled FROM accounts u
        JOIN memberships m ON m.user_id=u.id WHERE m.library_id=$1 ORDER BY u.login`,a.library)
    })
  }
  @Post('members/:id/disable') @HttpCode(200)
  disable(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>generation.disable(q,a,key))}
  @Get('works')
  list(@Req() r:Request) {return this.withUser(r,(q,a)=>works.list(q,a,false))}
  @Get('admin/works')
  all(@Req() r:Request) {return this.withUser(r,(q,a)=>works.list(q,a,true))}
  @Post('works')
  create(@Req() r:Request) {return this.withUser(r,(q,a)=>works.save(q,a,r.body,undefined,r.headers['x-book-operation']))}
  @Get('works/:id')
  detail(@Req() r:Request,@Param('id') key:string) {
    return this.withUser(r,async(q,a)=>{
      const book=await works.detail(q,a,key)
      const job=book.editable?await generation.unfinished(q,a,book.id):undefined
      return {...book,job}
    })
  }
  @Get('works/:id/result')
  result(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>works.detail(q,a,key,true))}
  @Put('works/:id/draft')
  save(@Req() r:Request,@Param('id') key:string) {
    return this.withUser(r,(q,a)=>works.save(q,a,r.body,{edit:key},r.headers['x-book-operation']))
  }
  @Put('works/:id/progress')
  progress(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>works.progress(q,a,key,r.body))}
  @Put('works/:id/sample')
  sample(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>works.sample(q,a,key,r.body))}
  @Post('works/:id/apply-settings')
  apply(@Req() r:Request,@Param('id') key:string) {
    return this.withUser(r,(q,a)=>works.save(q,a,r.body,{sample:key},r.headers['x-book-operation']))
  }
  @Post('works/:id/confirm') @HttpCode(200)
  confirm(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>works.confirm(q,a,key,r.body))}
  @Post('works/:id/adopt') @HttpCode(200)
  adopt(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>works.adopt(q,a,key,r.body))}
  @Delete('works/:id') @HttpCode(202)
  remove(@Req() r:Request,@Param('id') key:string) {
    return this.withUser(r,(q,a)=>works.remove(q,a,key,r.headers['if-match']))
  }
  @Get('cleanups/:id')
  cleanup(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>works.cleanupStatus(q,a,key))}
  @Get('works/:id/images/:asset')
  async image(@Req() r:Request,@Param('id') key:string,@Param('asset') asset:string) {
    const row=await this.withUser(r,(q,a)=>works.preview(q,a,key,asset))
    return new StreamableFile(await this.files.getStream(row.id,row.checksum,imageLimit),
      {type:'image/png',length:row.bytes})
  }
  @Post('works/:id/draws') @HttpCode(202)
  draw(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>generation.enqueue(q,a,key,r.body))}
  @Post('works/:id/copies') @HttpCode(202)
  copy(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>copyImage(q,a,key,r.body))}
  @Get('jobs/:id')
  job(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>generation.status(q,a,key))}
  @Post('jobs/:id/cancel') @HttpCode(200)
  cancel(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>generation.cancel(q,a,key))}
  @Get('admin/reviews')
  pending(@Req() r:Request) {return this.withUser(r,(q,a)=>generation.pending(q,a))}
  @Get('admin/queue')
  queue(@Req() r:Request) {return this.withUser(r,queueStatus)}
  @Post('admin/reviews/:id') @HttpCode(200)
  review(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>generation.review(q,a,key,r.body))}
  @Post('exports') @HttpCode(202)
  export(@Req() r:Request) {return this.withUser(r,(q,a)=>delivery.requestExport(q,a,r.body))}
  @Get('exports/:id')
  delivery(@Req() r:Request,@Param('id') key:string) {return this.withUser(r,(q,a)=>delivery.delivery(q,a,key))}
  @Get('exports/:id/download')
  async download(@Req() r:Request,@Param('id') key:string) {
    const row=await this.withUser(r,(q,a)=>delivery.delivery(q,a,key,true))
    return new StreamableFile(await this.files.getStream(row.id,row.checksum),
      {type:'application/zip',length:row.bytes,disposition:'attachment; filename="picture-book.zip"'})
  }
}

@Controller()
class LocalPage {
  @Get() @Header('Content-Type','text/html; charset=utf-8')
  home(){return readFile(new URL('../web/index.html',import.meta.url),'utf8')}
  @Get('app.js') @Header('Content-Type','text/javascript; charset=utf-8')
  js(){return readFile(new URL('../web/app.js',import.meta.url),'utf8')}
  @Get('app.css') @Header('Content-Type','text/css; charset=utf-8')
  css(){return readFile(new URL('../web/app.css',import.meta.url),'utf8')}
  @Get('watercolor.webp') @Header('Content-Type','image/webp')
  async art(){return new StreamableFile(await readFile(new URL('../web/watercolor.webp',import.meta.url)))}
}

export async function start(db:Database,files:FileStore,port=0) {
  @Module({controllers:[Api,LocalPage],providers:[
    {provide:Database,useValue:db},{provide:FileStore,useValue:files},{provide:Identity,useValue:new Identity()}
  ]})
  class OnlineModule {}
  const app=await NestFactory.create<NestFastifyApplication>(
    OnlineModule,new FastifyAdapter({bodyLimit:2*1024*1024}),{logger:false,abortOnError:false})
  await app.register(cookie)
  app.useGlobalFilters(new ProblemFilter())
  let origin=''
  app.getHttpAdapter().getInstance().addHook('onRequest',async (req,res)=>{
    res.headers({'cache-control':'private, no-store','x-content-type-options':'nosniff',
      'referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin',
      'content-security-policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"})
    const write=!['GET','HEAD'].includes(req.method)
    if('http://'+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin) ||
      (write && (req.headers.origin!==origin || req.headers['x-book-request']!=='1' ||
         req.headers['content-type']?.split(';')[0]!=='application/json'))) {
      return res.code(403).send({message:'请从本站访问'})
    }
  })
  await app.listen(port,'127.0.0.1')
  origin=await app.getUrl()
  return {origin,close:()=>app.close()}
}

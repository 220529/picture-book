import {gzipSync,brotliCompressSync,constants} from 'node:zlib'
import {readFile,readdir} from 'node:fs/promises'
import {Controller,Get,Header,Param,Req,Res,StreamableFile} from '@nestjs/common'
import type {FastifyReply as Reply,FastifyRequest as Request} from 'fastify'
import {requireThat} from '../modules/common.js'

@Controller()
export class WebController {
  @Get() @Header('Content-Type','text/html; charset=utf-8')
  home(){return readFile(new URL('../web/index.html',import.meta.url),'utf8')}
  private cache=new Map<string,Promise<{plain:Buffer;gzip:Buffer;br:Buffer}>>()
  private async asset(name:string,type:string,r:Request,res:Reply){
    let contents=this.cache.get(name)
    if(!contents){
      contents=readFile(new URL('../web/'+name,import.meta.url)).then(plain=>({
        plain,gzip:gzipSync(plain),br:brotliCompressSync(plain,{params:{[constants.BROTLI_PARAM_QUALITY]:6}})
      }))
      this.cache.set(name,contents)
    }
    const encodings=r.headers['accept-encoding']?.split(',').map(s=>s.trim())??[]
    const encoding=encodings.includes('br')?'br':encodings.includes('gzip')?'gzip':'plain'
    const data=(await contents)[encoding]
    res.header('Vary','Accept-Encoding')
    if(encoding!=='plain')res.header('Content-Encoding',encoding)
    return new StreamableFile(data,{type,length:data.length})
  }
  @Get('app.js')
  js(@Req() r:Request,@Res({passthrough:true}) res:Reply){return this.asset('app.js','text/javascript; charset=utf-8',r,res)}
  @Get(['logo.svg','story-hill.svg'])
  svg(@Req() r:Request,@Res({passthrough:true}) res:Reply){
    return this.asset(r.url.split('?')[0]==='/logo.svg'?'logo.svg':'story-hill.svg','image/svg+xml',r,res)
  }
  private files=readdir(new URL('../web/assets/',import.meta.url))
  @Get('assets/:file')
  async resource(@Param('file') file:string,@Req() r:Request,@Res({passthrough:true}) res:Reply){
    const types:Record<string,string>={js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',webp:'image/webp',svg:'image/svg+xml',png:'image/png'}
    const type=types[file.split('.').pop()!]
    requireThat(type&&/^[\w.-]+$/.test(file)&&(await this.files).includes(file),404)
    res.header('Cache-Control','private, max-age=31536000, immutable')
    return this.asset('assets/'+file,type,r,res)
  }
}

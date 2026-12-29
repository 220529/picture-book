import 'reflect-metadata'
import { Body, Catch, Controller, Get, Headers, HttpCode, Module, Param, Post } from '@nestjs/common'
import type { ArgumentsHost } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { FastifyReply } from 'fastify'
import { Refused, Studio } from './service.js'

@Catch(Refused)
class Filter {
  catch(error: Refused, ctx: ArgumentsHost) {
    ctx.switchToHttp().getResponse<FastifyReply>().code(error.status).send({ status: error.status })
  }
}

@Controller('works')
class Works {
  constructor(private readonly studio: Studio) {}

  @Get(':id')
  get(@Headers('authorization') token: string, @Param('id') id: string) {
    return this.studio.read(token,id)
  }

  @Post(':id/reference-check')
  @HttpCode(200)
  reference(@Headers('authorization') token: string, @Param('id') id: string, @Body() body: unknown) {
    return this.studio.reference(token,id,body)
  }

  @Post(':id/draws')
  @HttpCode(202)
  draw(@Headers('authorization') token: string, @Param('id') id: string, @Body() input: unknown) {
    return this.studio.draw(token,id,input)
  }
}

export async function start(studio: Studio) {
  @Module({ controllers: [Works], providers: [{ provide: Studio, useValue: studio }] })
  class ProbeModule {}
  const app = await NestFactory.create<NestFastifyApplication>(
    ProbeModule, new FastifyAdapter(), { logger: false, abortOnError: false })
  app.useGlobalFilters(new Filter())
  app.getHttpAdapter().getInstance().addContentTypeParser('application/octet-stream',
    (_req,stream,done) => done(null,stream))
  await app.listen(0,'127.0.0.1')
  return { url: await app.getUrl(), close: () => app.close() }
}

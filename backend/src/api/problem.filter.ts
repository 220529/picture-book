import {Catch,type ArgumentsHost,type ExceptionFilter} from '@nestjs/common'
import type {FastifyReply as Reply} from 'fastify'
import {z} from 'zod'
import {Refused} from '../modules/common.js'

@Catch(Refused,z.ZodError)
export class ProblemFilter implements ExceptionFilter {
  catch(e:Refused|z.ZodError,ctx:ArgumentsHost) {
    const res=ctx.switchToHttp().getResponse<Reply>()
    const status=e instanceof Refused?e.status:400
    res.code(status).send({status,message:e instanceof Refused?e.message:'请检查输入内容'})
  }
}

import { createHash } from 'node:crypto'

import {z} from 'zod'

// 每个能力声明自己的选项。类型、管理接口和派发测试共用同一份定义。
export const modelOptions={
  text:z.strictObject({effort:z.enum(['minimal','low','medium','high','xhigh']).optional()}),
  image:z.strictObject({quality:z.enum(['auto','low','medium','high'])})
}
export type Kind=keyof typeof modelOptions
export const modelKind=z.enum(Object.keys(modelOptions) as [Kind,...Kind[]])
export type Profile={code:string;kind:Kind;version:string;fen:number;remote:boolean;label?:string;
  options?:Partial<z.infer<typeof modelOptions.text> & z.infer<typeof modelOptions.image>>}
const local:Profile[]=[
  {code:'mock',kind:'image',version:'local-1',fen:0,remote:false},
  {code:'sketch',kind:'image',version:'local-2',fen:0,remote:false},
  {code:'writer',kind:'text',version:'local-1',fen:0,remote:false}
]

// 静态模拟器和可选的环境变量配置。数据库中的中转服务另由 relay-profiles 加载。
export function profiles():Profile[]{
  if(process.env.PB_STAGE==='test'||process.env.PB_ALLOW_MODELS!=='yes')return local
  const result=[...local]
  for(const kind of ['image','text'] as const){
    const id=process.env['PB_'+kind.toUpperCase()+'_MODEL']
    const fen=Number(process.env['PB_'+kind.toUpperCase()+'_FEN'])
    if(!id||!Number.isSafeInteger(fen)||fen<1||fen>100000||!/^[a-zA-Z0-9_.-]{1,96}$/.test(id))continue
    const version=createHash('sha256').update(JSON.stringify([kind,id,fen,process.env.PB_MODEL_HOST])).digest('hex').slice(0,16)
    result.push({code:kind+'-'+version,kind,version,fen,remote:true})
  }
  return result
}

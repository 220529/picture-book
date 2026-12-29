import { createHash } from 'node:crypto'

export type Profile={code:string;kind:'image'|'text';version:string;fen:number;remote:boolean}
const local:Profile[]=[
  {code:'mock',kind:'image',version:'local-1',fen:0,remote:false},
  {code:'sketch',kind:'image',version:'local-2',fen:0,remote:false},
  {code:'writer',kind:'text',version:'local-1',fen:0,remote:false}
]

// 真实服务只接受部署端预先指定的接入点和协议。测试进程不读取真实服务配置。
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

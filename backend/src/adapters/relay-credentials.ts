import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,lstatSync,writeFileSync} from 'node:fs'
import {isAbsolute} from 'node:path'
import {statePath} from './runtime.js'
import {Refused,requireThat} from '../modules/common.js'

// 开发时与 API、Worker 共用本机文件。隔离环境由运维单独提供，测试只使用进程内随机值。
const ephemeral=randomBytes(32)
function master(create:boolean){
  if(process.env.PB_STAGE==='test')return ephemeral
  const local=process.env.PB_STAGE==='development'
  const file=local?statePath('relay.master'):process.env.PB_RELAY_KEY_FILE
  if(!file||(!local&&!isAbsolute(file)))throw Error()
  if(local&&create){
    mkdirSync('.runtime',{recursive:true,mode:0o700})
    try{writeFileSync(file,randomBytes(32),{mode:0o600,flag:'wx'})}
    catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
  }
  const stat=lstatSync(file)
  if(!stat.isFile()||stat.size!==32||stat.mode&0o077||stat.uid!==process.getuid?.())throw Error()
  return readFileSync(file)
}
const unavailable=()=>new Refused(503,'无法读取中转密钥，请核对服务端主密钥文件和权限')
export function seal(id:string,base:string,key:string,create:boolean){
  try{
    const iv=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',master(create),iv)
    cipher.setAAD(Buffer.from(id+'\n'+base))
    return Buffer.concat([iv,cipher.update(key,'utf8'),cipher.final(),cipher.getAuthTag()])
  }catch{throw unavailable()}
}
export function openKey(id:string,base:string,bytes:Buffer){
  try{
    const decipher=createDecipheriv('aes-256-gcm',master(false),bytes.subarray(0,12))
    decipher.setAAD(Buffer.from(id+'\n'+base))
    decipher.setAuthTag(bytes.subarray(-16))
    return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString('utf8')
  }catch{throw unavailable()}
}

export function relayAllowed(){
  switch(process.env.PB_STAGE){
    case 'test':return process.env.PB_RELAY_TEST_FIXTURE==='yes'
    case 'development':return process.env.PB_ALLOW_RELAYS!=='no'
    case 'isolated':return process.env.PB_ALLOW_MODELS==='yes'
    default:return false
  }
}
export function normalizeBase(input:string){
  let u:URL
  try{u=new URL(input)}catch{throw new Refused(400,'请输入完整的 HTTPS 中转地址')}
  requireThat(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&
    /^https:\/\/[A-Za-z0-9.-]+(?::443)?(?:\/[A-Za-z0-9_.~-]+)*\/?$/.test(input)&&
    !input.split('/').some(part=>part==='.'||part==='..')&&
    /^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z][a-z0-9-]{1,62}$/.test(u.hostname)&&
    !/\.(?:localhost|local|internal|lan|home|arpa)$/.test(u.hostname),
    400,'请使用 HTTPS 公网域名，可含接口路径，请勿填写端口、参数或凭据')
  return u.origin+(u.pathname==='/'?'/v1':u.pathname.replace(/\/$/,''))
}
export type Connection={base:string;key:string}

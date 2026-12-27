import {randomUUID,randomBytes,createHash,createHmac,createCipheriv,createDecipheriv,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'

export const uuid=()=>randomUUID()
export const token=()=>randomBytes(32).toString('base64url')
export const digest=value=>createHash('sha256').update(value).digest('hex')
export const csrf=value=>createHmac('sha256',value).update('picture-book:csrf').digest('base64url')

const derive=promisify(scrypt)
const options={N:32768,r:8,p:3,maxmem:64*1024*1024}
export async function passwordHash(password) {
  const salt=token()
  const result=await derive(password,salt,32,options)
  return 's1.'+salt+'.'+result.toString('base64url')
}
export async function matches(password,hash) {
  const [version,salt,encoded]=hash?.split('.')??[]
  const actual=await derive(password,salt??'unused',32,options)
  return version==='s1' && timingSafeEqual(actual,Buffer.from(encoded,'base64url'))
}

// 只在初始化和 API 进程加载验证器密钥。密文与账号绑定。
export async function factors(secret) {
  const key=Buffer.from(secret??'','base64')
  if(key.length!==32) throw Error('需要独立的 32 字节 BOOK_FACTOR_KEY（Base64）')
  const {TOTP,Secret}=await import('otpauth')
  return {
    enroll(user) {
      const seed=new Secret({size:20}).base32
      const iv=randomBytes(12)
      const cipher=createCipheriv('aes-256-gcm',key,iv)
      cipher.setAAD(Buffer.from(user))
      const body=Buffer.concat([cipher.update(seed,'ascii'),cipher.final()])
      return {seed,encrypted:Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64')}
    },
    step(user,encrypted,code) {
      if(!/^\d{6}$/.test(code)) return null
      const bytes=Buffer.from(encrypted,'base64')
      const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
      cipher.setAAD(Buffer.from(user))
      cipher.setAuthTag(bytes.subarray(12,28))
      const seed=Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('ascii')
      const otp=new TOTP({secret:seed,period:30,digits:6,algorithm:'SHA1'})
      const now=Date.now()
      const delta=otp.validate({token:code,timestamp:now,window:1})
      return delta===null ? null : Math.floor(now/30000)+delta
    }
  }
}

import {activate,authenticate,invite,login,logout,me,members,sessions,throttle,type Factors} from './identity.ts'
import {admin,ensure,input,Problem,type Actor,type Database,type Query} from './domain.ts'
import {detail,grant,image,progress,publish,read,save,shelf} from './books.ts'
import {cancel,disable,enqueue,resolveReview,status} from './jobs.ts'
import {delivery,requestExport} from './exports.ts'
import {csrf,digest,uuid} from './security.mjs'

const cookie='__Host-picture='
const attributes='; Secure; HttpOnly; SameSite=Lax; Path=/'
type Request={method:string,path:string,headers:Record<string,string|undefined>,body?:unknown,source:string}
type Service={origin:string,model:string,db:Database,factors:Factors,objects:{stream(key:string):Promise<unknown>}}
type Result={file?:string,body?:unknown,logout?:boolean}
type Response={status:number,headers:Record<string,string>,body:unknown}
function unknownRoute():never {throw new Problem(404,'没有这个接口。')}

async function authorized(q:Query,a:Actor,r:Request,value:string,model:string):Promise<Result> {
  const [,root,resource,key='',sub='',num='',...extra]=r.path.split('/')
  if(root!=='api'||extra.length||r.path.endsWith('/')) unknownRoute()
  const path=r.method+' '+r.path
  const b=r.method==='GET'?{}:input(r.body)
  switch(path) {
    case 'GET /api/me':return {body:{...me(a,value),model:a.role==='reader'?undefined:model}}
    case 'GET /api/sessions':return {body:await sessions(q,a)}
    case 'POST /api/logout':{
      const body=await logout(q,a,b.session)
      return {body,logout:body.signedOut}
    }
    case 'POST /api/invitations':return {body:await invite(q,a,b)}
    case 'GET /api/members':return {body:await members(q,a)}
    case 'GET /api/audit':
      admin(a)
      return {body:await q.rows('SELECT action,actor_id,target_id,occurred_at FROM audit_events WHERE library_id=$1 ORDER BY occurred_at DESC LIMIT 100',a.library)}
    case 'GET /api/shelf':return {body:await shelf(q,a)}
    case 'POST /api/drafts':return {body:await save(q,a,b)}
    case 'POST /api/exports':return {body:await requestExport(q,a,String(b.release))}
  }
  if(!key) unknownRoute()
  if(num) {
    if(r.method==='GET' && sub==='pages' && (resource==='drafts'||resource==='releases'))
      return {file:await image(q,a,key,num,resource==='releases')}
    unknownRoute()
  }
  switch([r.method,resource,sub].join('/')) {
    case 'POST/members/disable':return {body:await disable(q,a,key)}
    case 'GET/drafts/':return {body:await detail(q,a,key)}
    case 'PUT/drafts/':return {body:await save(q,a,b,key)}
    case 'POST/editions/draws':return {body:await enqueue(q,a,key,b,model)}
    case 'POST/editions/releases':return {body:await publish(q,a,key,b)}
    case 'GET/jobs/':return {body:await status(q,a,key)}
    case 'POST/jobs/cancel':return {body:await cancel(q,a,key)}
    case 'POST/jobs/resolve':return {body:await resolveReview(q,a,key,b)}
    case 'GET/releases/':return {body:await read(q,a,key)}
    case 'PUT/releases/progress':return {body:await progress(q,a,key,b)}
    case 'POST/releases/grants':return {body:await grant(q,a,key,b)}
    case 'GET/exports/':return {body:await delivery(q,a,key)}
    case 'GET/exports/download':
      await delivery(q,a,key,true)
      return {file:'exports/'+key+'.zip'}
    default:unknownRoute()
  }
}

export function createApi({origin,model,db,factors,objects}:Service) {
  const site=new URL(origin)
  if(site.protocol!=='https:'||site.origin!==origin||!model) throw Error('需指定 HTTPS 站点和固定模型')
  return async (r:Request):Promise<Response>=>{
    const headers:Record<string,string>={
      'cache-control':'private, no-store','x-content-type-options':'nosniff',
      'cross-origin-resource-policy':'same-origin','referrer-policy':'no-referrer','x-request-id':uuid()
    }
    try {
      const h=r.headers
      ensure(h.host===site.host && (!h.origin||h.origin===origin) && (!h['sec-fetch-site']||['same-origin','none'].includes(h['sec-fetch-site'])),403,'请从本站打开。')
      const write=r.method!=='GET'
      if(write) ensure(h.origin===origin && h['x-book-request']==='1' && h['content-type']?.split(';')[0]==='application/json',403,'请在本站提交。')
      const value=h.cookie?.split(/;\s*/).find(part=>part.startsWith(cookie))?.slice(cookie.length)??''
      if(r.method==='POST' && (r.path==='/api/login'||r.path==='/api/activate')) {
        const b=input(r.body)
        await throttle(db,r.source,typeof b.login==='string'?b.login:'')
        const result=await db.tx(async q=>{
          const session=await (r.path==='/api/login'?login:activate)(q,b,factors)
          if(value) await q.exec('DELETE FROM sessions WHERE digest=$1',digest(value))
          return session
        })
        headers['set-cookie']=cookie+result.value+attributes
        return {status:200,headers,body:{recovery:result.recovery}}
      }
      const result=await db.tx(async q=>{
        const a=await authenticate(q,value,write)
        if(write) ensure(h['x-book-csrf']===csrf(value),403,'会话已变化，请刷新。')
        return authorized(q,a,r,value,model)
      })
      if(result.logout) headers['set-cookie']=cookie+attributes+'; Max-Age=0'
      if(result.file) {
        const zip=result.file.endsWith('.zip')
        headers['content-type']=zip?'application/zip':'image/webp'
        if(zip) headers['content-disposition']='attachment; filename="picture-book.zip"'
        return {status:200,headers,body:await objects.stream(result.file)}
      }
      return {status:200,headers,body:result.body}
    } catch(e) {
      delete headers['content-type']
      delete headers['content-disposition']
      if(e instanceof Problem) return {status:e.status,headers,body:{error:e.message,requestId:headers['x-request-id']}}
      console.error('请求处理失败',headers['x-request-id'])
      return {status:500,headers,body:{error:'服务暂时不可用。',requestId:headers['x-request-id']}}
    }
  }
}

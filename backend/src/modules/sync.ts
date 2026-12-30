import {z} from 'zod'
import type {Query} from '../adapters/db.js'
import {current,found,id,revision,requireThat,type Actor} from './common.js'
import {own} from './works.js'
import {format,presentation} from './presentation.js'

const line=z.string().max(80)
const drawing=z.strictObject({model:line,provider:line,automatic:z.boolean().optional(),concurrency:z.number().int().min(1).max(100),
  size:presentation.shape.size,quality:presentation.shape.quality,format:format.optional()})
const text=presentation.pick({audience:true,layout:true,freedom:true,adapt:true,prefix:true,pageEnds:true,targetPages:true})
  .extend({style:z.number().int().min(0).max(99),title:z.string().max(200),story:z.string().max(72000),cast:z.string().max(2000).optional()})
const scratch=z.strictObject({base:id.nullable(),token:id,revision:revision.optional(),payload:z.strictObject({
  text,choice:drawing.optional(),original:z.string().max(72000).optional()
}).nullable()})

// 清空后保留令牌，断线中的旧标签不能把已经提交的草稿重新写回来。
export async function draft(q:Query,a:Actor,key:string,raw?:unknown){
  const row=key==='new'?undefined:await own(q,a,key)
  const existing=found(row?await q.one('SELECT scratch,options FROM picture_books WHERE work_id=$1',row.id):
    await q.one('SELECT scratch FROM memberships WHERE library_id=$1 AND user_id=$2',a.library,a.user))
  if(row)current(existing.options.manuscript)
  const previous=existing.scratch
  if(raw===undefined)return previous
  const {base,token,payload,revision:rev}=scratch.parse(raw)
  current(!row||rev===row.revision)
  const data=JSON.stringify({token,payload,revision:rev})
  if(token===previous.token){
    current((await q.one('SELECT $1::jsonb=$2::jsonb AS same',data,JSON.stringify(previous)))?.same)
    return previous
  }
  current((previous.token??null)===base)
  if(row)await q.exec('UPDATE picture_books SET scratch=$1 WHERE work_id=$2',data,row.id)
  else await q.exec('UPDATE memberships SET scratch=$1 WHERE library_id=$2 AND user_id=$3',data,a.library,a.user)
  return {token,payload,revision:rev}
}

const writer=z.strictObject({textProvider:line,textModel:line,effort:line})
const art=presentation.pick({style:true,layout:true,freedom:true})
const prefs=z.strictObject({art,'fixed-art':art.extend({purpose:format.optional()}),
  'last-purpose':z.strictObject({purpose:format.optional(),size:presentation.shape.size}),
  image:drawing,age:z.number().int().min(0).max(3),chat:writer,plan:writer,write:writer}).partial()
export async function defaults(q:Query,a:Actor,raw:unknown){
  const change=z.union([prefs,z.record(z.string().regex(/^scene:[a-z][a-z0-9-]{0,39}:[a-z][a-z0-9-]{0,39}$/),z.boolean())]).parse(raw)
  requireThat(Object.keys(change).length===1)
  const result=await q.one(`UPDATE memberships SET creation=creation||$3::jsonb
    WHERE library_id=$1 AND user_id=$2 RETURNING octet_length(creation::text) AS bytes`,a.library,a.user,JSON.stringify(change))
  requireThat(result&&result.bytes<=16384)
  return {saved:true}
}

const placement=z.enum(['top','bottom','auto'])
const page=z.string().regex(/^(?:[0-9]|[1-3][0-9]|4[0-8])$/)
const positions=z.strictObject({base:placement,pages:z.record(page,placement)})
const index=z.number().int().min(0).max(47)
const scheme=z.strictObject({
  layout:z.strictObject({format,positions,cover:index,title:z.string().max(200),subtitle:z.string().max(200).optional(),
    mode:z.enum(['book','float','below','only']),scale:z.number().min(.8).max(1.5),fill:z.boolean(),
    face:z.enum(['song','kai','sans']).optional(),splitText:z.boolean().optional(),titlePage:z.boolean().optional(),
    folios:z.boolean().optional(),ruby:z.boolean().optional(),annotations:z.record(page,z.string().max(12000)).optional(),
    sides:z.record(page,z.enum(['left','right'])).optional(),
    extras:z.array(z.strictObject({text:z.string().max(3000),index})).max(48).optional()}),
  title:z.string().max(200),intro:z.string().max(1000),tags:z.string().max(1000),originals:z.boolean(),duration:z.number().int().min(0).max(8)
})
export async function formats(q:Query,a:Actor,key:string,input:unknown){
  const body=z.union([z.strictObject({revision,positions}),z.strictObject({revision,scheme})]).parse(input)
  const row=await own(q,a,key)
  current(row.revision===body.revision)
  const change='positions' in body?{positions:body.positions}:{scheme:body.scheme}
  await q.exec('UPDATE picture_books SET formats=formats||$2::jsonb WHERE work_id=$1',row.id,JSON.stringify(change))
  return {saved:true}
}

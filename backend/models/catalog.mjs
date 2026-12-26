import {Notice} from '../errors.ts'
import {validID} from './connection.mjs'

// 优先使用服务声明的输出类型。老式中转只给名字时，未识别项仍可通过手填选择。
export function catalog(doc,kind,key){
  const rows=Array.isArray(doc)?doc:doc?.data??doc?.models
  if(!Array.isArray(rows))throw new Notice('无法识别模型列表，请手填模型 ID。')
  const models=new Set(), levels=Object.create(null)
  for(const row of rows){
    const id=typeof row==='string'?row:row?.id??row?.name?.replace?.(/^models\//,'')
    if(!validID(id)||id===key||['__proto__','constructor','toString','prototype'].includes(id))continue
    const outputs=row.output_modalities??row.architecture?.output_modalities
    if(Array.isArray(outputs)){
      if(!outputs.includes(kind))continue
    }else{
      const picture=/image|flux|dall[-_]?e|imagen|seedream|banana|(?:^|[-/])wanx/i.test(id)
      if((kind==='image')!==picture||/embedding|audio|tts|whisper|moderation|video/i.test(id))continue
    }
    models.add(id)
    const values=row.effort?.supported_levels??row.reasoning_efforts
    if(kind==='text'&&Array.isArray(values))levels[id]=values.filter(v=>typeof v==='string'&&v!==key&&/^[a-z][a-z0-9_-]{0,23}$/.test(v)).slice(0,16)
    if(models.size>=1000)break
  }
  return {models:[...models],...(Object.keys(levels).length?{levels}:{})}
}

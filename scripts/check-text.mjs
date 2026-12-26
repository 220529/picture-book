import {readAuth,connection} from '../backend/auth.mjs'
import {Notice} from '../backend/provider.mjs'
import {listModels,checkStory} from '../backend/text.mjs'
import {fileURLToPath} from 'node:url'

const [id,override,method]=process.argv.slice(2)
let step='读取服务分组'
try{
  const auth=readAuth(fileURLToPath(new URL('../data/library/auth.json',import.meta.url)))
  const group=connection(auth,auth.text.providers.find(g=>g.id===id))
  if(!group)throw new Notice('请指定已有的分组 ID。')
  const protocol=method||group.protocol||'responses'
  let model=override||group.model
  if(!model){
    step='读取模型列表'
    const ids=await listModels(group)
    console.log('可用候选（前 20 项）',ids.slice(0,20))
    throw new Notice('请指定要验证的模型 ID。')
  }
  step='验证文本接口'
  const result=await checkStory(group,model,protocol)
  console.log('中转实际返回',result.actual)
  console.log('文本和两页结构检查通过。第一页未提及刺猬',result.firstHidesHedgehog,'，第二页提及刺猬',result.secondShowsHedgehog)
}catch(e){
  console.error(step+'失败。',e instanceof Notice?e.message:e.code||e.name,'未自动重试。')
  process.exitCode=1
}

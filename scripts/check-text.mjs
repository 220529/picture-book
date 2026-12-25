import {readAuth,connection} from '../backend/auth.mjs'
import {Notice} from '../backend/provider.mjs'
import {listModels,checkStory} from '../backend/text.mjs'
import {fileURLToPath} from 'node:url'

const [id,override,method]=process.argv.slice(2)
let step='读取服务分组'
try{
  const auth=readAuth(fileURLToPath(new URL('../auth.json',import.meta.url)))
  const group=connection(auth,auth.textProviders.find(g=>g.id===id))
  if(!group)throw new Notice('请指定已有的分组 ID。')
  const protocol=method||group.protocol||'responses'
  let model=override||group.model
  if(!model){
    step='读取模型列表'
    const ids=await listModels(group)
    model=ids.find(m=>m==='gpt-6-luna')
    console.log('模型总数',ids.length,'，包含生图模型',ids.some(m=>m.startsWith('gpt-image-')))
    if(!model){
      console.log('可识别的 GPT 候选',ids.filter(m=>/^gpt-[0-9][a-z0-9.-]+$/.test(m)).slice(0,12))
      throw new Notice('没有匹配到预设文本模型。请指定模型 ID 后测试。')
    }
  }
  step='试写两页绘本'
  console.log('只发送一段示例故事，最多调用一次文本模型，可能计费。接口',protocol,'，模型',/^gpt-[a-z0-9.-]+$/i.test(model)?model:'自定义模型')
  const result=await checkStory(group,model,protocol)
  console.log('中转实际返回',result.actual)
  console.log('文本和两页结构检查通过。第一页未提及刺猬',result.firstHidesHedgehog,'，第二页提及刺猬',result.secondShowsHedgehog)
}catch(e){
  console.error(step+'失败。',e instanceof Notice?e.message:e.code||e.name,'未自动重试。')
  process.exitCode=1
}

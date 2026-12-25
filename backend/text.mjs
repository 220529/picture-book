import {Notice} from './errors.ts'
import {apiRoot,serviceAddress,serviceKey,serviceModel,upstream} from './models/connection.mjs'

export function createTextClient(connect = upstream) {
  return {
    list: group => listModels(group, connect),
    check: group => checkStory(group, group.model, group.protocol, connect),
    complete: (group, input, maxTokens) => textCompletion(group, {...group, input, maxTokens}, connect),
  }
}

// 模型清单只用于发现候选项，只有实际请求成功才能确认对应能力。
async function query(group,path,body,connect){
  const url=new URL(apiRoot(serviceAddress(group.base))+path)
  const res=await connect(url,serviceKey(group.key),body?JSON.stringify(body):undefined,
    AbortSignal.timeout(body?90000:15000),'application/json')
  if(res.statusCode!==200){
    res.destroy()
    if(res.statusCode===502){
      throw new Notice('文本中转 '+path+' 返回 HTTP 502。网关未能返回有效结果，未自动重试。'+
        (body?'请稍后再试。':'请稍后再查询模型。'))
    }
    throw new Notice(path+' 返回 HTTP '+res.statusCode+'。')
  }
  const chunks=[]
  let size=0
  for await(const chunk of res){
    size+=chunk.length
    if(size>4000000)throw new Notice('中转返回内容过长。')
    chunks.push(chunk)
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
  catch{throw new Notice('中转没有返回完整的 JSON。')}
}
export async function listModels(group,connect=upstream){
  const result=await query(group,'/models',undefined,connect)
  const list=Array.isArray(result)?result:result?.data??result?.models
  if(!Array.isArray(list))throw new Notice('该分组的模型列表无法识别，可指定模型 ID。')
  return [...new Set(list.map(m=>typeof m==='string'?m:m?.id)
    .filter(id=>typeof id==='string'&&/^[\w./:+@-]{1,128}$/.test(id)))]
}

export async function textCompletion(group,{model,protocol='responses',input,maxTokens=2400,onResult},connect=upstream){
  serviceModel(model)
  if(!['responses','chat'].includes(protocol))throw new Notice('请选择 responses 或 chat 接口。')
  const responses=protocol==='responses'
  const body=responses?{model,input,store:false,max_output_tokens:maxTokens}:
    {model,messages:[{role:'user',content:input}],max_completion_tokens:maxTokens,stream:false}
  if(group.reasoningEffort){
    if(responses)body.reasoning={effort:group.reasoningEffort}
    else body.reasoning_effort=group.reasoningEffort
  }
  if(group.serviceTier)body.service_tier=group.serviceTier
  const result=await query(group,responses?'/responses':'/chat/completions',body,connect)
  onResult?.({tier:['fast','priority','default','flex','auto'].includes(result?.service_tier)?result.service_tier:'未返回',
    effort:['none','low','medium','high','xhigh','max'].includes(result?.reasoning?.effort)?result.reasoning.effort:'未返回',
    model:/^gpt-[a-z0-9.-]{1,70}$/i.test(result?.model)?result.model:'未返回'})
  if(result?.status==='incomplete'||result?.choices?.[0]?.finish_reason==='length')throw new Notice('文本返回不完整。')
  const output=responses?result?.output_text??result?.output?.flatMap(item=>item.content??[])
    .filter(item=>item.type==='output_text').map(item=>item.text).join(''):result?.choices?.[0]?.message?.content
  if(typeof output!=='string'||!output.trim())throw new Notice('没有收到可用文本，请核对接口格式。')
  return output.trim()
}

export async function checkStory(group,model,protocol,connect){
  const input='请为幼儿绘本安排两页。原文有两句，1. 小兔听见桥下有哭声。2. 小兔探头看见一只淋湿的小刺猬。每页用一句中文描述画面，不要提前揭示小刺猬。只返回 JSON，格式为 {"pages":[{"sentence":1,"prompt":"画面"},{"sentence":2,"prompt":"画面"}]}。'
  let actual
  const raw=await textCompletion(group,{model,protocol,input,onResult:value=>{actual=value}},connect)
  let pages
  try{pages=JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')).pages}catch{}
  if(!Array.isArray(pages)||pages.length!==2||pages.some((p,i)=>p?.sentence!==i+1||typeof p.prompt!=='string'||!p.prompt.trim()))
    throw new Notice('文本接口已返回内容，但未通过两页结构检查。')
  return {actual,pages:pages.length,firstHidesHedgehog:!pages[0].prompt.includes('刺猬'),secondShowsHedgehog:pages[1].prompt.includes('刺猬')}
}

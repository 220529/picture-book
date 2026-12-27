import {catalog} from './models/catalog.mjs'
import {Notice,TextLengthLimit} from './errors.ts'
import {apiRoot,validID,serviceAddress,serviceKey,serviceModel,upstream} from './models/connection.mjs'

export function createTextClient(connect = upstream) {
  return {
    list: group => listModels(group, connect),
    catalog: async group => catalog(await query(group,'/models',undefined,connect),'text',group.key),
    check: group => checkStory(group, group.model, group.protocol, connect),
    complete: (group, input, maxTokens, timeout=90000) => textCompletion(group, {...group, input, maxTokens, timeout}, connect),
    search: async (group,input,maxTokens,timeout=90000) => {
      let result
      let text
      try{
        text=await textCompletion(group,{...group,input,maxTokens,timeout,webSearch:true,
          onResult:value=>{result=value}},connect)
      }catch(error){
        if(error instanceof Notice&&/^\/responses 返回 HTTP (?:400|404|422)\./.test(error.message))
          throw new Notice('文本服务或中转暂不支持 Responses 联网搜索工具。请检查 3ms 中转是否已开放 web_search。')
        throw error
      }
      return {text,sources:result.sources,searched:result.searched}
    },
  }
}

function webSources(result){
  const items=Array.isArray(result?.output)?result.output:[]
  const searched=items.some(item=>item?.type==='web_search_call'&&item?.status==='completed')
  const sources=items.filter(item=>item?.type==='web_search_call')
    .flatMap(item=>Array.isArray(item?.action?.sources)?item.action.sources:[])
    .flatMap(source=>{
      try{
        const url=new URL(source?.url)
        if(url.protocol!=='https:')return []
        return [{url:url.href,title:typeof source.title==='string'?source.title.slice(0,200):url.hostname}]
      }catch{return []}
    })
  return {searched,sources:[...new Map(sources.map(source=>[source.url,source])).values()].slice(0,8)}
}

function responseText(result){
  const items=Array.isArray(result?.output)?result.output:[]
  // 工具调用前的消息可能只是进度说明。优先取明确的最终答复，兼容未标 phase 的中转。
  const final=items.filter(item=>item?.phase==='final_answer')
  const answers=final.length?final:items.slice(items.findLastIndex(item=>item?.type==='web_search_call')+1)
  const parts=answers.filter(item=>(!item?.type||item.type==='message')&&item?.phase!=='commentary')
    .flatMap(item=>item?.content??[])
    .filter(item=>item?.type==='output_text'&&typeof item.text==='string')
  if(!parts.length)return items.some(item=>item?.type==='message')?undefined:result?.output_text
  return parts.map(part=>{
    const spans=(part.annotations??[]).filter(a=>a?.type==='url_citation'&&
      Number.isSafeInteger(a.start_index)&&Number.isSafeInteger(a.end_index)&&
      a.start_index>=0&&a.end_index>a.start_index&&a.end_index<=part.text.length)
    let text=part.text
    for(const {start_index,end_index} of spans.sort((a,b)=>b.start_index-a.start_index))
      text=text.slice(0,start_index)+text.slice(end_index)
    return text
  }).join('')
}

// 模型清单只用于发现候选项，只有实际请求成功才能确认对应能力。
async function query(group,path,body,connect,timeout=15000){
  const signal=AbortSignal.timeout(timeout)
  try{
    return await send(group,path,body,connect,signal)
  }catch(error){
    if(signal.aborted)throw new Notice('等待文本服务超过 '+timeout/1000+' 秒，未自动重试。请先核对用量。')
    throw error
  }
}
async function send(group,path,body,connect,signal){
  const url=new URL(apiRoot(serviceAddress(group.base))+path)
  const res=await connect(url,serviceKey(group.key),body?JSON.stringify(body):undefined,
    signal,'application/json')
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

// 只使用标准的结束状态和非负整数用量。错误会保存在本机书稿中，不能写入服务原文。
function checkCompletion(result,maxTokens){
  const finish=result?.choices?.[0]?.finish_reason
  const incomplete=result?.status==='incomplete'
  const reason=incomplete?result.incomplete_details?.reason:undefined
  if(reason==='content_filter'||finish==='content_filter'){
    throw new Notice('文本服务因内容过滤停止了生成。请先检查故事和插画要求。')
  }
  if(!incomplete&&finish!=='length')return
  const usage=result?.usage
  const output=usage?.output_tokens??usage?.completion_tokens
  const reasoning=usage?.output_tokens_details?.reasoning_tokens??usage?.completion_tokens_details?.reasoning_tokens
  const counts=['本次请求上限 '+maxTokens+' Token']
  if(Number.isSafeInteger(output)&&output>=0){
    counts.push('服务报告已生成 '+output)
    if(Number.isSafeInteger(reasoning)&&reasoning>0&&reasoning<=output)counts.push('其中推理占 '+reasoning)
  }
  const detail=counts.join('，')+'。'
  if(reason==='max_output_tokens'||finish==='length'){
    throw new TextLengthLimit('文本服务达到长度限制，未能写完。'+detail+'可降低推理深度，或在服务允许时提高输出上限。')
  }
  throw new Notice('文本服务标记回复未完成，未提供可识别的停止原因。'+detail+'请先核对服务记录和用量。')
}

export async function textCompletion(group,{model,protocol='responses',input,maxTokens=2400,timeout=90000,onResult,webSearch=false},connect=upstream){
  serviceModel(model)
  if(!['responses','chat','deepseek'].includes(protocol))throw new Notice('请选择有效的文本接口。')
  const responses=protocol==='responses'
  if(webSearch&&!responses)throw new Notice('联网查找原文需要使用 Responses 接口，请在文本服务设置中切换接口协议。')
  const body=responses?{model,input,store:false,max_output_tokens:maxTokens}:
    {model,messages:[{role:'user',content:input}],[protocol==='deepseek'?'max_tokens':'max_completion_tokens']:maxTokens,stream:false}
  if(webSearch){
    body.tools=[{type:'web_search'}]
    body.tool_choice='auto'
    body.include=['web_search_call.action.sources']
  }
  const effort=group.reasoningEffort
  if(effort){
    if(responses)body.reasoning={effort}
    else if(protocol==='deepseek'){
      body.thinking={type:effort==='none'?'disabled':'enabled'}
      if(effort!=='none')body.reasoning_effort=effort
    }else body.reasoning_effort=effort
  }
  if(group.serviceTier&&protocol!=='deepseek')body.service_tier=group.serviceTier
  const result=await query(group,responses?'/responses':'/chat/completions',body,connect,timeout)
  const search=webSearch?webSources(result):undefined
  onResult?.({tier:['fast','priority','default','flex','auto'].includes(result?.service_tier)?result.service_tier:'未返回',
    effort:/^[a-z][a-z0-9_-]{0,23}$/.test(result?.reasoning?.effort??'')&&result.reasoning.effort!==group.key?result.reasoning.effort:'未返回',
    model:validID(result?.model)&&result.model!==group.key?result.model:'未返回',
    ...(search&&{searched:search.searched,sources:search.sources})})
  checkCompletion(result,maxTokens)
  const output=responses?responseText(result):result?.choices?.[0]?.message?.content
  if(typeof output!=='string'||!output.trim())throw new Notice('没有收到可用文本，请核对接口格式。')
  return output.trim()
}

export async function checkStory(group,model,protocol,connect){
  const sentences=['小兔听见桥下有哭声。','小兔探头看见一只淋湿的小刺猬。']
  const input='请为幼儿绘本安排两页。原文有两句，1. '+sentences[0]+'2. '+sentences[1]+'每页用一句中文描述画面，不要提前揭示小刺猬。只返回 JSON，格式为 {"pages":[{"sentence":1,"prompt":"画面"},{"sentence":2,"prompt":"画面"}]}。'
  let actual
  const raw=await textCompletion(group,{model,protocol,input,onResult:value=>{actual=value}},connect)
  let pages
  try{pages=JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')).pages}catch{}
  if(!Array.isArray(pages)||pages.length!==sentences.length||pages.some((p,i)=>p?.sentence!==i+1||typeof p.prompt!=='string'||!p.prompt.trim()))
    throw new Notice('文本接口已返回内容，但未通过两页结构检查。')
  // 仅返回测试原文和已校验的画面描述，不透传中转附带的其他字段。
  const examples=sentences.map((text,i)=>({text,prompt:pages[i].prompt.trim()}))
  if(group.key&&examples.some(page=>page.prompt.includes(group.key)))throw new Notice('测试内容含有敏感信息，已停止展示。')
  return {actual,pages:examples.length,examples,
    firstHidesHedgehog:!examples[0].prompt.includes('刺猬'),secondShowsHedgehog:examples[1].prompt.includes('刺猬')}
}

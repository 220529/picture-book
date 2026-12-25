import {useState,type ReactNode} from 'react'
import {Alert,App,Button,Input,InputNumber,Select,Tooltip} from 'antd'
import {CloudDownloadOutlined} from '@ant-design/icons'
import {api,reason,type Art,type Drawing,type Home,type ServiceInput} from '../api'
import {models,drawIssue} from './options'

export function Field({label,action,children,hint}:{label:string;action?:ReactNode;children:ReactNode;hint?:ReactNode}){
  return <div className="field"><div className="row"><strong>{label}</strong>{action}</div>
    {children}{hint&&<div className="hint">{hint}</div>}</div>
}
export function StyleSelect({styles,value,onChange}:{styles:string[];value:number;onChange:(n:number)=>void}){
  const options=styles.map((s,i)=>({label:s.split('，')[0],value:i}))
  return <Field label="插画风格" hint={styles[value]?.split('，').slice(1).join('，').split('。')[0]}>
    <Select aria-label="插画风格" value={value} onChange={onChange} options={options}/>
  </Field>
}
export function ArtOptions({data,value,onChange}:{data:Home;value:Art;onChange:(value:Art)=>void}){
  return <>
    <Field label="目标读者">
      <Select aria-label="目标读者" value={value.audience??0} onChange={audience=>onChange({audience})}
        options={data.audiences.map((label,value)=>({label,value}))}/>
    </Field>
    <details className="art-options"><summary>自定义插画开头{value.prefix?.trim()?' · 已设置':''}</summary>
      <Input.TextArea aria-label="插画开头" placeholder="例如，每页都用小狐狸的视角观察世界。" value={value.prefix??''}
        onChange={e=>onChange({prefix:e.target.value})} maxLength={300} autoSize={{minRows:2,maxRows:5}}/>
      <p className="hint">这段话会放在每页提示词最前面。留空时按各页情节构图。</p>
    </details>
  </>
}
export function ModelSelect({value,onChange,source,label='生图模型'}:{
  value:string;onChange:(v:string)=>void;source:()=>ServiceInput;label?:string
}){
  const [remote,setRemote]=useState<string[]>([])
  const [custom,setCustom]=useState(false)
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  async function fetchModels(){
    setBusy(true)
    try{
      const input=source()
      const {models:list}=await api<{models:string[]}>('models',{...input,model:models[0]})
      setRemote(list)
      setStatus(list.length?'已获取 '+list.length+' 个模型，可选择或输入 ID。':'未识别到图片模型，可以手填 ID。')
    }catch(e){setStatus(reason(e))}finally{setBusy(false)}
  }
  const options=[...new Set([...models,...remote,...(!custom&&value?[value]:[])])].map(value=>({value,label:value}))
  return <Field label={label} hint={status|| (value==='gpt-image-1'?'此模型需中转提供支持。':'')}
    action={<Tooltip title="向当前服务查询模型列表"><Button type="link" size="small" loading={busy}
      icon={<CloudDownloadOutlined/>} onClick={fetchModels}>获取模型</Button></Tooltip>}>
    <Select aria-label={label} value={custom?'':value} showSearch={options.length>8}
      options={[...options,{value:'',label:'自定义模型…'}]}
      onChange={v=>{setCustom(!v);onChange(v)}}/>
    {custom&&<Input aria-label="自定义模型 ID" autoFocus placeholder="输入中转提供的模型 ID" value={value}
      maxLength={128} onChange={e=>onChange(e.target.value.trim())}/>}
  </Field>
}
export function DrawingControls({data,value,onChange}:{data:Home;value:Drawing;onChange:(d:Drawing)=>void}){
  const group=data.imageProviders.find(g=>g.id===value.provider)
  if(!data.imageProviders.length)return <Alert title={<span>可以先存为草稿，或去 <a href="#settings">添加服务分组</a>。</span>} type="info" showIcon/>
  const issue=drawIssue(group,value,data.drawLimits.max)
  return <>
    <div className="drawing-controls">
      <Field label="服务分组">
        <Select aria-label="服务分组" value={group?.id} placeholder="请重新选择分组"
          options={data.imageProviders.map(g=>({value:g.id,label:g.name+(g.current?' · 默认':'')+(g.issue||g.needsKey?' · 需完善':'')}))}
          onChange={id=>onChange({...value,provider:id,model:data.imageProviders.find(g=>g.id===id)?.model||models[0]})}/>
      </Field>
      <ModelSelect key={value.provider} value={value.model} onChange={model=>onChange({...value,model})}
        source={()=>{if(!group)throw Error('请选择服务分组。');return {id:group.id}}}/>
      <Field label="同时绘制" hint={group&&group.limit<value.concurrency?'本组最多同时画 '+group.limit+' 页':undefined}>
        <InputNumber aria-label="同时绘制页数" min={1} max={data.drawLimits.max} precision={0} suffix="页"
          value={value.concurrency} onChange={n=>onChange({...value,concurrency:n??0})}/>
      </Field>
    </div>
    {issue&&<Alert type="warning" title={issue} showIcon/>}
  </>
}
export async function confirmDraw(modal:ReturnType<typeof App.useApp>['modal'],data:Home,drawing:Drawing,title:string,pages:number,reviewPage?:number){
  const group=data.imageProviders.find(p=>p.id===drawing.provider)
  const issue=drawIssue(group,drawing,data.drawLimits.max)
  if(issue||!group)throw Error(issue)
  const n=Math.min(pages,drawing.concurrency,group.limit)
  const confirmed=await modal.confirm({
    title:reviewPage?'重新发送第 '+reviewPage+' 页？':'为《'+title+'》绘制 '+pages+' 页？',
    content:<>{reviewPage&&<p className="error">上次结果不明，请先核对这页是否已经生成。</p>}
      <p>将插画提示词发送到「{group.name}」· {drawing.model}{n>1?'，同时绘制最多 '+n+' 页':''}。</p></>,
    okText:reviewPage?'已核对，重发':'开始绘制',cancelText:'取消',centered:true,
  })
  if(!confirmed)return false
  localStorage.setItem('drawConcurrency',String(drawing.concurrency))
  return true
}

import {useState,type ReactNode} from 'react'
import {Alert,App,AutoComplete,Button,Collapse,Input,InputNumber,Select,Tooltip,Switch} from 'antd'
import {CloudDownloadOutlined,InfoCircleOutlined} from '@ant-design/icons'
import {api,isOnline,reason,type Art,type Drawing,type Home,type Service,type ServiceInput} from '../api'
import {useCatalog,type Catalog,type TextChoice} from './catalog'
import {LayoutSelect} from './ArtPicker'
import {freedoms} from './artChoices'
export {StyleSelect} from './ArtPicker'
export {layouts} from './artPreferences'
import {drawIssue} from './options'
import {frameFor} from '../../../shared/bookFormat'

export function Field({label,action,children,hint}:{label:ReactNode;action?:ReactNode;children:ReactNode;hint?:ReactNode}){
  return <div className="field"><div className="row"><strong>{label}</strong>{action}</div>
    {children}{hint&&<div className="hint">{hint}</div>}</div>
}
export function ArtOptions({data,style,value,onChange,preferences,basic}:{basic?:boolean;data:Home;style:number;value:Art;onChange:(value:Art)=>void;preferences?:boolean}){
  const freedom=value.freedom??'balanced'
  return <>
    <LayoutSelect styles={data.styles} style={style} value={value.layout??'auto'} preferences={preferences} onChange={layout=>onChange({layout})}/>
    <Field label="目标读者" hint={data.ageHints[value.audience??data.defaultAudience]}>
      <Select aria-label="目标读者" value={value.audience??data.defaultAudience} onChange={audience=>onChange({audience})}
        options={data.audiences.map((label,value)=>({label,value}))}/>
    </Field>
    <Field label="插画自由度" hint={freedoms.find(o=>o.value===freedom)?.hint}>
      <Select aria-label="插画自由度" value={freedom} onChange={freedom=>onChange({freedom})} options={freedoms}/>
    </Field>
    {!basic&&<Collapse ghost className="art-options" items={[{key:'prefix',label:'全书插画要求'+(value.prefix?.trim()?' · 已设置':'（选填）'),children:<>
      <Input.TextArea aria-label="全书插画要求" placeholder="例如，主角始终围着绿围巾。天色从浅蓝逐渐变成金黄。" value={value.prefix??''}
        onChange={e=>onChange({prefix:e.target.value})} maxLength={300} autoSize={{minRows:2,maxRows:5}}/>
      <p className="hint">每页都遵守这些要求。留空时，按故事自动设计构图。</p>
    </>}]}/>}
  </>
}
function Fetch({load}:{load:()=>Promise<Catalog>}){
  const [busy,setBusy]=useState(false)
  const {message}=App.useApp()
  return <Tooltip title="刷新模型列表"><Button aria-label="获取模型" type="link" size="small" loading={busy}
    icon={<CloudDownloadOutlined/>} onClick={async()=>{
      setBusy(true)
      try{const {models}=await load();message.info(models.length?'已获取 '+models.length+' 个候选模型':'未识别到候选模型，可直接填写 ID。')}
      catch(e){message.error(reason(e))}finally{setBusy(false)}
    }}/></Tooltip>
}
export function ModelName({value,candidates,label,onChange}:{value:string;candidates:string[];label:string;onChange:(id:string)=>void}){
  const [query,search]=useState('')
  const options=[...new Set(candidates.filter(Boolean))]
    .filter(id=>id.toLowerCase().includes(query)).map(value=>({value}))
  return <AutoComplete aria-label={label} value={value} allowClear placeholder="选择或填写模型 ID"
    options={options} onBlur={()=>search('')} onSelect={()=>search('')}
    onChange={v=>{
      const id=(v??'').trim().slice(0,128)
      search(id.toLowerCase())
      onChange(id)
    }}/>
}
export function ModelSelect({value,onChange,source,label='生图模型',group}:{
  value:string;onChange:(v:string)=>void;source:()=>ServiceInput;label?:string;group?:Service
}){
  const {catalog,refresh}=useCatalog(group)
  const [remote,setRemote]=useState<Catalog>()
  async function fetchModels(){
    if(group)return refresh()
    const list=await api<Catalog>('models',{...source(),model:'list-models'})
    setRemote(list)
    return list
  }
  return <Field label={label} action={<Fetch load={fetchModels}/>}>
    <ModelName label={label} value={value} onChange={onChange} candidates={[group?.model||'',...((remote??catalog)?.models??[])]}/>
  </Field>
}
export function Effort({value,levels,onChange,protocol}:{value:string;levels?:string[];onChange:(v:string)=>void;protocol?:string}){
  const names:Record<string,string>={none:'关闭',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'更高',max:'最高'}
  const presets=protocol==='deepseek'?['none','low','high','max']:['none','minimal','low','medium','high','xhigh','max']
  const options=Array.isArray(levels)&&levels.length?levels:presets
  return <Field label={<>推理深度 <Tooltip title="可用推理深度取决于模型和服务商，留空使用模型默认设置。">
    <Button type="text" size="small" aria-label="推理深度说明" icon={<InfoCircleOutlined/>}/>
  </Tooltip></>}>
    <AutoComplete aria-label="推理深度" allowClear value={value} placeholder="模型默认"
      options={options.map(v=>({value:v,label:(names[v]?names[v]+' · ':'')+v}))}
      onChange={v=>onChange((v??'').trim().toLowerCase().slice(0,24))}/>
  </Field>
}
export function TextControls({data,value,onChange}:{data:Home;value:TextChoice;onChange:(v:TextChoice)=>void}){
  const groups=data.textProviders.filter(g=>g.model&&!g.needsKey&&!g.issue)
  const group=groups.find(g=>g.id===value.textProvider)
  const {catalog,refresh}=useCatalog(group)
  return <div className="text-settings">
    <Field label="文本服务"><Select aria-label="文本服务" value={group?.id} placeholder="选择服务"
      options={groups.map(g=>({value:g.id,label:g.name}))}
      onChange={id=>{
        const g=groups.find(s=>s.id===id)!
        onChange({textProvider:id,textModel:g.model,effort:g.reasoningEffort??''})
      }}/></Field>
    {!isOnline()&&<><Field label="文本模型" action={<Fetch load={refresh}/>}>
      <ModelName label="文本模型" candidates={[group?.model??'',...(catalog?.models??[])]} value={value.textModel}
        onChange={textModel=>onChange({...value,textModel,effort:textModel===group?.model?group.reasoningEffort??'':''})}/>
    </Field>
    <Effort protocol={group?.protocol} levels={catalog?.levels?.[value.textModel]} value={value.effort} onChange={effort=>onChange({...value,effort})}/></>}
  </div>
}
export function DrawingControls({data,value,onChange,count}:{data:Home;value:Drawing;onChange:(d:Drawing)=>void;count?:number}){
  const group=data.imageProviders.find(g=>g.id===value.provider)
  if(!data.imageProviders.length)return <Alert title={<span>绘制前请 <a href="#settings">添加图片服务</a>。</span>} type="info" showIcon/>
  const issue=drawIssue(group,value,data.drawLimits.max)
  const recommended=value.format&&frameFor(value.format)
  const customFrame=recommended&&value.size!==recommended
  const sizes={'1536x1024':'横版 3∶2','1536x864':'宽屏 16∶9','1024x1024':'方形 1∶1','1024x1536':'竖版 2∶3','1152x1536':'图文竖版 3∶4','1152x2048':'全屏竖版 9∶16',auto:'模型默认'}
  const quality=group?.protocol==='gemini'?{auto:'模型默认','1K':'1K','2K':'2K','4K':'4K'}:{auto:'模型默认',low:'草图',medium:'标准',high:'精细'}
  return <>
    <div className="drawing-controls">
      <Field label="图片服务">
        <Select aria-label="图片服务" value={group?.id} placeholder="请重新选择分组"
          options={data.imageProviders.map(g=>({value:g.id,label:g.name+(g.issue||g.needsKey?' · 需完善':'')}))}
          onChange={id=>onChange({...value,provider:id,model:data.imageProviders.find(g=>g.id===id)?.model||'',quality:'auto'})}/>
      </Field>
      {!isOnline()&&<ModelSelect key={value.provider} value={value.model} onChange={model=>onChange({...value,model})}
        group={group} source={()=>({id:group?.id})}/>}
    </div>
    <div className="draw-options">
      <div className="pair">
        <Field label="插画画幅" action={customFrame&&<Button size="small" type="link" onClick={()=>onChange({...value,size:recommended})}>恢复推荐</Button>}
          hint={customFrame?'与场景推荐值不同，导出铺满时可能裁边。':'控制生成插画的宽高比。'+(recommended?'已按使用场景匹配，通常无需调整。':'导出尺寸另设。')}>
          <Select aria-label="插画画幅" value={value.size||'auto'} onChange={size=>onChange({...value,size})}
            options={Object.entries(sizes).map(([value,label])=>({value,label:value===recommended?label+'（推荐）':label}))}/></Field>
        <Field label="画质"><Select aria-label="画质" value={value.quality||'auto'} onChange={quality=>onChange({...value,quality})}
          options={Object.entries(quality).map(([value,label])=>({value,label}))}/></Field>
      </div>
      {!isOnline()&&<Field label="按待画页数自动并发" hint={'当前最多同时绘制 '+Math.min(group?.limit??data.drawLimits.max,count??data.drawLimits.max,data.drawLimits.max)+' 页。'+
        (value.automatic?'超过 '+data.drawLimits.max+' 页时分批绘制，间隔 3 秒自动继续。':'有空位时自动续画下一页。')}>
        <Switch aria-label="自动并发" checked={!!value.automatic} onChange={automatic=>onChange({...value,automatic})}/>
        {!value.automatic&&<InputNumber aria-label="同时绘制页数" min={1} max={data.drawLimits.max} precision={0} suffix="页"
          value={value.concurrency} onChange={n=>onChange({...value,concurrency:n??0})}/>}
      </Field>}
      <p className="hint">可用尺寸、画质和价格取决于所选服务。参数不支持时可选模型默认。</p>
    </div>
    {issue&&<Alert type="warning" title={issue} showIcon/>}
  </>
}

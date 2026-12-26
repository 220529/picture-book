import {useState} from 'react'
import {Alert,App,Tabs,Select,Button,Card,ConfigProvider,Empty,Input,InputNumber,Modal,Switch,Popconfirm,Space,Tag} from 'antd'
import {CheckCircleFilled,DeleteOutlined,EditOutlined,ExperimentOutlined,PlusOutlined} from '@ant-design/icons'
import {api,reason,type Service,type Home,type TextTrial} from '../../api'
import {Effort,Field,ModelName,ModelSelect} from '../../shared/Controls'
import type {Catalog} from '../../shared/catalog'
import {baseAddress} from '../../shared/options'
import {TrialPanel} from './Trial'
import {maxPlanTokens,minPlanTokens} from '../../../../shared/planLimits'

type Props={data:Home;refresh:()=>void}
function Editor({data,service,close,refresh,kind}:Props&{kind:'text'|'image';service?:Service;close:()=>void}){
  const [name,setName]=useState(service?.name||'')
  const [base,setBase]=useState(service?.base||'')
  const [key,setKey]=useState('')
  const [keyBase,setKeyBase]=useState('')
  const [model,setModel]=useState(service?.model||'')
  const [limit,setLimit]=useState(service?.limit??20)
  const text=kind==='text',image=!text
  const [textModel,setTextModel]=useState(service?.model||'')
  const [protocol,setProtocol]=useState(service?.protocol||(text?'responses':'images'))
  const [discover,setDiscover]=useState(service?.discover??true)
  const [levels,setLevels]=useState<Catalog['levels']>()
  const [effort,setEffort]=useState(service?.reasoningEffort||'')
  const [planTokens,setPlanTokens]=useState<number|null>(service?.planTokens??null)
  const [tier,setTier]=useState(service?.serviceTier||'')
  const [candidates,setCandidates]=useState<string[]>([])
  const [fetching,setFetching]=useState(false)
  const [testing,setTesting]=useState(false)
  const [busy,setBusy]=useState(false)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [dirty,setDirty]=useState(false)
  const {message,modal}=App.useApp()
  const reuse=service?.base&&!service.needsKey&&baseAddress(service.base)===baseAddress(base)
  const changed=!!keyBase&&keyBase!==baseAddress(base)
  function source(){
    if(!baseAddress(base))throw Error('请填写 HTTPS 中转地址。')
    if(changed)throw Error('地址已改变，请清空后重新填写对应的 Key。')
    if(!key.trim()&&!reuse)throw Error('请填写这组服务的 API Key。')
    return {id:service?.id,name:name.trim(),base:base.trim(),key:key.trim(),model:model.trim(),limit,discover,protocol}
  }
  async function fetchModels(){
    setFetching(true)
    try{
      const {models,levels}=await api<Catalog>('text-models',source())
      setLevels(levels)
      setCandidates(models)
      setError(models.length?'':'未找到模型，请手填 ID。')
      if(!textModel&&models.length)setTextModel(models[0])
    }catch(e){setError(reason(e))}finally{setFetching(false)}
  }
  async function save(){
    try{
      const input=text?{...source(),kind,model:textModel.trim(),protocol,reasoningEffort:effort,serviceTier:tier,planTokens}:
        {...source(),kind,model:model.trim(),limit,discover,protocol}
      if(!input.model)throw Error('请填写模型。')
      setSaving(true)
      await api('configure',input)
      message.success(service?'服务分组已更新':'服务分组已添加')
      close()
      refresh()
    }catch(e){setError(reason(e))}finally{setSaving(false)}
  }
  async function cancel(){
    if(!busy&&!saving&&(!dirty||await modal.confirm({title:'放弃还没保存的修改？',okText:'放弃修改',cancelText:'继续编辑'})))close()
  }
  return <Modal open width={560} title={(service?'编辑':'添加')+(text?'文本':'图片')+'分组'} onCancel={cancel}
    closable={!busy&&!saving} mask={{closable:false}} footer={<div className="row">
      {image?<Button type="link" disabled={busy||saving} icon={<ExperimentOutlined/>} onClick={()=>setTesting(!testing)}>{testing?'收起测试':'测试生图'}</Button>:<span/>}
      <Space><Button disabled={busy||saving} onClick={cancel}>取消</Button>
      <Button type="primary" loading={saving} disabled={busy} onClick={save}>保存分组</Button></Space></div>}>
    <ConfigProvider componentDisabled={busy||saving||fetching}>
    <div className="editor-fields" onChangeCapture={()=>setDirty(true)}>
      <Field label="分组名称（选填）"><Input aria-label="分组名称" value={name} placeholder="留空使用站点域名" maxLength={36} onChange={e=>setName(e.target.value)}/></Field>
      <Field label="中转地址" hint="填写 API 基础地址，只填域名会补上 /v1。">
        <Input aria-label="中转地址" value={base} autoComplete="off" placeholder="https://example.com/v1" onChange={e=>{setBase(e.target.value);setCandidates([]);setLevels(undefined)}}/></Field>
      <Field label="API Key" hint={changed?<span className="error">地址已改变，请清空后重新填写对应的 Key。</span>:undefined}>
        <Input.Password aria-label="API Key" value={key} autoComplete="new-password" placeholder={reuse?'已保存，留空沿用':'请输入该站点的 Key'}
          onChange={e=>{const value=e.target.value;setKey(value);if(!value)setKeyBase('');else if(!keyBase)setKeyBase(baseAddress(base))}}/>
      </Field>
      {service?.shared&&<p className="hint">当前使用共用凭据。重新填写 Key 后，本组会独立保存，其他分组不变。</p>}
      {text&&<>
        <Field label="文本模型" action={<Button size="small" type="link" loading={fetching} onClick={fetchModels}>获取模型</Button>}
          hint="可直接输入模型 ID。列表仅供选择，保存后可单独测试。">
          <ModelName label="文本模型" value={textModel} candidates={candidates}
            onChange={value=>{setDirty(true);setTextModel(value);setEffort('')}}/>
        </Field>
        <Field label="文本接口"><Select value={protocol} onChange={v=>{setProtocol(v);setEffort('');setTier('');setDirty(true)}}
          options={[{label:'Responses',value:'responses'},{label:'Chat Completions（含 Gemini 兼容接口）',value:'chat'},{label:'DeepSeek',value:'deepseek'}]}/></Field>
        <div className="pair">
          <Effort protocol={protocol} value={effort} levels={levels?.[textModel]} onChange={v=>{setEffort(v);setDirty(true)}}/>
          {protocol!=='deepseek'&&<Field label="处理速度"><Select aria-label="处理速度" value={tier} onChange={v=>{setTier(v);setDirty(true)}}
            options={[{label:'服务默认',value:''},{label:'Fast 快速模式',value:'fast'},{label:'Priority 优先',value:'priority'}]}/></Field>}
        </div>
        <details>
          <summary>高级设置 · 分镜输出上限{planTokens?' '+planTokens+' Token':'自动'}</summary>
          <Field label="分镜和全书重写" hint="留空时默认 16384，xhigh 为 32768。仅遇到长度限制时翻倍重试一次。填入固定值后不自动重试，不影响聊天。">
            <InputNumber aria-label="分镜输出上限" min={minPlanTokens} max={maxPlanTokens} precision={0}
              placeholder="自动" suffix="Token" value={planTokens} onChange={n=>{setDirty(true);setPlanTokens(n)}}/>
          </Field>
        </details>
      </>}
      {image&&<>
      <Field label="图片接口" hint={protocol==='gemini'?'原生地址填写 https://generativelanguage.googleapis.com/v1beta':undefined}>
        <Select aria-label="图片接口" value={protocol} onChange={v=>{setProtocol(v);setDirty(true)}} options={[{value:'images',label:'OpenAI Images 兼容'},{value:'gemini',label:'Gemini 原生'}]}/>
      </Field>
      <ModelSelect key={baseAddress(base)+protocol} label="图片模型" value={model} onChange={m=>{setDirty(true);setModel(m)}} source={source}/>
      <Field label="分组并发上限" hint="1–20 张，使用这个分组的所有绘本共享。">
        <InputNumber aria-label="分组并发上限" min={1} max={20} precision={0} suffix="张" value={limit} onChange={n=>{setDirty(true);setLimit(n??0)}}/>
      </Field>
      </>}
      <Field label="打开书架时刷新模型列表" hint="每小时最多自动更新一次。只查询模型目录，不提交故事或试画。">
        <Switch checked={discover} aria-label="自动刷新模型" onChange={v=>{setDiscover(v);setDirty(true)}}/>
      </Field>
    </div>
    </ConfigProvider>
    {error&&<Alert type="error" title={error}/>}
    {testing&&<TrialPanel data={data} source={source} onBusy={setBusy}/>}
  </Modal>
}

function TextPreview({result}:{result:TextTrial}){
  const {actual,examples}=result
  return <section className="text-preview" aria-label="文本测试结果">
    <h3>分镜示例</h3>
    <p className="hint">返回模型 · {actual.model}　推理深度 · {actual.effort}　服务档位 · {actual.tier}</p>
    {examples.map(({text,prompt},i)=><article key={i}>
      <strong>第 {i+1} 页</strong>
      <p className="hint">原文 · {text}</p>
      <p className="description"><strong>画面描述</strong>{prompt}</p>
    </article>)}
  </section>
}

function ServiceCard({data,service:p,edit,refresh}:Props&{service:Service;edit:()=>void}){
  const {message}=App.useApp()
  const [open,setOpen]=useState(false)
  const [mounted,setMounted]=useState(false)
  const [testing,setTesting]=useState(false)
  const [pending,setPending]=useState(false)
  const used=data.jobs.filter(j=>j.providerId===p.id).length
  const disabled=!!p.issue||p.needsKey
  const [checking,setChecking]=useState(false)
  const [checked,setChecked]=useState<TextTrial>()
  async function check(){
    if(checking)return
    setChecking(true)
    try{
      const result=await api<TextTrial>('text-test',{textProvider:p.id})
      if(!result.examples?.length)throw Error('服务未返回示例正文，请重启本机绘本服务并刷新页面。')
      setChecked(result)
      setOpen(true)
      message.success('测试通过，分镜示例已显示在下方。')
    }catch(e){setChecked(undefined);message.error(reason(e))}finally{setChecking(false)}
  }
  async function change(path:'default'|'remove'){
    setPending(true)
    try{
      await api(path,{id:p.id,kind:p.kind})
      message.success(path==='default'?'已将「'+p.name+'」设为默认':'已删除「'+p.name+'」')
      refresh()
    }catch(e){message.error(reason(e))}finally{setPending(false)}
  }
  const text=p.kind==='text'
  return <Card className={'service'+(p.current?' current':'')}>
    <div className="row"><h2>{p.name}</h2>{!!p.current&&<Tag icon={<CheckCircleFilled/>} color="success">默认</Tag>}</div>
    <p className="address">{p.base}</p>
    <Space wrap><Tag>{p.model}</Tag>
      {text?<><Tag>{p.protocol==='chat'?'Chat Completions':p.protocol==='deepseek'?'DeepSeek':'Responses'}</Tag>
        {p.reasoningEffort&&<Tag>{p.reasoningEffort}</Tag>}{p.serviceTier&&<Tag>{p.serviceTier}</Tag>}
        {p.planTokens&&<Tag>分镜上限 {p.planTokens} Token</Tag>}</>:
        <><Tag>{p.protocol==='gemini'?'Gemini':'Images'}</Tag><Tag>最多并发 {p.limit} 张</Tag>{!!used&&<Tag color="processing">{used} 本绘制中</Tag>}</>}
      {p.needsKey&&<Tag color="warning">待填 Key</Tag>}</Space>
    {p.issue&&<Alert type="warning" title={p.issue}/>}
    <div className="row group-actions">
      <Space wrap>
        {text?<Button type="primary" ghost icon={<ExperimentOutlined/>} onClick={check} loading={checking} disabled={disabled}>{checked?'重新测试':'测试文本'}</Button>:
          <Button type="primary" ghost icon={<ExperimentOutlined/>} disabled={disabled} onClick={()=>{setMounted(true);setOpen(!open)}}>{open?'收起测试':'测试生图'}</Button>}
        {text&&checked&&<Button type="link" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'收起示例':'查看示例'}</Button>}
        {!p.current&&<Button type="link" disabled={disabled||pending} onClick={()=>change('default')}>设为默认</Button>}
      </Space>
      <Space>
        <Button type="text" title="编辑分组" disabled={testing} icon={<EditOutlined/>} onClick={edit}>编辑</Button>
        <Popconfirm title={'删除「'+p.name+'」？'} description="仅删除本组，其他分组和绘本均保留。" onConfirm={()=>change('remove')} okText="删除" okButtonProps={{danger:true}}>
          <Button type="text" danger disabled={testing||pending} icon={<DeleteOutlined/>}>删除</Button>
        </Popconfirm>
      </Space>
    </div>
    {text&&checked&&open&&<TextPreview result={checked}/>}
    <div hidden={!open}>{mounted&&<TrialPanel data={data} source={()=>({id:p.id,name:p.name})} initial={p.model} onBusy={setTesting}/>}</div>
  </Card>
}

export function Services({data,refresh,kind}:Props&{kind:'text'|'image'}){
  const [editor,setEditor]=useState<Service|null|undefined>()
  const {imageProviders,textProviders,configError}=data
  const label=kind==='text'?'文本':'图片'
  function list(providers:Service[]){
    if(!providers.length)return <Card><Empty description={'还没有'+label+'服务，点击上方按钮添加。'}/></Card>
    return <div className="services">{providers.map(p=><ServiceCard key={[p.kind,p.id,p.base,p.model,p.protocol,p.reasoningEffort,p.serviceTier].join('|')} data={data} service={p} edit={()=>setEditor(p)} refresh={refresh}/>)}</div>
  }
  return <>
    <div className="row heading"><div><h1>模型设置</h1><p>文本用于对话和故事分页，图片用于绘制插图。两类服务分别设置默认分组。</p></div>
      <Button type="primary" icon={<PlusOutlined/>} disabled={!!configError} onClick={()=>setEditor(null)}>添加{label}分组</Button></div>
    {configError?<Alert type="error" title={configError} description="修正后刷新页面，绘本不受影响。"/>:
      <Tabs activeKey={kind} onChange={key=>{location.hash=key==='text'?'settings/text':'settings'}} items={[
        {key:'image',label:'图片模型（'+imageProviders.length+'）',children:list(imageProviders)},
        {key:'text',label:'文本模型（'+textProviders.length+'）',children:list(textProviders)}
      ]}/>}
    <p className="hint">模型配置和 Key 以明文保存在本机 data/library/auth.json，请勿分享该文件。</p>
    {editor!==undefined&&<Editor kind={kind} service={editor??undefined} close={()=>setEditor(undefined)} data={data} refresh={refresh}/>}
  </>
}

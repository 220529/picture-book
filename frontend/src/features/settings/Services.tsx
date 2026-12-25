import {useState} from 'react'
import {Alert,App,AutoComplete,Tabs,Select,Button,Card,ConfigProvider,Empty,Input,InputNumber,Modal,Popconfirm,Space,Tag} from 'antd'
import {CheckCircleFilled,DeleteOutlined,EditOutlined,ExperimentOutlined,PlusOutlined} from '@ant-design/icons'
import {api,reason,type Service,type Home} from '../../api'
import {Field,ModelSelect} from '../../shared/Controls'
import {baseAddress,models} from '../../shared/options'
import {TrialPanel} from './Trial'

type Props={data:Home;refresh:()=>void}
function Editor({data,service,close,refresh,kind}:Props&{kind:'text'|'image';service?:Service;close:()=>void}){
  const [name,setName]=useState(service?.name||'')
  const [base,setBase]=useState(service?.base||'')
  const [key,setKey]=useState('')
  const [keyBase,setKeyBase]=useState('')
  const [model,setModel]=useState(service?.model||models[0])
  const [limit,setLimit]=useState(service?.limit??20)
  const text=kind==='text',image=!text
  const [textModel,setTextModel]=useState(service?.model||'gpt-6-luna')
  const [protocol,setProtocol]=useState(service?.protocol||'responses')
  const [effort,setEffort]=useState(service?.reasoningEffort||'')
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
    return {id:service?.id,name:name.trim(),base:base.trim(),key:key.trim(),model:model.trim(),limit}
  }
  async function fetchModels(){
    setFetching(true)
    try{
      const {models}=await api<{models:string[]}>('text-models',source())
      setCandidates(models)
      setError(models.length?'':'未找到模型，请手填 ID。')
      if(!textModel&&models.length)setTextModel(models.find(v=>v==='gpt-6-luna')||models[0])
    }catch(e){setError(reason(e))}finally{setFetching(false)}
  }
  async function save(){
    try{
      const input=text?{...source(),kind,model:textModel.trim(),protocol,reasoningEffort:effort,serviceTier:tier}:
        {...source(),kind,model:model.trim(),limit}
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
        <Input aria-label="中转地址" value={base} autoComplete="off" placeholder="https://example.com/v1" onChange={e=>{setBase(e.target.value);setCandidates([])}}/></Field>
      <Field label="API Key" hint={changed?<span className="error">地址已改变，请清空后重新填写对应的 Key。</span>:undefined}>
        <Input.Password aria-label="API Key" value={key} autoComplete="new-password" placeholder={reuse?'已保存，留空沿用':'请输入该站点的 Key'}
          onChange={e=>{const value=e.target.value;setKey(value);if(!value)setKeyBase('');else if(!keyBase)setKeyBase(baseAddress(base))}}/>
      </Field>
      {service?.shared&&<p className="hint">当前使用共用凭据。重新填写 Key 后，本组会独立保存，其他分组不变。</p>}
      {text&&<>
        <Field label="文本模型" action={<Button size="small" type="link" loading={fetching} onClick={fetchModels}>获取模型</Button>}
          hint="可直接输入模型 ID。列表仅供选择，保存后可单独测试。">
          <AutoComplete value={textModel} aria-label="文本模型" onChange={value=>{setDirty(true);setTextModel(value)}}
            placeholder="获取或输入文本模型 ID" options={[...new Set(['gpt-6-luna',...candidates])].map(value=>({value}))} allowClear/>
        </Field>
        <Field label="文本接口"><Select value={protocol} onChange={v=>{setProtocol(v);setDirty(true)}}
          options={[{label:'Responses',value:'responses'},{label:'Chat Completions',value:'chat'}]}/></Field>
        <div className="pair">
          <Field label="推理强度"><Select aria-label="推理强度" value={effort} onChange={v=>{setEffort(v);setDirty(true)}}
            options={['','none','low','medium','high','xhigh','max'].map(value=>({value,label:value||'模型默认'}))}/></Field>
          <Field label="处理速度"><Select aria-label="处理速度" value={tier} onChange={v=>{setTier(v);setDirty(true)}}
            options={[{label:'服务默认',value:''},{label:'Fast 快速模式',value:'fast'}]}/></Field>
        </div>
      </>}
      {image&&<>
      <ModelSelect key={baseAddress(base)} label="图片模型" value={model} onChange={m=>{setDirty(true);setModel(m)}} source={source}/>
      <Field label="分组并发上限" hint="1–20 张，使用这个分组的所有绘本共享。">
        <InputNumber aria-label="分组并发上限" min={1} max={20} precision={0} suffix="张" value={limit} onChange={n=>{setDirty(true);setLimit(n??0)}}/>
      </Field>
      </>}
    </div>
    </ConfigProvider>
    {error&&<Alert type="error" title={error}/>}
    {testing&&<TrialPanel data={data} source={source} onBusy={setBusy}/>}
  </Modal>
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
  const [checked,setChecked]=useState('')
  async function check(){
    if(checking)return
    setChecking(true)
    try{
      const result=await api<{pages:number;actual:{model:string;tier:string;effort:string}}>('text-test',{textProvider:p.id})
      setChecked('测试通过。中转返回的模型为 '+result.actual.model+'，推理强度为 '+result.actual.effort+'，服务档位为 '+result.actual.tier+'。')
      message.success('文本模型已返回 '+result.pages+' 页示例。')
    }catch(e){setChecked('');message.error(reason(e))}finally{setChecking(false)}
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
      {text?<><Tag>{p.protocol==='chat'?'Chat Completions':'Responses'}</Tag>
        {p.reasoningEffort&&<Tag>{p.reasoningEffort}</Tag>}{p.serviceTier&&<Tag>{p.serviceTier}</Tag>}</>:
        <><Tag>最多并发 {p.limit} 张</Tag>{!!used&&<Tag color="processing">{used} 本绘制中</Tag>}</>}
      {p.needsKey&&<Tag color="warning">待填 Key</Tag>}</Space>
    {text&&checked&&<p className="hint" role="status">{checked}</p>}
    {p.issue&&<Alert type="warning" title={p.issue}/>}
    <div className="row group-actions">
      <Space wrap>
        {text?<Button type="primary" ghost icon={<ExperimentOutlined/>} onClick={check} loading={checking} disabled={disabled}>测试文本</Button>:
          <Button type="primary" ghost icon={<ExperimentOutlined/>} disabled={disabled} onClick={()=>{setMounted(true);setOpen(!open)}}>{open?'收起测试':'测试生图'}</Button>}
        {!p.current&&<Button type="link" disabled={disabled||pending} onClick={()=>change('default')}>设为默认</Button>}
      </Space>
      <Space>
        <Button type="text" title="编辑分组" disabled={testing} icon={<EditOutlined/>} onClick={edit}>编辑</Button>
        <Popconfirm title={'删除「'+p.name+'」？'} description="仅删除本组，其他分组和绘本均保留。" onConfirm={()=>change('remove')} okText="删除" okButtonProps={{danger:true}}>
          <Button type="text" danger disabled={testing||pending} icon={<DeleteOutlined/>}>删除</Button>
        </Popconfirm>
      </Space>
    </div>
    <div hidden={!open}>{mounted&&<TrialPanel data={data} source={()=>({id:p.id,name:p.name})} initial={p.model} onBusy={setTesting}/>}</div>
  </Card>
}

export function Services({data,refresh}:Props){
  const [editor,setEditor]=useState<Service|null|undefined>()
  const [kind,setKind]=useState<'text'|'image'>('image')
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
      <Tabs activeKey={kind} onChange={key=>setKind(key==='text'?'text':'image')} items={[
        {key:'image',label:'图片模型（'+imageProviders.length+'）',children:list(imageProviders)},
        {key:'text',label:'文本模型（'+textProviders.length+'）',children:list(textProviders)}
      ]}/>}
    <p className="hint">模型配置和 Key 以明文保存在本机项目根目录的 auth.json，请勿分享该文件。</p>
    {editor!==undefined&&<Editor kind={kind} service={editor??undefined} close={()=>setEditor(undefined)} data={data} refresh={refresh}/>}
  </>
}

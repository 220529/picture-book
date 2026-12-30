import {useEffect,useState} from 'react'
import {confirmModel,useConfirmation} from './feedback'
import {Alert,AutoComplete,Button,Collapse,Form,Input,InputNumber,Select,Tag,Typography} from 'antd'
import {PlusOutlined} from '@ant-design/icons'
import {request,type Actor,type Run,type Profile} from './api'

const capabilities={
  text:{name:'文本模型',setting:'推理深度',test:'测试文本',param:'effort',initial:'',
    options:{'':'模型默认',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'更高'}},
  image:{name:'图片模型',setting:'默认画质',test:'测试生图',param:'quality',initial:'auto',
    options:{auto:'模型默认',low:'草图',medium:'标准',high:'精细'}}
}
type Kind=keyof typeof capabilities
type Model={kind:Kind;model:string;fen:number|null;options:Record<string,string>}
type Saved=Model & {fen:number;code:string;enabled:boolean;preferred:boolean}
type Service={id:string;revision:number;name:string;base:string;models:Saved[]}
type Connections={services:Service[];available:boolean;selfUse?:boolean}
type Result={code:string;actual:number|null;tokens?:number;sample?:string;preview?:string}
type Props={actor:Actor;reload:()=>Promise<void>;run:Run}
function blank(kind:Kind):Model{
  const spec=capabilities[kind]
  return {kind,model:'',fen:null,options:spec.initial?{[spec.param]:spec.initial}:{}}
}

function ServiceForm({actor,original,available,close,saved}:{
  actor:Actor;original?:Service;available:boolean;close:()=>void;saved:(created:number)=>Promise<void>
}){
  const ask=useConfirmation()
  const [name,setName]=useState(original?.name??'')
  const [base,setBase]=useState(original?.base??'')
  const [key,setKey]=useState('')
  const [models,setModels]=useState<Model[]>(()=>original?.models.map(({kind,model,fen,options})=>
    ({kind,model,fen:fen||null,options}))??[blank('text')])
  const [choices,setChoices]=useState<string[]>()
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  function update(i:number,patch:Partial<Model>){
    setModels(items=>items.map((m,j)=>i===j?{...m,...patch}:m))
  }
  async function submit(action:'discover'|'save'){
    if(busy)return
    setError('')
    const connection={id:original?.id,revision:original?.revision,base:base.trim(),key:key.trim()||undefined}
    if(!base.trim()||(!original&&!key.trim()))return setError('请填写中转地址和 API Key。')
    if(key.trim()&&key.trim().length<8)return setError('API Key 至少需要 8 个字符。')
    if(original&&base.trim()!==original.base&&!key.trim())return setError('变更地址时请重新输入 API Key。')
    setBusy(action)
    try{
      if(action==='discover'){
        if(!await ask({title:'获取模型列表？',okText:'获取模型',
          content:<>将使用这组 API Key 向以下地址请求模型列表。
            <Typography.Paragraph code style={{marginBlock:'8px 0'}}>{connection.base}</Typography.Paragraph></>}))return
        const result=await request<{models:string[]}>('admin/relays/discover',actor,'POST',connection)
        setChoices(result.models)
      }else{
        if(!name.trim())return setError('请填写服务名称。')
        if(models.some(m=>!m.model.trim()))return setError('请填写每个模型的模型 ID。')
        if(models.some(({fen})=>fen!=null&&(!Number.isInteger(fen)||fen<0||fen>100000)))
          return setError('请检查高级设置，预留金额可留空或填 0～100000 之间的整数分值。')
        if(original&&(key.trim()||original.models.some(prev=>!models.some(m=>m.kind===prev.kind&&m.model===prev.model&&
          (m.fen??0)===prev.fen&&JSON.stringify(m.options)===JSON.stringify(prev.options))))&&
          !await ask({title:'保存中转服务的变更？',okText:'保存变更',
            content:'改动的模型需要重新启用并授权。更换 Key 会影响本服务的所有模型。'}))return
        const result=await request<{created:number}>('admin/relays',actor,'PUT',{...connection,name:name.trim(),
          models:models.map(m=>({...m,model:m.model.trim(),fen:m.fen??0}))})
        setKey('')
        await saved(result.created)
      }
    }catch(e){setError((e as Error).message)}finally{setBusy('')}
  }
  return <Form noValidate className="relay-edit" onFinish={()=>submit('save')} autoComplete="off">
    <div className="relay-head"><strong>{original?'编辑中转服务':'添加中转服务'}</strong><Tag>OpenAI 兼容</Tag></div>
    <div className="relay-fields">
      <label>服务名称<Input maxLength={48} value={name} disabled={!!busy} placeholder="例如，绘本创作" onChange={e=>setName(e.target.value)}/></label>
      <label>中转地址<Input value={base} disabled={!!busy} maxLength={512} placeholder="https://example.com/v1"
        onChange={e=>{setBase(e.target.value);setChoices(undefined)}}/></label>
      <label>API Key<Input.Password value={key} autoComplete="new-password" disabled={!!busy} maxLength={1024}
        placeholder={original?'留空保留原 Key':'后端加密保存'} onChange={e=>{setKey(e.target.value);setChoices(undefined)}}/></label>
    </div>
    <div className="actions">
      <Button disabled={!available||!!busy} loading={busy==='discover'} onClick={()=>void submit('discover')}>获取模型</Button>
      {choices?<Alert showIcon type={choices.length?'success':'info'} title={'获取到 '+choices.length+' 个模型，可在下方搜索或手填。'}/>:
        <Typography.Text type="secondary">只填 HTTPS 域名会补上 /v1。也可直接填写模型 ID。</Typography.Text>}
    </div>
    {models.map((m,i)=>{
      const spec=capabilities[m.kind]
      return <div className="relay-fields relay-model" key={i}>
        <label>用途<Select<Kind> aria-label="模型用途" value={m.kind} disabled={!!busy}
          onChange={kind=>update(i,blank(kind))}
          options={(Object.keys(capabilities) as Kind[]).map(value=>({value,label:capabilities[value].name}))}/></label>
        <label>模型 ID<AutoComplete aria-label={spec.name+' ID'} value={m.model} disabled={!!busy} allowClear
          placeholder="选择或手填模型 ID" options={choices?.filter(v=>v.toLowerCase().includes(m.model.toLowerCase())).map(value=>({value}))}
          onChange={v=>update(i,{model:v??''})}/></label>
        <label>{spec.setting}<Select aria-label={spec.setting} value={m.options[spec.param]??spec.initial} disabled={!!busy}
          onChange={value=>update(i,{options:value?{[spec.param]:value}:{}})}
          options={Object.entries(spec.options).map(([value,label])=>({value,label}))}/></label>
        <Button disabled={models.length===1||!!busy} type="text" danger onClick={()=>setModels(models.filter((_,j)=>i!==j))}>移除</Button>
      </div>
    })}
    <div className="actions">{(Object.keys(capabilities) as Kind[]).map(k=>
      <Button key={k} disabled={!!busy||models.length>=32} onClick={()=>setModels([...models,blank(k)])} icon={<PlusOutlined/>}>
        添加{capabilities[k].name}</Button>)}</div>
    <Collapse size="small" defaultActiveKey={original?.models.some(m=>m.fen>0)?['budget']:[]} items={[{
      key:'budget',label:'高级设置 · 金额预留（选填）',
      extra:<Tag color={models.some(m=>m.fen)?'blue':undefined}>{models.some(m=>m.fen)?'已设置':'未启用'}</Tag>,
      children:<>
        <Typography.Paragraph type="secondary">留空或填 0 即可关闭。填写后，每次调用前会检查全库和个人的每日预算。实际收费以中转账单为准。</Typography.Paragraph>
        {models.map((m,i)=><div className="relay-head" key={i}>
          <span>{capabilities[m.kind].name} · {m.model||'第 '+(i+1)+' 项'}</span>
          <InputNumber aria-label={capabilities[m.kind].name+'单次预留'} min={0} max={100000} changeOnBlur={false}
            value={m.fen} placeholder="不预留" suffix="分/次" style={{width:160}} disabled={!!busy} onChange={fen=>update(i,{fen})}/>
        </div>)}
      </>
    }]}/>
    <Typography.Text type="secondary">可添加多个模型。{actor.localSelfUse?'本机自用模式无需近期重登。':'管理服务请在登录后 10 分钟内完成。'}</Typography.Text>
    {error&&<Alert type="error" title={error} showIcon/>}
    <div className="actions"><Button type="primary" htmlType="submit" disabled={!!busy} loading={busy==='save'}>保存服务</Button>
      <Button disabled={!!busy} onClick={close}>取消</Button></div>
  </Form>
}

export function RelayServices({actor,reload,run}:Props){
  const ask=useConfirmation()
  const [data,setData]=useState<Connections>()
  const [editing,edit]=useState<Service|null>()
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [result,setResult]=useState<Result>()
  const [testing,setTesting]=useState('')
  useEffect(()=>{
    let live=true
    request<Connections>('admin/relays',actor).then(d=>{if(live){setError('');setData(d)}}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[actor])
  async function configure(p:Saved,enabled:boolean,preferred=false){
    if(!await confirmModel(ask,p.model,enabled,preferred))return
    run(async()=>{
      await request('models/'+p.code,actor,'PUT',{enabled,preferred})
      setNotice(enabled&&!preferred?'已启用。请在「模型与每日额度」为本人勾选模型并保存。'+(p.fen?'此模型已开启预留，请同时设置全库和个人的每日预算。':''):'')
      await reload()
    })
  }
  async function remove(s:Service){
    if(!await ask({title:'删除中转服务「'+s.name+'」？',okText:'删除服务',danger:true,
      content:'该服务的所有模型和关联授权将被移除。已有绘本和用量记录会保留。'}))return
    run(async()=>{
      await request('admin/relays',actor,'DELETE',{id:s.id,revision:s.revision})
      setResult(undefined);setNotice('已删除服务。');await reload()
    })
  }
  async function test(s:Service,m:Saved){
    if(!await ask({title:capabilities[m.kind].test+'？',okText:'确认测试',
      content:<><p>向「{s.name}」的 {m.model} 发送一次固定示例。</p>
        <Alert showIcon type="warning" title={(m.fen?'预留 '+m.fen+' 分，':'')+'本次测试可能产生真实费用。'}/></>}))return
    run(async()=>{
      setTesting(m.code);setResult(undefined);setNotice('')
      try{
        const reply=await request<Omit<Result,'code'>>('admin/relays/probe',actor,'POST',
          {operation:crypto.randomUUID(),model:m.code,kind:m.kind,confirmFen:m.fen})
        setResult({...reply,code:m.code})
      }finally{setTesting('');await reload()}
    })
  }
  return <section className="panel relays" aria-label="中转服务">
    <div className="relay-head"><div><h2>中转服务</h2><p className="muted">为文本和图片选择服务。API Key 加密保存，只有超级管理员可以管理。</p></div>
      {editing===undefined&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>{edit(null);setNotice('')}}>添加服务</Button>}
    </div>
    {error&&<Alert type="error" title={error}/>}
    {data&&!data.available&&<Alert type="info" title="当前环境禁止中转调用。可以编辑配置，获取模型和测试已关闭。"/>}
    {notice&&<Alert type="success" title={notice} showIcon/>}
    {editing!==undefined?<ServiceForm actor={actor} available={!!data?.available} original={editing??undefined} close={()=>edit(undefined)}
      saved={async count=>{edit(undefined);setResult(undefined);setNotice(actor.localSelfUse?'已保存。本机自用模式下可直接测试和使用模型。':count?'已保存。新模型默认停用，启用后请在下方分配额度。':'已保存服务。');await reload()}}/>:
    data?.services.map(s=><article className="relay-card" key={s.id}>
      <div className="relay-head"><div><strong>{s.name}</strong><div className="muted">{s.base}</div></div>
        <div className="actions"><Button onClick={()=>{edit(s);setNotice('')}}>编辑</Button>
          <Button danger type="text" onClick={()=>remove(s)}>删除服务</Button></div></div>
      {s.models.map(m=>{
        const spec=capabilities[m.kind]
        const allowed=actor.models.some((p:Profile)=>p.code===m.code)
        const selfUse=!!data.selfUse||!!actor.localSelfUse
        return <div className="relay-entry" key={m.code}>
          <div className="relay-head">
            <div><Tag color={m.kind==='text'?'blue':'green'}>{spec.name}</Tag><strong>{m.model}</strong>
              {m.preferred&&<Tag color="gold">默认</Tag>}
              <div className="muted">{m.fen>0&&'预留 '+m.fen+' 分/次 · '}{spec.setting} {Object.entries(spec.options).find(([v])=>v===m.options[spec.param])?.[1]??'模型默认'}
                {' · '}{selfUse?'本机自用可用':!m.enabled?'已停用':allowed?'已授权本人':'待分配权限'}</div></div>
            <div className="actions">
              {!selfUse&&<Button disabled={!m.enabled&&!data.available} onClick={()=>configure(m,!m.enabled)}>{m.enabled?'停用':'启用'}</Button>}
              {m.enabled&&!m.preferred&&<Button onClick={()=>configure(m,true,true)}>设为默认</Button>}
              <Button disabled={(!selfUse&&(!allowed||!m.enabled))||!data.available} loading={testing===m.code} onClick={()=>test(s,m)}>{spec.test}</Button>
            </div>
          </div>
          {result?.code===m.code&&<Alert showIcon type={result.actual===null&&m.fen?'warning':'success'}
            title={'测试成功 · '+(result.actual===null?(m.fen?'费用待核对':'费用未返回'):result.actual+' 分')+(result.tokens===undefined?'':' · '+result.tokens+' Token')}
            description={result.preview?<img src={'data:image/png;base64,'+result.preview} alt="中转测试缩略图"/>:result.sample}/>}
        </div>
      })}
    </article>)}
  </section>
}

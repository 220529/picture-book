import {useEffect,useState} from 'react'
import {Alert,App,Button,Checkbox,Form,InputNumber,Spin} from 'antd'
import {confirmModel,useConfirmation} from './feedback'
import {request,type Actor,type Profile,type Run,type Usage} from './api.ts'

type Member={id:string;login:string;role:string;daily_images:number;daily_text:number;daily_fen:number;models:string[];disabled:boolean}

export function Models({actor,run,reload}:{actor:Actor;run:Run;reload:()=>Promise<void>}){
  const ask=useConfirmation()
  const {message}=App.useApp()
  const [info,setInfo]=useState<{models:Profile[];members:Member[];totals?:Usage}>()
  const [error,setError]=useState(false)
  const admin=actor.role==='admin'
  useEffect(()=>{
    let current=true
    setError(false)
    Promise.all([request<Profile[]>('admin/models',actor),admin?request<Member[]>('members',actor):[],
      admin?request<Usage>('admin/usage',actor):undefined])
      .then(([models,members,totals])=>{if(current)setInfo({models,members,totals})})
      .catch(()=>{if(current)setError(true)})
    return ()=>{current=false}
  },[actor,admin])
  if(error)return <Alert type="error" showIcon title="暂时无法读取模型配置。"/>
  if(!info)return <Spin/>
  const {models,members,totals}=info
  const budgeting=models.some(p=>p.enabled&&p.fen>0)
  const allowed=models.filter(p=>p.enabled).map(p=>({value:p.code,label:p.label??p.code}))
  async function configure(p:Profile,enabled:boolean,preferred=false){
    if(!await confirmModel(ask,p.code,enabled,preferred))return
    run(async()=>{await request('models/'+p.code,actor,'PUT',{enabled,preferred});await reload()})
  }
  function form(m?:Member){
    const key=m?.id??'library'
    return <Form key={key} name={'budget-'+key} className="budget-form" layout="vertical" requiredMark={false}
      noValidate initialValues={{images:m?.daily_images??totals?.rows[0].quota,text:m?.daily_text??totals?.rows[1].quota,
        fen:m?.daily_fen??totals?.budget,models:m?.models}}
      onFinish={({images,text,fen,models:selected=[]})=>run(async()=>{
        const grants=allowed.map(p=>p.value).filter(code=>selected.includes(code))
        await request('budgets/'+key,actor,'PUT',{images,text,fen:fen??0,...m?{models:grants}:{}})
        message.success('已保存额度')
        await reload()
      })}>
      <div className="actions"><b>{m?.login??'全库'}</b>
        {(['images','text','fen'] as const).map(name=>{
          const max=name==='fen'?10000000:10000
          return <Form.Item key={name} name={name} hidden={name==='fen'&&!budgeting} label={{images:'每日绘图',text:'每日文本',fen:'预算（分）'}[name]}
            rules={[{required:name!=='fen'||budgeting,type:'integer',min:0,max,message:'请输入 0 到 '+max+' 的整数'}]}>
            <InputNumber name={name} min={0} max={max} changeOnBlur={false}/>
          </Form.Item>
        })}
        {m&&<Form.Item name="models"><Checkbox.Group options={allowed}/></Form.Item>}
        <Button htmlType="submit">保存额度</Button>
        {m?.role==='creator'&&<Button danger onClick={async()=>{
          if(await ask({title:'停用成员「'+m.login+'」？',okText:'停用成员',danger:true,
            content:'将撤销该成员在本库的所有会话和排队操作。'}))run(async()=>{
            await request('members/'+key+'/disable',actor,'POST',{})
            await reload()
          })
        }}>停用成员</Button>}
      </div>
    </Form>
  }
  return <details className="panel meter">
    <summary>模型与每日额度</summary>
    {actor.localSelfUse?<Alert type="info" showIcon title="本机自用模式已关闭模型授权和每日次数限制。已配置的中转模型可直接测试和使用。"
      description="恢复这些控制时，在启动命令前设置 PB_DEV_MODEL_CONTROLS=on 并重启 pnpm dev。"/>:<>
    {actor.managesModels&&models.filter(p=>!p.code.startsWith('relay-')).map(p=><div key={p.code} className="row">
      <span>{p.kind==='text'?'文本':'绘图'} · {p.code} · {p.remote?(p.fen?'预留 '+p.fen+' 分/次':'不限制金额'):'本机模拟'}{p.preferred?' · 默认':''}</span>
      <div className="actions"><Button onClick={()=>configure(p,!p.enabled)}>{p.enabled?'停用':'启用'}</Button>
        {p.enabled&&!p.preferred&&<Button onClick={()=>configure(p,true,true)}>设为默认</Button>}</div>
    </div>)}
    {admin&&<><Alert type="info" showIcon title="额度按北京时间每日重置" description={'请为成员勾选模型并保存。中转测试也计入次数。'+(budgeting?'仅开启金额预留的模型需要设置全库和个人的每日预算。':'当前中转模型未开启金额预留，预算输入可留空。')}/>
      {form()}{members.filter(m=>!m.disabled).map(form)}</>}
    </>}
  </details>
}

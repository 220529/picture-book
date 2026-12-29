import {useEffect,useState} from 'react'
import {Button} from 'antd'
import {request,type Actor,type Profile,type Run,type Usage} from './api.ts'

type Member={id:string;login:string;role:string;daily_images:number;daily_text:number;daily_fen:number;models:string[];disabled:boolean}

export function Models({actor,run,reload}:{actor:Actor;run:Run;reload:()=>Promise<void>}){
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
  if(error)return <p role="status">暂时无法读取模型配置。</p>
  if(!info)return null
  const {models,members,totals}=info
  function configure(p:Profile,enabled:boolean,preferred=false){
    if(!confirm((preferred?'设为默认':enabled?'启用':'停用')+' '+p.code+'？'))return
    run(async()=>{await request('models/'+p.code,actor,'PUT',{enabled,preferred});await reload()})
  }
  function form(m?:Member){
    const key=m?.id??'library'
    return <form key={key} onSubmit={e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      run(async()=>{
        await request('budgets/'+key,actor,'PUT',{images:Number(data.get('images')),text:Number(data.get('text')),
          fen:Number(data.get('fen')),...m?{models:data.getAll('models')}:{}})
        await reload()
      })
    }}>
      <div className="actions"><b>{m?.login??'全库'}</b>
        <label>每日绘图<input name="images" required type="number" min="0" max="10000" defaultValue={m?.daily_images??totals?.rows[0].quota}/></label>
        <label>每日文本<input name="text" required type="number" min="0" max="10000" defaultValue={m?.daily_text??totals?.rows[1].quota}/></label>
        <label>预算（分）<input name="fen" required type="number" min="0" max="10000000" defaultValue={m?.daily_fen??totals?.budget}/></label>
        {m&&models.filter(p=>p.enabled).map(p=><label className="inline" key={p.code}>
          <input type="checkbox" name="models" value={p.code} defaultChecked={m.models.includes(p.code)}/>{p.code}</label>)}
        <Button htmlType="submit">保存额度</Button>
        {m?.role==='creator'&&<Button danger onClick={()=>{
          if(confirm('停用 '+m.login+' 并撤销该成员在本库的所有会话和排队操作？'))run(async()=>{
            await request('members/'+key+'/disable',actor,'POST',{})
            await reload()
          })
        }}>停用成员</Button>}
      </div>
    </form>
  }
  return <details className="panel meter">
    <summary>模型与每日额度</summary>
    {actor.managesModels&&models.map(p=><div key={p.code} className="row">
      <span>{p.kind==='text'?'文本':'绘图'} · {p.code} · {p.remote?p.fen+' 分/次':'本机模拟'}{p.preferred?' · 默认':''}</span>
      <div className="actions"><Button onClick={()=>configure(p,!p.enabled)}>{p.enabled?'停用':'启用'}</Button>
        {p.enabled&&!p.preferred&&<Button onClick={()=>configure(p,true,true)}>设为默认</Button>}</div>
    </div>)}
    {admin&&<><p className="muted">按北京时间重置。只勾选允许成员使用的模型，模拟也占用次数。</p>
      {form()}{members.filter(m=>!m.disabled).map(form)}</>}
  </details>
}

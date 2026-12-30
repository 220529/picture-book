import {useEffect,useState} from 'react'
import {Alert,Space,Spin} from 'antd'
import {modelLabel,request,type Actor,type Bill,type Usage} from './api.ts'

const money=(fen:number)=>'¥'+(fen/100).toFixed(2)
const states:Record<string,string>={settled:'结算',reserved:'预留',review:'待核',released:'释放'}

export function Meter({actor,library,refresh}:{actor:Actor;library:boolean;refresh:unknown}){
  const [show,setShow]=useState(false)
  const [data,setData]=useState<{personal:Usage;total?:Usage;bills:Bill[]}>()
  const [error,setError]=useState(false)
  useEffect(()=>{
    if(!library&&!show)return
    let live=true
    setData(undefined)
    setError(false)
    Promise.all([request<Usage>('usage',actor),library?request<Usage>('admin/usage',actor):undefined,
      request<Bill[]>(library?'admin/receipts':'receipts',actor)])
      .then(([personal,total,bills])=>{if(live)setData({personal,total,bills})})
      .catch(()=>{if(live)setError(true)})
    return ()=>{live=false}
  },[actor,library,refresh,show])
  if(!show&&!library)return <details className="panel meter" onToggle={e=>{if(e.currentTarget.open)setShow(true)}}>
    <summary>今日用量与回执</summary>
  </details>
  if(!data)return error?<Alert type="error" showIcon title="用量暂不可用，请刷新。"/>:<Space role="status"><Spin size="small"/>正在读取用量…</Space>
  function summary(name:string,info:Usage){
    return <div><b>{name} · 预算 {money(info.budget)}</b>
      {info.rows.map(r=><p key={r.kind}>{r.kind==='image'?'绘图':'文本'}{actor.localSelfUse?' · 本机自用，不限次数':'上限 '+r.quota} · 预留 {r.reserved} · 结算 {r.settled} · 释放 {r.released} · 待核 {r.review} · 占用预算 {money(r.held+r.budgeted)} · 实付 {money(r.charged)} · Token {r.tokens??'暂无'}{r.unknown?' · 费用未返回 '+r.unknown+' 次':''}</p>)}
    </div>
  }
  return <details className="panel meter" open={library||show}>
    <summary>今日用量 · {data.personal.day} 北京时间</summary>
    {summary('本人',data.personal)}
    {data.total&&summary('本库',data.total)}
    <details><summary>{library?'本库':'本人'}最近 {data.bills.length} 笔</summary>
      {data.bills.map(b=><p key={b.attempt_id}>{b.usage_day} · {modelLabel(actor,b.model,b.model_version)} · {states[b.state]} · {b.actual_fen===null?(b.estimate_fen?'预估 '+money(b.estimate_fen):'费用未返回'):money(b.actual_fen)}{b.total_tokens===null?'':' · Token '+b.total_tokens}<br/><small>{b.attempt_id}</small></p>)}
    </details>
  </details>
}

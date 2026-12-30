import {useState} from 'react'
import {useConfirmation} from './feedback'
import {Alert,Button} from 'antd'
import {request,type Actor,type Run} from './api.ts'

type Device={id:string;current:boolean;active_at:string;issued_at:string}
type Invite={id:string;expires_at:string}
type Status={last_success?:string;last_copy?:string;latest?:{result:string;started:string;works:number;images:number}}
type Event={login:string;action:string;occurred_at:string}
type Props={actor:Actor;run:Run;clear:()=>void;admin:boolean;expanded?:boolean}

export function Account({actor,run,clear,admin,expanded}:Props){
  const ask=useConfirmation()
  const [status,setStatus]=useState<Status>()
  const [devices,setDevices]=useState<Device[]>([])
  const [code,setCode]=useState('')
  const [invites,setInvites]=useState<Invite[]>([])
  const [events,setEvents]=useState<Event[]>([])
  const update=async()=>{
    setDevices(await request('sessions',actor))
    if(admin){
      if(actor.managesModels)setStatus(await request('admin/backups',actor))
      setInvites(await request('invites',actor))
      setEvents(await request('admin/audit',actor))
    }
  }
  const logout=(session:string)=>run(async()=>{
    const result=await request<{signedOut:boolean}>('logout',actor,'POST',{session})
    if(result.signedOut)clear()
    else await update()
  })
  return <details className="panel meter" open={expanded} onToggle={e=>{
    setCode('')
    if(e.currentTarget.open)run(update)
  }}>
    <summary>{admin?'邀请与审计 · ':''}我的设备和账号找回</summary>
    {devices.map(d=><div key={d.id} className="row">
      <span>{d.current?'当前设备':'其他设备'} · 登录于 {new Date(d.issued_at).toLocaleString()} · 最近活动 {new Date(d.active_at).toLocaleString()}</span>
      {!d.current&&<Button onClick={()=>logout(d.id)}>退出此设备</Button>}
    </div>)}
    <div className="actions">
      <Button onClick={async()=>{if(await ask({title:'退出全部设备？',okText:'全部退出',danger:true,
        content:'当前设备也会退出，继续使用需要重新登录。'}))logout('all')}}>退出全部设备</Button>
      <Button onClick={async()=>{
        if(await ask({title:'生成新的找回码？',okText:'生成找回码',
          content:'旧找回码会立即失效。请将新码保存到自己的密码管理器。'}))run(async()=>{
          const reply=await request<{code:string}>('recovery-code',actor,'POST',{})
          setCode('本人一次性找回码 '+reply.code)
        })
      }}>生成找回码</Button>
      {admin&&<Button onClick={()=>run(async()=>{
        const reply=await request<{code:string}>('invites',actor,'POST',{})
        setCode('24 小时内可用一次的邀请 '+reply.code)
        await update()
      })}>邀请零额度成员</Button>}
    </div>
    {code&&<Alert type="warning" showIcon title="请妥善保存，关闭后不再显示。" description={code}/>}
    {admin&&<>
      {status&&<div>
        <h3>备份检查</h3>
        <p>最近成功 {status.last_success?new Date(status.last_success).toLocaleString():'暂无'} · 独立副本 {status.last_copy?new Date(status.last_copy).toLocaleString():'暂无'}</p>
        {status.latest&&<Alert showIcon type={status.latest.result==='ok'?'success':status.latest.result==='failed'?'error':'info'}
          title={'最近一次备份 · '+new Date(status.latest.started).toLocaleString()}
          description={status.latest.result==='ok'?status.latest.works+' 件作品、'+status.latest.images+' 张图':status.latest.result==='failed'?'备份失败，请检查文件、口令和挂载状态。':'执行中，请核对进程状态。'}/>}
      </div>}
      {invites.map(i=><div key={i.id} className="row">
        <span>邀请 {i.id.slice(0,8)} · {new Date(i.expires_at).toLocaleString()} 到期</span>
        <Button onClick={()=>run(async()=>{
          await request('invites/'+i.id,actor,'DELETE',{})
          setCode('')
          await update()
        })}>撤销邀请</Button>
      </div>)}
      <details><summary>本库最近操作</summary>{events.map((e,i)=><p key={i}>{new Date(e.occurred_at).toLocaleString()} · {e.login} · {e.action}</p>)}</details>
    </>}
  </details>
}

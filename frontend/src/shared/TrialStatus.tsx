import {useEffect,useState} from 'react'
import {api,type Progress,type Transfer} from '../api'

export function trialStatus(test:Transfer,now=Date.now()){
  const elapsed=Math.max(0,Math.floor((now-test.started)/1000))
  const bytes=test.bytes??0
  const received=bytes<1e6?Math.ceil(bytes/1000)+' KB':(bytes/1e6).toFixed(2)+' MB'
  return (bytes?'正在接收图片 · 已接收 '+received:'等待图片服务响应')+' · 已用 '+elapsed+' 秒'
}
export function TrialStatus({provider}:{provider:string}){
  const [now,tick]=useState(Date.now)
  const [test,update]=useState<Transfer>(()=>({started:Date.now()}))
  const [offline,warn]=useState(false)
  useEffect(()=>{
    let cancelled=false,timer:number
    const clock=window.setInterval(()=>tick(Date.now()),1000)
    async function poll(){
      const state=await api<Progress>('progress').catch(()=>undefined)
      if(cancelled)return
      const pending=state?.tests.find(t=>t.providerId===provider)
      warn(!state)
      if(pending)update(pending)
      timer=window.setTimeout(poll,1800)
    }
    void poll()
    return ()=>{cancelled=true;clearTimeout(timer);clearInterval(clock)}
  },[provider])
  return <p className="hint" role="status">{trialStatus(test,now)}
    {offline?' · 进度暂时无法刷新，请勿重复提交。':now-test.started>60000?' · 图片服务可能仍在处理，请勿重复提交。':''}
  </p>
}

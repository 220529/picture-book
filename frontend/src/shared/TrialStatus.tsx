import {useEffect,useState} from 'react'
import {api,type Progress,type Transfer} from '../api'
import {Alert,Space,Spin} from 'antd'
import {ElapsedTime} from './ElapsedTime'

export function TransferStatus({transfer,trial=false,offline=false}:{transfer:Transfer;trial?:boolean;offline?:boolean}){
  const bytes=transfer.bytes??0
  const received=bytes<1e6?Math.ceil(bytes/1000)+' KB':(bytes/1e6).toFixed(2)+' MB'
  return <>
    {bytes?'已接收 '+received:'等待图片服务响应'} · 已用 <ElapsedTime started={transfer.started}
      afterMinute={trial&&!offline?' · 图片服务可能仍在处理，请勿重复提交。':null}/>
    {offline&&' · 进度暂时无法刷新，请勿重复提交。'}
  </>
}
export function TrialStatus({provider}:{provider:string}){
  const [test,update]=useState<Transfer>(()=>({started:Date.now()}))
  const [offline,warn]=useState(false)
  useEffect(()=>{
    let cancelled=false,timer:number
    async function poll(){
      const state=await api<Progress>('progress').catch(()=>undefined)
      if(cancelled)return
      const pending=state?.tests.find(t=>t.providerId===provider)
      warn(!state)
      if(pending)update(pending)
      timer=window.setTimeout(poll,1800)
    }
    void poll()
    return ()=>{cancelled=true;clearTimeout(timer)}
  },[provider])
  if(offline)return <Alert type="warning" showIcon title={<TransferStatus transfer={test} trial offline/>}/>
  return <Space role="status"><Spin size="small"/><TransferStatus transfer={test} trial/></Space>
}

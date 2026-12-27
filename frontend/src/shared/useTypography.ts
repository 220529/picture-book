import {useEffect,useRef,useState} from 'react'
import {App} from 'antd'
import {api,reason} from '../api'
import {standardText,readTypography,saveTypography,type ReadingText,type TextGroup} from '../../../shared/typography'

const pending=new Map<TextGroup,Promise<void>>()
// 同一组快速连点按顺序写入，避免慢请求覆盖最后一次选择。
export function useTypography(scope:TextGroup){
  const {message}=App.useApp()
  const [value,set]=useState<ReadingText>(()=>scope==='output'?standardText:readTypography())
  const changed=useRef(false)
  useEffect(()=>{
    let active=true
    async function load(){
      await pending.get(scope)
      const stored=await api<{value?:ReadingText}>('preferences',{scope})
      if(active&&!changed.current&&stored.value)set(stored.value)
    }
    load().catch(e=>{if(active)message.warning(reason(e))})
    return ()=>{active=false}
  },[scope,message])
  function update(next:ReadingText){
    changed.current=true
    set(next)
    if(scope!=='output')saveTypography(next)
    const write=(pending.get(scope)??Promise.resolve())
      .then(()=>api('preferences',{scope,value:next}))
      .catch(e=>{message.warning(reason(e))})
    pending.set(scope,write)
    void write.then(()=>{if(pending.get(scope)===write)pending.delete(scope)})
  }
  return [value,update] as const
}

import {useSyncExternalStore} from 'react'
import {App,Checkbox,Space,Typography} from 'antd'
import {sceneKey} from '../../../shared/scene'
import {UsageInfo} from './UsageInfo'
import {saveSceneChoice,sceneChoice,subscribeScenes} from './scenePreference'
import {isOnline,type Service} from '../api'

export function useSceneChoice(service?:Service,model?:string){
  return useSyncExternalStore(subscribeScenes,()=>sceneChoice(service,model))
}

export type SceneChange={key:string;enabled:boolean}
type Props={service?:Service;model?:string;edit?:SceneChange;change?:(next:SceneChange)=>void;disabled?:boolean}
export function SceneReference({service,model,edit,change,disabled}:Props){
  const {message}=App.useApp()
  const choice=useSceneChoice(service,model)
  const key=sceneKey(service?.sceneScope,model)
  if(!key||!service)return null
  const checked=edit?.key===key?edit.enabled:!!choice
  const update=(enabled:boolean)=>{
    if(change)change({key,enabled})
    else if(!saveSceneChoice(key,enabled))message.error('浏览器未能保存，参考设置没有改变。')
  }
  return <div>
    <Space size={0}>
      <Checkbox disabled={disabled} checked={checked} onChange={e=>update(e.target.checked)}>自动参考同场景插画</Checkbox>
      <UsageInfo>
        同一视角的连续动作参考上一幅。切回原来的视角时参考该视角的第一幅。换地点或机位会分开画。
        <p>只用当前版本的图，每次最多附一张。场景图优先于角色参考图，缺失或超过 4 MB 时按普通方式画。可随时取消勾选。</p>
      </UsageInfo>
    </Space>
    <Typography.Paragraph type="secondary" style={{marginBlock:6}}>{isOnline()?'本账号':'本浏览器'}会为「{service.name}」的 {model} 记住选择。开启后会发送本书插画，需支持参考图，可能计费。</Typography.Paragraph>
  </div>
}

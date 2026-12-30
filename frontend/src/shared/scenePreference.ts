import {preference,changePreference} from './accountPreferences.ts'
import {sceneKey} from '../../../shared/scene.ts'
import type {Service} from '../api/index.ts'

const prefix='picture-book:family:auto-scenes:'
const change='picture-book:scenes-changed'

// 只记明确勾选的服务和模型，不从一次手动重画推断偏好。
export function sceneChoice(service?:Service,model?:string){
  const key=sceneKey(service?.sceneScope,model)
  try{return key&&preference('scene:'+key,()=>localStorage.getItem(prefix+key)==='1')?key:undefined}
  catch{return undefined}
}

export function saveSceneChoice(key:string,enabled:boolean){
  try{
    if(changePreference('scene:'+key,enabled)){window.dispatchEvent(new Event(change));return true}
    if(enabled)localStorage.setItem(prefix+key,'1')
    else localStorage.removeItem(prefix+key)
  }catch{return false}
  window.dispatchEvent(new Event(change))
  return true
}

export function subscribeScenes(update:()=>void){
  window.addEventListener('storage',update)
  window.addEventListener(change,update)
  return ()=>{
    window.removeEventListener('storage',update)
    window.removeEventListener(change,update)
  }
}

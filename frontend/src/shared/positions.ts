import {validPositions,positionsFor as local,savePositions as saveLocal,type Positions} from '../../../shared/placement'
export type {Placement} from '../../../shared/placement'

// 免登录离线 HTML 单独嵌入 shared/placement 中的函数，账号存储只接入 React 页面。
type PositionStore={get:(id:string)=>Positions|undefined;put:(id:string,value:Positions)=>void}
let store:PositionStore|undefined
export function syncPositions(next:PositionStore){store=next}
export function positionsFor(id:string){
  return store?validPositions(store.get(id)):local(id)
}
export function savePositions(id:string,value:Positions){
  if(!store)return saveLocal(id,value)
  store.put(id,value)
  return true
}

// 账号版只读当前书库返回的偏好，避免沿用浏览器里其他人的选择。
type Store={values:Record<string,unknown>;put:(key:string,value:unknown)=>void}
let store:Store|undefined
export function syncPreferences(next:Store){store=next}
export function preference<T>(key:string,fallback:()=>T):T{
  return store?store.values[key] as T:fallback()
}
export function changePreference(key:string,value:unknown){
  if(!store)return false
  store.values[key]=value
  store.put(key,value)
  return true
}

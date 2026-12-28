// 路形、视野和机位相同才能参考。时间、动作等本页状态可以变化。
const space='【场景布局】'
const state='【本页状态】'
const route='【路线】'
const view='【视野】'
export const stateLine=(detail:string)=>state+detail
export function sceneLines(layout:string,details:string[],path?:string,sight?:string){
  return [path&&route+path,sight&&view+sight,space+layout,...details.map(stateLine)].filter(Boolean).join('\n')
}
export function splitScene(prompt:string){
  const lines=prompt.split('\n')
  const isScene=(s:string)=>[space,state,route,view].some(tag=>s.trimStart().startsWith(tag))
  const fixed=lines.filter(isScene).map(line=>line.trimStart())
  const read=(tag:string)=>fixed.find(line=>line.startsWith(tag))?.slice(tag.length).trim()
  return {
    path:read(route),sight:read(view),layout:read(space),
    details:fixed.filter(line=>line.startsWith(state)).map(line=>line.slice(state.length).trim()),
    fixed:fixed.join('\n'),
    body:lines.filter(s=>!isScene(s)).join('\n').trim()
  }
}

// 同机位连拍承接紧邻的动作。中间切过镜头则回到这个视角的首幅，避免把其他地点带进来。
export function sceneSources(pages:{num:number;prompt:string}[],available?:(num:number)=>boolean){
  const first=new Map<string,number>()
  const sources=new Map<number,number>()
  let previous:string|undefined
  let last=0
  for(const {num,prompt} of pages){
    const {layout,path,sight}=splitScene(prompt)
    if(!layout||!Number.isInteger(num)||num<=last)continue
    const key=[path,sight,layout].join('\n')
    const source=previous===key&&last===num-1?last:first.get(key)
    if(source!==undefined)sources.set(num,source)
    if(!available||available(num)){
      if(!first.has(key))first.set(key,num)
      previous=key
      last=num
    }
  }
  return sources
}

export function sceneKey(scope?:string,model?:string){
  return scope&&model?.trim()?scope+':'+model.trim():undefined
}

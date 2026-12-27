// 固定构图和局部变化分别保存在可编辑的最终提示词里。只用固定构图判断是否同景。
const space='【场景布局】'
const state='【本页状态】'
export function sceneLines(layout:string,details:string[]){
  return [space+layout,...details.map(text=>state+text)].join('\n')
}
export function splitScene(prompt:string){
  const lines=prompt.split('\n')
  const isScene=(s:string)=>s.startsWith(space)||s.startsWith(state)
  return {
    layout:lines.find(s=>s.startsWith(space))?.slice(space.length).trim(),
    fixed:lines.filter(isScene).join('\n'),
    body:lines.filter(s=>!isScene(s)).join('\n').trim()
  }
}

export function sceneSources(pages:{num:number;prompt:string}[]){
  const first=new Map<string,number>()
  const sources=new Map<number,number>()
  for(const {num,prompt} of pages){
    const {layout}=splitScene(prompt)
    if(!layout)continue
    const source=first.get(layout)
    if(source===undefined)first.set(layout,num)
    else sources.set(num,source)
  }
  return sources
}

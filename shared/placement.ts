export type Placement='top'|'bottom'|'auto'
export type Positions={base:Placement;pages:Record<number,Placement>}

// 以绘本版本和正文页码为准，封面和长文拆张都不改变原来的页码。
export function validPositions(raw:unknown):Positions{
  const value=raw as Partial<Positions>|null
  const valid=(p:unknown):p is Placement=>p==='top'||p==='bottom'||p==='auto'
  const pages:Positions['pages']={}
  for(const [num,p] of Object.entries(value?.pages??{})){
    if(/^[1-9]\d*$/.test(num)&&valid(p))pages[Number(num)]=p
  }
  return {base:valid(value?.base)?value.base:'top',pages}
}
export function positionsFor(id:string):Positions{
  try{return validPositions(JSON.parse(localStorage.getItem('reading-position:'+id)??'null'))}
  catch{return validPositions(null)}
}
export function savePositions(id:string,value:Positions){
  try{localStorage.setItem('reading-position:'+id,JSON.stringify(value));return true}
  catch{return false}
}

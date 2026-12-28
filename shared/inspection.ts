import {sceneSources} from './scene.ts'

type Page={num:number;image?:string;text:string;prompt:string}
export type InspectionInput={
  id:string;num:number;textProvider:string;base:string;protocol:string;model:string
  pages:(Page & {src:string})[]
}
export type Inspection={num:number;status:'发现问题'|'待核实'|'未发现问题';evidence:string;fix:string}

// 首张是检查对象。切回之前的机位时，同时核对同场景参照和翻页衔接。
export function inspectionSet<T extends Page>(pages:T[],num:number){
  const ready=new Map(pages.filter(p=>p.image).map(p=>[p.num,p]))
  if(!ready.has(num))return []
  const source=sceneSources(pages,n=>ready.has(n)).get(num)
  const order=new Set([num,source,num-1,num+1])
  return [...order].flatMap(n=>n&&ready.has(n)?[ready.get(n)!]:[]).slice(0,3)
}

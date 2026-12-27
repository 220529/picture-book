import {Button,Segmented,Space} from 'antd'
import type {Placement,Positions} from '../../../shared/placement'

const options=[{value:'top',label:'上方'},{value:'bottom',label:'下方'},{value:'auto',label:'自动避让'}] as const
export function PositionFields({value,page,onChange,manualOnly}:{value:Positions;page:number;onChange:(next:Positions)=>void;manualOnly?:boolean}){
  const count=Object.keys(value.pages).length
  const choices=options.filter(o=>!manualOnly||o.value!=='auto')
  const active=(v?:Placement)=>manualOnly&&v==='auto'?'top':v
  return <Space orientation="vertical" size={8}>
    <div>全书默认</div>
    <Segmented aria-label="全书浮字位置" options={choices} value={active(value.base)}
      onChange={base=>onChange({...value,base})}/>
    <div>{page?'第 '+page+' 页':'封面'}</div>
    <Segmented<Placement|'inherit'> aria-label="本页浮字位置" options={[{value:'inherit',label:'随全书'},...choices]} value={active(value.pages[page])??'inherit'}
      onChange={v=>{
        const pages={...value.pages}
        if(v==='inherit')delete pages[page]
        else pages[page]=v
        onChange({...value,pages})
      }}/>
    {!!count&&<Button size="small" type="link" onClick={()=>onChange({...value,pages:{}})}>清除 {count} 处单独调整</Button>}
  </Space>
}

import {lazy,Suspense,useState} from 'react'
import {Button,Spin} from 'antd'
import {ArrowRightOutlined,ReadOutlined} from '@ant-design/icons'

const Reader=lazy(()=>import('./Reader'))
type Props={id:string;storyId:string;label:string;onClose?:()=>void;disabled?:boolean;primary?:boolean}
export function ReadButton({id,storyId,label,onClose,disabled,primary}:Props){
  const [open,show]=useState(false)
  return <>
    <Button type={primary?'primary':'link'} disabled={disabled} icon={primary?<ReadOutlined/>:<ArrowRightOutlined/>}
      iconPlacement={primary?'start':'end'} onClick={()=>show(true)}>{label}</Button>
    {open&&<Suspense fallback={<Spin fullscreen/>}>
      <Reader id={id} storyId={storyId} close={()=>{show(false);onClose?.()}}/>
    </Suspense>}
  </>
}

import {useState} from 'react'
import {Button,Image,Tooltip} from 'antd'
import {ExpandOutlined,PictureOutlined} from '@ant-design/icons'

export function Picture({src,alt,href}:{src:string;alt:string;href?:string}){
  const [open,setOpen]=useState(false)
  const [broken,setBroken]=useState('')
  if(broken===src){
    const fallback=<><PictureOutlined/><span>图片暂不可用</span></>
    return href?<a href={href} className="cover missing">{fallback}</a>:<div className="cover missing">{fallback}</div>
  }
  const image=<Image src={src} alt={alt} loading="lazy" width="100%" onError={()=>setBroken(src)}
    preview={{open,cover:false,onOpenChange:next=>{if(!href||!next)setOpen(next)}}}/>
  return <div className="picture">
    {href?<a href={href}>{image}</a>:image}
    <Tooltip title="放大查看"><Button shape="circle" size="large" className="zoom" aria-label={'放大查看'+alt}
      icon={<ExpandOutlined/>} onClick={()=>setOpen(true)}/></Tooltip>
  </div>
}

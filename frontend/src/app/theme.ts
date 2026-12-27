import {createContext} from 'react'
import type {ThemeConfig} from 'antd'

export const colors=[
  ['松绿','#236552'],['湖蓝','#1677ff'],['靛蓝','#3659be'],['藤紫','#722ed1'],['玫红','#ba346e'],['陶橙','#b45022']
]
export const themeKey='picture-book:theme'
export const ThemeColor=createContext({color:colors[0][1],change:(_color:string)=>{}})
export function savedColor(){
  try{
    const value=localStorage.getItem(themeKey)
    if(value&&colors.some(([,hex])=>hex===value))return value
  }catch{}
  return colors[0][1]
}

export function appTheme(color:string):ThemeConfig{
  // 深色主色也保持浅色的选中背景，让标题和标签有足够对比度。
  const tint=(strength:number)=>'#'+[1,3,5].map(i=>{
    const channel=parseInt(color.slice(i,i+2),16)
    return Math.round(255-(255-channel)*strength).toString(16).padStart(2,'0')
  }).join('')
  return {
    token:{
      colorPrimary:color,colorInfo:color,colorLink:color,
      colorPrimaryBg:tint(.09),colorPrimaryBgHover:tint(.15),colorPrimaryBorder:tint(.34),
      colorInfoBg:tint(.07),colorInfoBorder:tint(.32),
      colorBgLayout:'#f6f7f9',borderRadius:8,controlHeight:36
    },
    components:{
      Layout:{siderBg:'#fff',headerBg:'#fff'},
      Menu:{itemHeight:44,iconSize:18},
      Segmented:{trackBg:'#e8ebef',itemSelectedBg:color,itemSelectedColor:'#fff',trackPadding:3},
      Card:{bodyPadding:20},
      Button:{primaryShadow:'none',defaultShadow:'none'},
    }
  }
}

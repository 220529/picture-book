import {useLayoutEffect,useMemo,useState,useSyncExternalStore} from 'react'
import {createRoot} from 'react-dom/client'
import {App,ConfigProvider,theme} from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {appTheme,savedColor,ThemeColor,themeKey} from './app/theme'
import {LibraryApp} from './app/LibraryApp'
import 'antd/dist/reset.css'
import './app/layout.css'

// 将 Ant Design 的主题值也用于弹层和业务布局。
function ThemeStyles(){
  const {token}=theme.useToken()
  useLayoutEffect(()=>{
    const root=document.documentElement.style
    const vars={primary:token.colorPrimary,hover:token.colorPrimaryHover,tint:token.colorPrimaryBg,
      outline:token.colorPrimaryBorder,ink:token.colorText,muted:token.colorTextSecondary,
      border:token.colorBorderSecondary,line:token.colorBorder,paper:token.colorBgContainer,
      layout:token.colorBgLayout,error:token.colorError,font:token.fontFamily}
    for(const [key,value] of Object.entries(vars))root.setProperty('--'+key,value)
  },[token])
  return null
}

// 触屏一次轻点只触发一次开关，避免设备合成的悬停事件把刚弹出的说明关闭。
const touch=window.matchMedia('(pointer: coarse)')
function subscribeTouch(sync:()=>void){
  touch.addEventListener('change',sync)
  return ()=>touch.removeEventListener('change',sync)
}
function Root(){
  const tapping=useSyncExternalStore(subscribeTouch,()=>touch.matches)
  const [color,setColor]=useState(savedColor)
  const config=useMemo(()=>appTheme(color),[color])
  function change(next:string){
    setColor(next)
    try{localStorage.setItem(themeKey,next)}catch{/* 隐私模式下仅当前窗口生效。 */}
  }
  return <ConfigProvider locale={zhCN} theme={config} popover={{trigger:tapping?'click':['hover','click']}}>
    <ThemeColor.Provider value={{color,change}}>
      <ThemeStyles/>
      <App><LibraryApp/></App>
    </ThemeColor.Provider>
  </ConfigProvider>
}

createRoot(document.getElementById('root')!).render(<Root/>)

import {App,Typography} from 'antd'
import type {ReactNode} from 'react'

type Confirmation={title:string;content?:ReactNode;okText:string;cancelText?:string;danger?:boolean}
export type Ask=(options:Confirmation)=>Promise<boolean>

// 使用根 App 的弹层，沿用主题和中文文案。编辑器和抽屉内部也可以发起确认。
export function useConfirmation():Ask{
  const {modal}=App.useApp()
  return async({title,content,okText,cancelText='取消',danger=false})=>await modal.confirm({
    title,content:content&&<div style={{overflowWrap:'anywhere'}}>{content}</div>,
    okText,cancelText,centered:true,mask:{closable:false},focusable:{autoFocusButton:'cancel'},
    okButtonProps:{danger},zIndex:1500
  })
}

export function confirmModel(ask:Ask,name:string,enabled:boolean,preferred:boolean){
  const action=preferred?'设为默认':enabled?'启用':'停用'
  return ask({title:action+'模型？',okText:action,danger:!enabled,
    content:<><Typography.Text strong>{name}</Typography.Text>
      <div>{preferred?'同类模型的原默认设置将被替换。':enabled?'已获授权的成员可在额度内使用该模型。':'尚未派发的请求将无法继续使用该模型。'}</div></>})
}

import {useState} from 'react'
import {App,Button,Checkbox,Space} from 'antd'
import {DeleteOutlined} from '@ant-design/icons'
import {api,isOnline,reason,type Entry} from '../api'
import {bookTime} from './shelfBooks'
import {forgetEdition} from '../shared/reading'
import {shelfPurpose} from '../shared/artPreferences'

type Props={books:Entry[];ids:string[];select:(ids:string[])=>void;close:()=>void;refresh:()=>void}
export function BatchDelete({books,ids,select,close,refresh}:Props){
  const {modal,message}=App.useApp()
  const [busy,setBusy]=useState(false)
  const chosen=books.filter(book=>ids.includes(book.id))
  const count=chosen.length
  async function remove(){
    if(busy||!count)return
    if(!await modal.confirm({
      title:isOnline()?'永久删除选中的 '+count+' 本绘本？':'将选中的 '+count+' 本绘本移入系统废纸篓？',
      content:<>
        <p>会同时移除所选绘本的全部配图，应用内无法恢复。</p>
        <ul className="deletion-list">{chosen.map(b=><li key={b.id}>
          《{b.title}》 {b.style.split('，')[0]} · {shelfPurpose(b.size,b.format).label}
          <div className="hint">{bookTime(b.created)} · {b.total} 幅</div>
        </li>)}</ul>
      </>,
      okText:isOnline()?'永久删除':'移入废纸篓',cancelText:'取消',okButtonProps:{danger:true},focusable:{autoFocusButton:'cancel'}
    }))return
    setBusy(true)
    try{
      await api('books/remove-batch',{ids:chosen.map(book=>book.id)})
      for(const book of chosen)forgetEdition(book.storyId,book.id)
      message.success(isOnline()?'已删除 '+count+' 本绘本，正在清理文件':'已将 '+count+' 本绘本移入系统废纸篓')
      close()
    }catch(e){message.error(reason(e))}finally{setBusy(false);refresh()}
  }
  return <Space size={6} className="batch-actions">
    <Checkbox checked={!!count&&count===books.length} indeterminate={!!count&&count<books.length}
      disabled={busy||!books.length} onChange={e=>select(e.target.checked?books.map(book=>book.id):[])}>全选</Checkbox>
    <Button type="text" disabled={busy} onClick={close}>取消</Button>
    <Button danger type="primary" icon={<DeleteOutlined/>} disabled={!count} loading={busy} onClick={remove}>删除 ({count})</Button>
  </Space>
}

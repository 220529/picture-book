import {useSyncExternalStore,type ReactNode} from 'react'
import {clockTime,formatDuration,subscribeClock} from './elapsed'

// 只有计时文字订阅时钟。状态查询、列表和插画不需要跟着每秒刷新。
export function ElapsedTime({started,afterMinute}:{started:number;afterMinute?:ReactNode}){
  const now=useSyncExternalStore(subscribeClock,clockTime)??Date.now()
  const seconds=(now-started)/1000
  return <>
    <span role="timer" aria-live="off" style={{fontVariantNumeric:'tabular-nums',whiteSpace:'nowrap'}}>{formatDuration(seconds)}</span>
    {seconds>=60&&afterMinute}
  </>
}

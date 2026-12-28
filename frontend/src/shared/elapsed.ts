// 运行中按整秒向下取整。完成后的记录可保留小数精度，先舍入再进位。
export function formatDuration(seconds:number,precision:0|1|2=0){
  if(!Number.isFinite(seconds))return '—'
  const value=Math.max(0,seconds)
  const [whole,fraction='']=precision?value.toFixed(precision).split('.'):[String(Math.floor(value))]
  const total=Number(whole)
  const minutes=Math.floor(total/60)
  const hours=Math.floor(minutes/60)
  const unit=(n:number,pad:boolean)=>String(n).padStart(pad?2:1,'0')
  const part=fraction.replace(/0+$/,'')
  return (hours?hours+' 小时 ':'')+(minutes?unit(minutes%60,!!hours)+' 分 ':'')+
    unit(total%60,!!minutes)+(part?'.'+part:'')+' 秒'
}

// 所有任务共用一个时钟。后台标签页暂停，恢复时按实际时间校准，不累计定时器次数。
const listeners=new Set<()=>void>()
let time:number|undefined
let timer:number|undefined
function tick(){
  time=Date.now()
  for(const update of listeners)update()
}
function sync(){
  window.clearInterval(timer)
  timer=undefined
  if(document.hidden)return
  tick()
  timer=window.setInterval(tick,1000)
}
export function subscribeClock(update:()=>void){
  listeners.add(update)
  if(listeners.size===1){
    document.addEventListener('visibilitychange',sync)
    sync()
  }
  return ()=>{
    listeners.delete(update)
    if(listeners.size)return
    document.removeEventListener('visibilitychange',sync)
    window.clearInterval(timer)
    timer=undefined
    time=undefined
  }
}
export const clockTime=()=>time

import {BufferTarget,CanvasSource,Mp4OutputFormat,Output,canEncodeVideo} from 'mediabunny'
import type {BookFormat} from '../../../shared/bookFormat.ts'

const frameRate=24
export function videoSupported({width,height}:BookFormat){
  return canEncodeVideo('avc',{width,height,frameRate})
}

// 每页开头插入关键帧，便于在剪辑软件里按页拆分和配音。不录屏，不调用网络服务。
export async function createVideo({width,height}:BookFormat){
  const target=new BufferTarget()
  const output=new Output({format:new Mp4OutputFormat(),target})
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d',{alpha:false})!
  const source=new CanvasSource(canvas,{codec:'avc',bitrate:6_000_000})
  output.addVideoTrack(source,{frameRate})
  await output.start()
  let frame=0
  return {
    async add(page:HTMLCanvasElement,seconds:number,progress:(fraction:number)=>void,signal:AbortSignal){
      ctx.drawImage(page,0,0)
      const count=frameRate*seconds
      for(let i=0;i<count;i++){
        signal.throwIfAborted()
        await source.add(frame++/frameRate,1/frameRate,{keyFrame:i===0})
        if(i%12===0)progress(i/count)
      }
    },
    async finish(){
      await output.finalize()
      return new Blob([target.buffer!],{type:'video/mp4'})
    },
    async cancel(){await output.cancel().catch(()=>{})}
  }
}

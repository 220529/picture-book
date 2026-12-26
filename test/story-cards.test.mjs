import {test} from 'node:test'
import assert from 'node:assert/strict'
import {wrapText,splitLines} from '../frontend/src/features/storyCards.ts'
import {textSpots} from '../shared/floatText.ts'
import {StoryZip} from '../frontend/src/shared/zip.ts'

test('手机排字保留对白、标点和组合字符，长段优先选句尾换张',()=>{
  const text='小兔说：“晚安！”\n妈妈牵着小兔👩‍👧，一起走回家。'
  const lines=wrapText(text,s=>[...s].length,5)
  assert.equal(lines.join(''),text.replace('\n',''))
  assert(lines.some(s=>s.includes('👩‍👧')))
  assert.deepEqual(wrapText('“咦，谁叫我呀？”小兔竖起了长耳朵。',s=>[...s].length,10),['“咦，谁叫我呀？”','小兔竖起了长耳朵。'])
  const long=['一','二','三。','四','五','六','七']
  assert.deepEqual(splitLines(long),[long.slice(0,3),long.slice(3)])
  assert.deepEqual(splitLines(Array(6).fill('鹅')).map(p=>p.length),[4,2])
  assert.deepEqual(splitLines(lines).flat(),lines)
})

test('全图浮字避开复杂纹理和右下操作区，适配深浅背景，不漏字',t=>{
  let tone=230
  const canvas={getContext:()=>({
    measureText:s=>({width:Array.from(s).length*56}),drawImage(){},
    getImageData(x,y,w,h){
      const data=new Uint8ClampedArray(w*h*4)
      for(let i=0;i<w*h;i++){
        const value=i/w<h*.41&&tone!==null?tone:i%2*255
        data.set([value,value,value,255],4*i)
      }
      return {data}
    }
  })}
  globalThis.document={createElement:()=>canvas}
  t.after(()=>{delete globalThis.document})
  const text='“咦，谁在那儿？”小牛把鼻子凑了过来。'
  const place=()=>textSpots({},1080,1920,text,56,314)
  const spots=place()
  assert(spots.length>0)
  for(const spot of spots){
    assert.equal(spot.ink,'#122d28')
    assert(spot.y+spot.leading*spot.lines.length<1920*.42)
    assert(spot.x+spot.width<=1080*.831)
    assert.equal(spot.lines.join(''),text)
  }
  tone=40
  assert.equal(place()[0].ink,'#fffaf0')
  tone=null
  assert.deepEqual(place(),[])
  assert.deepEqual(textSpots({},300,200,text.repeat(10),20),[])
})

test('交付包只接收约定格式的相对文件名，目录和条目数可核对',async()=>{
  const zip=new StoryZip()
  await assert.rejects(zip.add('../reference.png',new Blob(['0'])),/文件名/)
  await zip.add('images/000-cover.jpg',new Blob(['cover']))
  await zip.add('post.txt',new Blob(['故事']))
  const data=new DataView(await zip.finish().arrayBuffer())
  const end=data.byteLength-22
  assert.equal(data.getUint32(0,true),0x04034b50)
  assert.equal(data.getUint32(end,true),0x06054b50)
  assert.equal(data.getUint16(end+10,true),2)
  assert.equal(data.getUint32(data.getUint32(end+16,true),true),0x02014b50)
})

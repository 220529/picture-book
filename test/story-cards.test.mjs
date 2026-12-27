import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderSheet,splitSpread} from '../frontend/src/features/sheetRenderer.ts'
import {wrapText,splitLines,sheets,pageTotal} from '../frontend/src/features/storyCards.ts'
import {textSpots} from '../shared/floatText.ts'
import {formats,outputPixels,frameFor,validFormat,printEstimate} from '../shared/bookFormat.ts'
import {pagePdf} from '../frontend/src/shared/pagePdf.ts'
import {validPositions} from '../shared/placement.ts'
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

test('手机图文封面只写书名，内页只写正文，浮字、图下和留白不足时都不加页脚',async t=>{
  let readable=true
  globalThis.Image=class {naturalWidth=1080;naturalHeight=1920;async decode(){}}
  globalThis.document={createElement(){
    const text=[]
    const context={
      save(){},restore(){},beginPath(){},rect(){},clip(){},fillRect(){},drawImage(){},
      strokeText(){},roundRect(){},fill(){},fillText(value){text.push(value)},
      measureText:s=>({width:Array.from(s).length*56}),
      getImageData(x,y,w,h){
        if(!readable)throw Error('无法读取像素')
        return {data:new Uint8ClampedArray(w*h*4).fill(255)}
      }
    }
    return {dataset:{},text,getContext:()=>context}
  }}
  t.after(()=>{delete globalThis.Image;delete globalThis.document})
  const book={id:'pond',title:'小蝌蚪找妈妈',pages:[{num:1,image:'pond.png',text:'小蝌蚪游过了荷叶。'}]}
  for(const format of Object.values(formats)){
    for(const mode of ['float','below','book','only']){
      for(const position of ['top','bottom','auto']){
        readable=position!=='auto'
        const layout={format,title:book.title,cover:0,mode,scale:1,fill:true,positions:{base:position,pages:{}}}
        const cards=sheets(book,layout)
        assert.equal(cards.length,mode==='only'?1:2)
        for(const sheet of cards){
          const canvas=await renderSheet(book,sheet,layout)
          assert.equal(canvas.text.join(''),mode==='only'?'':sheet.cover?book.title:book.pages[0].text)
          assert.deepEqual({width:canvas.width,height:canvas.height},outputPixels(format))
        }
      }
    }
  }
  const layout={format:formats.video,title:book.title,cover:0,mode:'float',scale:1,fill:true,positions:{base:'top',pages:{}}}
  const paper={...layout,format:formats.print,fill:false}
  const proof=await renderSheet(book,sheets(book,paper)[1],paper)
  assert.equal(proof.dataset.ppi,String(Math.round(1920*300/(2551-2*36))))
  const text=book.pages[0].text.repeat(19)
  const long={...book,pages:[{...book.pages[0],text}]}
  const cards=sheets(long,layout)
  assert(cards.length>2)
  assert.equal(cards.slice(1).flatMap(s=>s.lines).join(''),text)
  assert.throws(()=>sheets({...book,pages:[{...book.pages[0],text:text.repeat(4)}]},{...layout,format:formats.print}),/放不下/)
})

test('印刷尺寸、每边出血和成品像素分别计算，请求画幅始终来自支持列表',()=>{
  assert.equal(frameFor(formats.print),'1024x1024')
  assert.deepEqual(outputPixels(formats.print),{width:2551,height:2551})
  assert.equal(printEstimate(formats.print,'1024x1024'),120)
  assert.equal(printEstimate({...formats.print,bleed:0},'1536x1024'),124)
  assert.equal(printEstimate(formats.print,'auto'),undefined)
  assert.equal(printEstimate(formats.screen,'1536x1024'),undefined)
  assert.equal(frameFor(formats.video),'1152x2048')
  assert.equal(frameFor({width:297,height:210}),'1536x1024')
  assert.equal(frameFor({width:210,height:297}),'1024x1536')
  for(const invalid of [null,{},1,{kind:'other'},{...formats.print,bleed:-3},{...formats.print,width:'100'},
    {...formats.print,bleed:null},{...formats.custom,height:4097},{...formats.custom,width:320,height:1800},
    {...formats.video,width:640},{...formats.print,width:NaN}])assert.equal(validFormat(invalid),undefined)
  assert.deepEqual(validFormat({...formats.print,key:'never-saved'}),formats.print)
})

test('印刷 PDF 的每页均含正确的裁切线、出血线和图像索引',async()=>{
  const sample=new Blob(['image-bytes'])
  const pdf=pagePdf(formats.print,[sample,sample])
  assert.equal(pdf.type,'application/pdf')
  const data=Buffer.from(await pdf.arrayBuffer()).toString('latin1')
  const start=Number(data.match(/startxref\n(\d+)/)[1])
  const lines=data.slice(start).split('\n')
  assert.deepEqual(lines.slice(0,2),['xref','0 9'])
  for(let i=1;i<=8;i++)assert(data.slice(Number(lines[i+2].slice(0,10))).startsWith(i+' 0 obj'))
  assert.equal(data.match(/\/TrimBox/g).length,2)
  assert.equal(data.match(/\/BleedBox/g).length,2)
  const trim=data.match(/\/TrimBox \[([^\]]+)/)[1].split(' ').map(Number)
  assert(Math.abs(trim[0]*25.4/72-3)<1e-5)
  assert(Math.abs((trim[2]-trim[0])*25.4/72-210)<1e-5)
  assert.equal(data.match(/\/Width 2551 \/Height 2551/g).length,2)
})

test('浮字位置按正文页码保存，封面、无效条目不会覆盖全书设置',()=>{
  assert.deepEqual(validPositions({base:'invalid',pages:{1:'bottom',2:'bad',3:'auto',0:'bottom'}}),
    {base:'top',pages:{1:'bottom',3:'auto'}})
})

test('交付包只接收约定格式的相对文件名，目录和条目数可核对',async()=>{
  const zip=new StoryZip()
  await assert.rejects(zip.add('../reference.png',new Blob(['0'])),/文件名/)
  await zip.add('images/000-cover.jpg',new Blob(['cover']))
  await zip.add('story.mp4',new Blob(['video']))
  await zip.add('post.txt',new Blob(['故事']))
  const data=new DataView(await zip.finish().arrayBuffer())
  const end=data.byteLength-22
  assert.equal(data.getUint32(0,true),0x04034b50)
  assert.equal(data.getUint32(end,true),0x06054b50)
  assert.equal(data.getUint16(end+10,true),3)
  assert.equal(data.getUint32(data.getUint32(end+16,true),true),0x02014b50)
})

test('印刷对开保留内侧出血、扉页、页序和附加页，纯插画留空首页',async t=>{
  const offsets=[]
  const ctx={measureText:s=>({width:Array.from(s).length*70}),drawImage:(_image,x)=>offsets.push(x)}
  globalThis.document={createElement:()=>({getContext:()=>ctx})}
  t.after(()=>{delete globalThis.document})
  const format={...formats.print,spread:true}
  const layout={format,title:'荷叶',cover:0,mode:'float',scale:1,extras:[{text:'你看到了谁？',index:1},{text:'',index:0}]}
  const book={pages:[{num:1,text:'小青蛙跳上荷叶。'},{num:2,text:'它找到妈妈啦！'}]}
  const cards=sheets(book,layout)
  assert.deepEqual(cards.map(s=>s.number),[0,1,2,4,6])
  assert.equal(cards[0].cover,true)
  assert.equal(cards[1].front,true)
  assert.equal(pageTotal(cards),6)
  const art=sheets(book,{...layout,mode:'only'})
  assert.equal(art[0].front,true)
  assert.equal(art[0].lines.length,0)
  assert.equal(pageTotal(art),5)
  assert.deepEqual(splitSpread({width:5030},format).map(a=>a.width),[2551,2551])
  assert.deepEqual(offsets,[0,2479])
  assert.equal(pageTotal(sheets(book,{...layout,format:{...formats.custom,spread:true},extras:[]})),4)
})

test('导出器按需挂载和释放，替换 PDF 模块不改动逐页 JPEG 或绘本内容',async t=>{
  const {exportStory}=await import('../frontend/src/features/storyArchive.ts')
  const ctx={fillRect(){},save(){},beginPath(){},rect(){},clip(){},drawImage(){},restore(){}}
  globalThis.Image=class {naturalWidth=1080;naturalHeight=1440;async decode(){}}
  globalThis.document={createElement:()=>({dataset:{},getContext:()=>ctx,toBlob:cb=>cb(new Blob(['test']))})}
  t.after(()=>{delete globalThis.document;delete globalThis.Image})
  const book={id:'test',title:'山丘',style:'蜡笔画',pages:[{text:'第一座小山。',image:'one.png',num:1}]}
  const layout={format:formats.custom,mode:'only',title:book.title,cover:0,scale:1,fill:true}
  const order=[]
  const options={post:'',seconds:0,originals:false,onStep(){},signal:new AbortController().signal}
  const writers=[()=>undefined,({add})=>({
    page:async(_sheet,jpg)=>order.push(await jpg.text()),
    frame:async(_sheet,canvas)=>order.push(canvas.width),
    finish:async()=>add('other.txt',new Blob(['plugin'])),
    dispose:async()=>order.push('done')
  })]
  const {file}=await exportStory(book,sheets(book,layout),layout,{...options,writers})
  const data=await file.text()
  assert(data.includes('other.txt')&&data.includes('images/001.jpg'))
  assert(!data.includes('.pdf'))
  assert.deepEqual(order,['test',1080,'done'])
  await assert.rejects(exportStory(book,sheets(book,layout),layout,{...options,writers:[...writers,()=>({
    async page(){throw Error('stop')}
  })]}),/stop/)
  assert.equal(order.at(-1),'done')
})

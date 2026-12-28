import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {config,fixture,reply} from './fixture.mjs'
import {formats} from '../shared/bookFormat.ts'
import {pageDensity} from '../shared/readingDensity.ts'
import {suggestEnds,storyUnits} from '../shared/pagination.ts'
import {testPrompt} from '../backend/story.mjs'
import {currentPreview} from '../frontend/src/features/draft.ts'
import {readings} from '../frontend/src/features/storyRuby.ts'

test('本机 JSON 分组保存阅读和导出样式，重启能读回，非法值和损坏文件不覆盖',async t=>{
  const f=await fixture(t,()=>assert.fail())
  const prefs=(scope,value)=>f.api('preferences',{scope,value})
  assert.deepEqual(await prefs('phone'),{})
  const settings={phone:{face:'kai',scale:1.2},screen:{face:'sans',scale:1},output:{face:'song',scale:.84}}
  for(const [scope,value] of Object.entries(settings))await prefs(scope,{...value,key:'omit',story:'omit'})
  await f.restart()
  for(const [scope,value] of Object.entries(settings))assert.deepEqual((await prefs(scope)).value,value)
  await assert.rejects(prefs('output',{face:'kai',scale:1.4}),/字号/)
  await assert.rejects(prefs('phone',{face:'unknown',scale:1}),/字体/)
  await assert.rejects(prefs('__proto__',settings.phone),/分组/)
  const path=join(f.root,'preferences.json')
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')),settings)
  await writeFile(path,'{')
  await assert.rejects(prefs('phone',settings.phone),/原设置已保留/)
  assert.equal(await readFile(path,'utf8'),'{')
  assert.deepEqual((await f.api('home')).shelf,[])
})

test('文本精简仅返回候选稿，沿用年龄和实际画面数，不联网搜索和保存书稿',async t=>{
  let calls=0
  const story='小兔突发奇想，想送给妈妈一束花。它沿着长长的小路漫步，采了一朵小花，开心地蹦回家，把花送给了妈妈。'
  const shorter='小兔沿着小路采了一朵花。它蹦回家，把花送给妈妈。'
  const f=await fixture(t,async(_url,_key,raw)=>{
    const request=JSON.parse(raw)
    assert.match(request.input,/4–5 岁.*2 幅插画/)
    assert.equal(request.tools,undefined)
    assert.equal(JSON.parse(request.input.split('\n').at(-1)).story,story)
    calls++
    return reply({output_text:JSON.stringify({kind:'story',title:'小兔的花',text:calls===1?shorter:story})})
  })
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const input={textProvider,title:'小兔的花',audience:2,images:2,story}
  await assert.rejects(f.api('condense',{...input,images:0}),/插画数量/)
  assert.equal(calls,0)
  assert.deepEqual(await f.api('condense',input),{story:shorter})
  await assert.rejects(f.api('condense',input),/原稿已保留/)
  assert.deepEqual((await f.api('home')).manuscripts,[])
  assert.equal(calls,2)
})

test('分句评分可替换，断点顺序和全文不变，按实际文字量检查过密页',()=>{
  const units=storyUnits('小花开了。太阳升起来了。小兔看见了花。它蹲下来闻花。')
  const ends=suggestEnds(units,2,2,(unit)=>unit.startsWith('小兔')?-100:0)
  assert.deepEqual(ends,[3,4])
  const result=ends.map((n,i)=>units.slice(ends[i-1]??0,n).join(''))
  assert.equal(result.join(''),units.join(''))
  const dense=pageDensity(['我说：“你好！”','蝌蚪找妈妈。'.repeat(10)],2)
  assert.equal(dense.max,50)
  assert.equal(dense.over,1)
  assert.equal(dense.words,54)
  assert.equal(pageDensity(['蝌蚪找妈妈。'.repeat(10)],3).over,0)
})

test('同样的画幅按用途区分构图，印刷跨页不含短视频操作区，拼音保留多音字上下文',()=>{
  const base={layout:'float',size:'1152x2048'}
  const print={...formats.print,spread:true}
  assert.match(testPrompt({...base,format:formats.video}),/平台操作区/)
  const prompt=testPrompt({...base,format:print})
  assert.match(prompt,/书脊/)
  assert.doesNotMatch(prompt,/平台操作区/)
  assert.deepEqual(readings('重庆 ABC！\n音乐，长大了。'),['chóng','qìng','yīn','yuè','zhǎng','dà','le'])
  const plan={input:{title:'例子',story:'故事'},size:base.size,format:formats.video,book:{pages:[]}}
  assert.equal(currentPreview(plan,plan.input,base.size,print),undefined)
  assert.equal(currentPreview(plan,plan.input,base.size,{...formats.video,kind:'custom'}),undefined)
  const custom={...plan,format:formats.custom}
  assert.equal(currentPreview(custom,plan.input,base.size,{...formats.custom,width:1120}),undefined)
  assert.ok(currentPreview(custom,plan.input,base.size,{...formats.custom,width:810,height:1080}))
  assert.match(testPrompt({...base,format:formats.screen}),/居中裁切/)
})

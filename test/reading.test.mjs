import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFile} from 'node:fs/promises'
import {plan,renderBook} from '../backend/story.mjs'

test('导出的网页脚本可离线翻页，最后一页能从头读',()=>{
  const book=plan({story:'第一朵花开了。\n\n小兔说：“你好！”'})
  const html=renderBook(book)
  assert.equal(book.pages.length,2)
  assert.match(html,/<b>“你好！”<\/b>/)
  const stages=[0,1].map(()=>({classList:{toggle(key,on){this[key]=on}}}))
  const buttons=Object.fromEntries(['#shelf','#prev','#next','#full','small'].map(key=>[key,{click(){if(!this.disabled)this.onclick()}}]))
  const document={images:[{}],querySelectorAll:()=>stages,querySelector:key=>buttons[key],fullscreenEnabled:false}
  const script=html.split('<script>')[1].split('</script>')[0]
  runInNewContext(script,{document,location:{protocol:'file:',hash:''},scrollTo(){}})
  assert.equal(buttons['#shelf'].hidden,true)
  assert.equal(buttons['#prev'].disabled,true)
  assert.equal(buttons.small.textContent,'1 / 2')
  document.onkeydown({key:'ArrowRight'})
  assert.equal(buttons.small.textContent,'2 / 2')
  assert.equal(stages[0].classList.open,false)
  assert.equal(stages[1].classList.open,true)
  assert.equal(buttons['#next'].textContent,'从头读')
  document.onkeydown({key:'ArrowLeft'})
  assert.equal(buttons.small.textContent,'1 / 2')
  document.images[0].onclick()
  buttons['#next'].click()
  assert.equal(buttons.small.textContent,'1 / 2')
})
test('侧栏状态仅保存折叠选项，重载后可以展开',async()=>{
  const store=new Map()
  const app=await readFile(new URL('../frontend/app.mjs',import.meta.url),'utf8')
  const bootstrap=app.slice(app.indexOf('const $='),app.indexOf('let shown'))
  function reload(){
    const nodes={view:{},nav:{},fold:{setAttribute(k,v){this[k]=v}}}
    const classes={toggle(k,v){this[k]=v},contains(k){return !!this[k]}}
    runInNewContext(bootstrap,{document:{getElementById:id=>nodes[id],body:{classList:classes}},
      localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}})
    return {nodes,classes}
  }
  const {nodes,classes}=reload()
  assert.equal(classes.compact,false)
  nodes.fold.onclick()
  assert.equal(classes.compact,true)
  assert.equal(store.size,1)
  const next=reload()
  assert.equal(next.classes.compact,true)
  assert.equal(next.nodes.fold.title,'展开侧栏')
  next.nodes.fold.onclick()
  assert.equal(next.classes.compact,false)
})

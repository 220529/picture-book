// 关系图只嵌入数据库结构。使用已迁移的空测试库生成，避免导出任何业务记录。
import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

const diagram=new URL('../../design/online/数据库关系图.html',import.meta.url)
const marker=/<script id="schema" type="application\/json">([\s\S]*?)<\/script>/
export async function checkDiagram(q){
  assert.equal((await q.one('SELECT current_database() AS db')).db,'pb_test')
  const objects=await q.rows(`SELECT "表名" AS name,"表说明" AS note,"对象类型" AS kind,
    json_agg(json_build_array("字段名","字段说明","类型","主键","允许为空","默认值或生成规则") ORDER BY "序号") AS cols
    FROM data_dictionary GROUP BY 1,2,3 ORDER BY "表名"::text COLLATE "C"`)
  const links=await q.rows(`SELECT child.relname AS src,parent.relname AS dst,
      pg_get_constraintdef(k.oid) AS rule
    FROM pg_constraint k JOIN pg_class child ON child.oid=k.conrelid
    JOIN pg_class parent ON parent.oid=k.confrelid
    WHERE k.connamespace='public'::regnamespace AND k.contype='f'
    ORDER BY child.relname::text COLLATE "C",parent.relname::text COLLATE "C",k.conname::text COLLATE "C"`)
  const version=(await q.one('SELECT max(name) AS name FROM migrations')).name
  const schema={version,objects,links}
  const html=await readFile(diagram,'utf8')
  const match=html.match(marker)
  assert.ok(match,'关系图缺少结构数据')
  if(process.env.PB_UPDATE_SCHEMA==='1'){
    const content=JSON.stringify(schema,null,0).replaceAll('<','\\u003c').replaceAll('},{','},\n{')
    await writeFile(diagram,html.replace(marker,()=>'<script id="schema" type="application/json">'+content+'</script>'))
  }else assert.deepEqual(JSON.parse(match[1]),schema,'数据库结构有变化，检查迁移后使用 PB_UPDATE_SCHEMA=1 pnpm test 更新关系图')
}

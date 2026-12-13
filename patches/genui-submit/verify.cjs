const assert = require('node:assert/strict')
const React = require('react')
const {create} = require('react-test-renderer')
const {act} = React
const {renderToStaticMarkup} = require('react-dom/server')
globalThis.IS_REACT_ACT_ENVIRONMENT = true
assert.match(React.version, /^19\.3\./, 'Exercise the Desktop React 19.3 runtime')
assert.equal(require('react-dom').version, React.version)
const { execFileSync } = require('node:child_process')
const { resolve } = require('node:path')
const api = require(process.argv[2])
api.setLocale('zh')
const groups = ['layout', 'navigation']
const items = groups.map(group => ({ type:'choices', group, items:[{label:'A'}, {label:'B'}] }))
const node = {type:'submit',groups,action:'confirm-layout',label:'确认布局'}
const answers = {answers:{layout:'A',navigation:'B'},multiAnswers:{},fields:{},secretFields:new Set(),invalidNumericFields:new Set(),registry:api.compileSubmissionRegistry({items:[...items,node]})}
const calls=[]
let result
const owner = 'demo'
const ctx={sessions:{scope:()=>undefined,retainInfo:()=>({ getSnapshot:()=>({retainedBy:{mainView:1}}) }),binding:id=>({sessionId:id,session:{prompt(...args){calls.push([id,...args]);return result}}})}}
const missingChannel=()=>ctx.sessions.scope(owner)?.get('conversation')?.send('not used')
function component(){
  const element=React.createElement(api.SubmitNode,{node,answers,onAction:missingChannel})
  return api.InlineSubmit ? React.createElement(api.InlineSubmit.Provider,{value:api.createInlineSubmit(ctx,owner,()=>true)},element):element
}
async function run(){
  const renderGate = value => renderToStaticMarkup(api.renderNode({
    type:'text', content:'Continue', enableWhen:{field:'layout',op:'eq',value},
  }, 0, undefined, 0, answers))
  assert.match(renderGate('B'), / inert=""/)
  assert.doesNotMatch(renderGate('A'), / inert=""/)
  let view, accept
  const button=()=>view.root.findByType('button').props
  const text=()=>JSON.stringify(view.toJSON())
  result = new Promise(done => { accept = done })
  await act(async()=>{view=create(component())})
  assert.equal(button().disabled,false)
  const click=button().onClick
  await act(async()=>{click();click()})
  assert.equal(calls.length,1,'2/2 must send once even without a scoped conversation')
  assert.equal(calls[0][0],owner)
  assert.equal(calls[0][2],'queue')
  const submission = calls[0][1][0].text
  assert.match(submission, /confirm-layout/)
  assert.deepEqual(JSON.parse(submission.split('组件数据: ')[1]), {type:'submit',answers:{layout:'A',navigation:'B'},total:2,answered:2})
  const renderer = resolve(__dirname, '../../dsh-genui-choices/tests/choices.mjs')
  const packets = []
  for (const lang of ['en', 'zh']) {
    await act(async () => { api.setLocale(lang) })
    for (const channel of ['inline', 'panel']) {
      const packet = data => api.t('action.' + channel, {action:'select',payload:api.t('action.payload',{json:JSON.stringify(data)})})
      packets.push({lang, single:packet({question:'Style?',selected:['A'],mode:'single'}),
        grouped:packet({type:'submit',answers:{layout:'A',navigation:'B'},total:2,answered:2})})
    }
  }
  const args = [renderer, '--submission', submission, '--templates', JSON.stringify(packets)]
  execFileSync(process.execPath, [...args, '--portable'], {stdio: 'inherit'})
  if (process.argv.includes('--desktop')) {
    execFileSync(process.execPath, [...args, '--desktop'], {stdio: 'inherit'})
  }
  assert.equal(button().disabled,true)
  assert.match(text(),/正在发送/)
  await act(async () => { accept({ok:true,value:{accepted:true}}) })
  assert.match(text(),/已发送/)
  assert.equal(button().disabled,true)
  console.log('PASS: two grouped choices, no conversation channel, one acknowledged prompt')
  const original=ctx.sessions.binding
  answers.answers.navigation='A'
  await act(async()=>{view.update(component())})
  assert.equal(button().disabled,false)
  ctx.sessions.binding=()=>undefined
  await act(async()=>{button().onClick()})
  assert.match(text(),/会话还没连接/)
  assert.equal(calls.length,1)
  ctx.sessions.binding=original
  ctx.sessions.retainInfo=()=>({getSnapshot:()=>({retainedBy:{}})})
  await act(async()=>{button().onClick()})
  assert.equal(calls.length,1)
  ctx.sessions.retainInfo=()=>({getSnapshot:()=>({retainedBy:{mainView:1}})})
  result=Promise.resolve({ok:false,error:{code:'refused'}})
  await act(async()=>{button().onClick()})
  assert.equal(calls.length,2)
  assert.match(text(),/未能发送/)
  assert.match(text(),/重新发送/)
  assert.equal(button().disabled,false)
  result=Promise.resolve({ok:true,value:{accepted:true}})
  await act(async()=>{button().onClick()})
  assert.equal(calls.length,3)
  assert.deepEqual(calls[2],calls[1])
  assert.match(text(),/已发送/)
  assert.equal(await api.createInlineSubmit(ctx,owner,()=>false)('test',{}),'unavailable')
  assert.equal(calls.length,3)
  answers.answers.layout='B'
  await act(async()=>{view.update(component())})
  result=Promise.reject(new Error('lost reply'))
  await act(async()=>{button().onClick()})
  assert.match(text(),/未收到回执/)
  assert.equal(calls.length,4)
  delete answers.answers.navigation
  await act(async()=>{view.update(component())})
  assert.equal(button().disabled,true)
  assert.ok(text().includes('1/2'))
  answers.answers.navigation='B'
  result = new Promise(done => { accept = done })
  await act(async()=>{view.update(component())})
  await act(async()=>{button().onClick()})
  answers.answers.layout='A'
  await act(async()=>{view.update(component())})
  await act(async () => { accept({ok:true,value:{accepted:true}}) })
  assert.match(text(),/上次选择已发送/)
  assert.equal(button().disabled,false)
  await act(async()=>{view.unmount()})
  console.log('PASS: edit, unavailable, inactive, rejected, manual retry, wrong owner, transport failure, incomplete')
}
run().catch(e=>{console.error(e);process.exitCode=1})

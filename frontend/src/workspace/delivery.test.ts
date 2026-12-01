// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { deliverToPanel } from './delivery'
it('delivers to a compatible file picker that mounts after navigation',async()=>{
  const panel=document.createElement('div'), controller=new AbortController()
  const file=new File(['%PDF'],'sample.pdf',{type:'application/pdf'})
  const delivery=deliverToPanel(panel,file,controller.signal)
  const input=document.createElement('input')
  input.type='file';input.accept='.pdf'
  let received=''
  input.onchange=()=>{received=input.files?.[0].name??''}
  panel.append(input)
  await delivery; expect(received).toBe('sample.pdf')
})
it('cancels a pending handoff when the user changes tools',async()=>{
  const panel=document.createElement('div'), controller=new AbortController()
  const delivery=deliverToPanel(panel,new File([],'notes.txt'),controller.signal)
  controller.abort()
  await expect(delivery).rejects.toThrow()
})

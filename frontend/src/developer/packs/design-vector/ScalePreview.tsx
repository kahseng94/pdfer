import { useState } from 'react'
import { FIELD } from '../../../components/ui'
import { type DevOutput } from '../../types'
export function TypePreview({ output }: { output: DevOutput }) {
  const [text, setText] = useState('The quick brown fox')
  return (
    <div className="space-y-2">
      <label>
        Preview text
        <input className={FIELD + ' block w-full'} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {output.rows?.map(([name, px]) => (
        <div key={String(name)} className="overflow-auto rounded border px-3 py-2">
          <small>
            {name} · {px} px
          </small>
          <p style={{ fontSize: Number(px), lineHeight: 1.15 }}>{text}</p>
        </div>
      ))}
    </div>
  )
}
export function SpacePreview({ output }: { output: DevOutput }) {
  return (
    <div className="space-y-1" aria-label="Spacing scale preview">
      {output.rows?.map(([name, px]) => (
        <div key={String(name)} className="flex items-center gap-3">
          <code className="w-28 shrink-0">{name}</code>
          <div className="h-3 max-w-full bg-teal-600" style={{ width: Number(px) }} />
        </div>
      ))}
    </div>
  )
}

import { useState } from 'react'

export function Keyboard() {
  const [key, setKey] = useState<Record<string, string> | null>(null)
  return (
    <div className="space-y-4">
      <button
        type="button"
        className="ui-button"
        onKeyDown={(e) => {
          if (e.key !== 'Tab') e.preventDefault()
          setKey({
            Key: e.key,
            Code: e.code,
            Location: String(e.location),
            Modifiers:
              [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta']
                .filter(Boolean)
                .join(' + ') || 'None',
            Repeating: String(e.repeat),
          })
        }}
      >
        Focus here and press a key
      </button>
      {key && (
        <dl aria-live="polite">
          {Object.entries(key).map(([k, v]) => (
            <div className="flex gap-3" key={k}>
              <dt>{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="text-sm">
        In pdfer’s tool sidebar, use ↑ or ↓ to switch tools, Home for the first tool and End for the last.
      </p>
    </div>
  )
}

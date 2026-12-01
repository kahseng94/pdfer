import type { NumberSettings } from '../lib/stamps'
import { FIELD } from './ui'

export function BatesFields({ settings, onChange }: { settings: NumberSettings; onChange: (value: NumberSettings) => void }) {
  if (settings.format !== 'bates') return null
  return <div className="grid gap-3 sm:grid-cols-2">
    <label className="text-sm">Bates prefix<input className={`${FIELD} block w-full`} value={settings.prefix ?? ''} maxLength={64} placeholder="CASE-" onChange={(e) => onChange({ ...settings, prefix: e.target.value })} /></label>
    <label className="text-sm">Minimum digits<input className={`${FIELD} block w-full`} type="number" min={1} max={12} value={Number.isNaN(settings.digits) ? '' : settings.digits ?? 6} onChange={(e) => onChange({ ...settings, digits: e.target.valueAsNumber })} /></label>
  </div>
}

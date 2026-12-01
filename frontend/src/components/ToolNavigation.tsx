import type { KeyboardEvent, ReactNode } from 'react'
import { TOOLS, type ToolId } from '../lib/tools'
import { LogoIcon, SidebarIcon } from './icons'

function group(label: string, ...ids: ToolId[]) {
  return { label, tools: TOOLS.filter((tool) => ids.includes(tool.id)) }
}

const GROUPS = [
  group('Workspace', 'home'),
  group('Pages & document', 'merge', 'split', 'organize', 'impose', 'bookmarks', 'metadata', 'attachments'),
  group('Read & compare', 'text', 'inspect', 'present', 'compare', 'ocr'),
  group('Edit & annotate', 'edit', 'copy-pdf', 'forms', 'form-builder', 'redact', 'signatures', 'digital-sign', 'stamps'),
  group('Convert to PDF', 'word', 'excel', 'powerpoint', 'html-pdf', 'png', 'jpg', 'images'),
  group('Spreadsheets', 'pdf-tables', 'sheet-view', 'excel-csv', 'csv-excel'),
  group('Text', 'markdown'),
  group('Tool library', 'catalog'),
  group('Developer', 'developer'),
  group('Photos', 'photo-resize', 'photo-crop', 'photo-rotate', 'photo-convert', 'photo-adjust', 'photo-info', 'photo'),
  group('Export & finish', 'compress', 'pdf-images', 'embedded-images', 'sanitize', 'passwords', 'workflows'),
]
const navigationTools = GROUPS.flatMap((section) => section.tools)

const TOOL_PATHS: Record<ToolId, string> = {
  home: 'M3 11l9-8 9 8M5 10v11h5v-7h4v7h5V10',
  inspect: 'M5 3h12v7M5 3v18h7M8 7h6m-6 4h3m8 7 3 3m-2-6a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  present: 'M3 4h18v13H3zM12 17v3m-4 2 4-2 4 2M10 8l5 3-5 3z',
  'embedded-images': 'M3 4h15v13H3zM6 14l3-4 4 4 2-2 3 3M8 20h13V8',
  'html-pdf': 'M14 2H5v20h14V7l-5-5Zm0 0v5h5M9 11l-2 2 2 2m5-4 2 2-2 2',
  merge: 'M5 3v5l7 5 7-5V3M12 13v8m-4-4 4 4 4-4',
  split: 'M12 21v-8L5 8V3m0 0L2 6m3-3 3 3m4 7 7-5V3m0 0-3 3m3-3 3 3',
  organize: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  impose: 'M2 5h20v14H2zM5 8h6v8H5zM13 8h6v8h-6z',
  bookmarks: 'M6 3h12v18l-6-4-6 4V3Z',
  metadata: 'M14 2H5v20h14V7l-5-5Zm0 0v5h5M9 12h6m-6 4h6',
  attachments: 'M20.5 11.5 12.4 19.6a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.6 1.6 0 0 1-2.3-2.3l7.8-7.8',
  text: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6M7 8h6m-6 4h4',
  compare: 'M3 4h7v16H3zM14 4h7v16h-7zM6 8h1m-1 4h1m10-4h1m-1 4h1',
  ocr: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M8 8h8m-4 0v9m-3 0h6',
  edit: 'm16 3 5 5L8 21H3v-5L16 3Zm-3 3 5 5',
  'copy-pdf': 'M2 5h7v14H2zM15 5h7v14h-7zM5 12h13m-3-3 3 3-3 3',
  forms: 'M4 3h16v18H4zM8 7h8m-8 5h2m4 0h2m-8 5h8',
  'form-builder': 'M4 3h16v18H4zM7 7h10v3H7zM7 14h3v3H7zm7 1.5h3M15.5 13v5',
  redact: 'M4 3h16v18H4zM8 7h8M7 11h10v4H7zM8 18h5',
  signatures: 'M3 20h18M5 16 17 4l3 3L8 19H5v-3ZM3 12c3-6 7-5 4-1s2 3 4 1',
  'digital-sign': 'M14 3H5v18h7M14 3v5h5v3M14 3l5 5M17 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm-1.5 5.6L15 22l2-1 2 1-.5-3.4',
  stamps: 'M5 21h14M4 17h16v-4l-5-2V6a3 3 0 0 0-6 0v5l-5 2v4Z',
  compress: 'M8 3v5H3m5 0L2 2m14 19v-5h5m-5 0 6 6M16 3h5v5M3 16v5h5',
  'pdf-images': 'M14 2H4v20h16V8l-6-6Zm0 0v6h6M7 18l3-4 3 3 2-2 2 3M8 10h.01',
  'pdf-tables': 'M3 3h14v11H3zM3 7h14M3 10.5h14M8 3v11M12.5 3v11M13 18.5h8m-3-3 3 3-3 3',
  sanitize: 'M12 3 4 6v6c0 4.8 3.4 8 8 9 4.6-1 8-4.2 8-9V6l-8-3Zm-3 9 2 2 4-4',
  passwords: 'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4m-4 5v2',
  workflows: 'M3 3h6v6H3zM15 15h6v6h-6zM9 6h9v9m-3-3 3 3 3-3',
  word: 'M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8m-8 4h6',
  excel: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  powerpoint: 'M3 4h18v13H3zM12 17v4m-4 0 4-3 4 3M7 13l4-4 3 2 3-4',
  png: 'M4 3h16v18H4zM4 16l5-5 4 4 3-3 4 4M15 7h.01',
  jpg: 'M3 6h4l2-3h6l2 3h4v14H3zM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  images: 'M3 3h18v18H3zM3 16l6-6 5 5 3-3 4 4M16 7h.01',
  'sheet-view': 'M3 4h18v10H3zM3 9h18M9 4v10M12 17a3 3 0 1 0 0 .01M14.2 19.2 17 22',
  'excel-csv': 'M3 4h11v16H3zM3 9h11M3 14h11M8 9v11m9-8h4m-2-2 2 2-2 2',
  'csv-excel': 'M10 4h11v16H10zM10 9h11M10 14h11M15 9v11M3 12h4m-2-2 2 2-2 2',
  markdown: 'M3 6h18v12H3zM6 15V9l2.5 3L11 9v6m6-6v6m-2.5-2.5L17 15l2.5-2.5',
  'photo-resize': 'M3 3h18v18H3zM14 10l5-5m0 0h-4m4 0v4M10 14l-5 5m0 0h4m-4 0v-4',
  'photo-crop': 'M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14',
  'photo-rotate': 'M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8M21 3v5h-5M12 8v8m-3-3 3 3 3-3',
  'photo-convert': 'M3 4h10v10H3zM11 10h10v10H11zM7 20H4v-3M17 4h3v3',
  'photo-adjust': 'M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M10 16v4',
  catalog: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
  developer: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18',
  'photo-info': 'M3 3h18v18H3zM12 11v5M12 8h.01',
  photo: 'M4 4h16v16H4zM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm-5 13v-2a5 5 0 0 1 10 0v2',
}

function ToolIcon({ tool }: { tool: ToolId }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TOOL_PATHS[tool]} /></svg>
}

export function ToolNavigation({ selected, onSelect, footer }: { selected: ToolId; onSelect: (tool: ToolId) => void; footer?: ReactNode }) {
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const count = navigationTools.length
    const index = navigationTools.findIndex((tool) => tool.id === ((event.target as HTMLElement).closest('[role=tab]')?.id.replace('tab-', '') || selected))
    const next = event.key === 'ArrowDown' ? (index + 1) % count
      : event.key === 'ArrowUp' ? (index + count - 1) % count
        : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null
    if (next === null) return
    event.preventDefault()
    const id = navigationTools[next].id
    onSelect(id)
    document.getElementById(`tab-${id}`)?.focus()
  }

  return <>
    <aside id="tool-sidebar" className="tool-sidebar" aria-label="PDF tools">
      <div className="app-brand"><LogoIcon className="brand-mark" /><div><span className="brand-name">pdfer</span><p>Local PDF tools</p></div></div>
      <div className="tool-navigation" role="tablist" aria-label="Tool" aria-orientation="vertical" onKeyDown={navigate}>
        {GROUPS.map((group) => <div className="tool-group" role="presentation" key={group.label}>
          <p className="tool-group-label" aria-hidden="true">{group.label}</p>
          {group.tools.map((tool) => <button
            key={tool.id}
            type="button"
            role="tab"
            id={`tab-${tool.id}`}
            aria-selected={selected === tool.id}
            aria-controls={`panel-${tool.id}`}
            tabIndex={selected === tool.id ? 0 : -1}
            onClick={() => onSelect(tool.id)}
            className="tool-tab"
          ><ToolIcon tool={tool.id} /><span>{tool.label}</span></button>)}
        </div>)}
      </div>
      {footer && <div className="sidebar-footer">{footer}</div>}
    </aside>
    <header className="mobile-navigation">
      <div className="mobile-brand"><LogoIcon className="brand-mark" /><span className="brand-name">pdfer</span><span className="mobile-local">Local PDF tools</span></div>
      <label className="mobile-tool-picker" htmlFor="tool-picker"><span>Tool</span><select id="tool-picker" value={selected} onChange={(event) => onSelect(event.target.value as ToolId)}>
        {GROUPS.map((group) => <optgroup key={group.label} label={group.label}>{group.tools.map((tool) => <option key={tool.id} value={tool.id}>{tool.label}</option>)}</optgroup>)}
      </select></label>
    </header>
  </>
}

/** Shows or hides the sidebar on wide windows. It sits outside the sidebar so it stays reachable while the sidebar is hidden. */
export function SidebarToggle({ hidden, onToggle }: { hidden: boolean; onToggle: () => void }) {
  const label = hidden ? 'Show sidebar' : 'Hide sidebar'
  return <button type="button" className="sidebar-toggle" aria-label={label} title={label} aria-expanded={!hidden} aria-controls="tool-sidebar" onClick={onToggle}>
    <SidebarIcon strokeWidth={1.5} />
  </button>
}

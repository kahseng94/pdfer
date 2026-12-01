import { useEffect, useRef, useState } from 'react'
import { runCatalog } from '../../types'
import { saveFile } from '../../../lib/api'
import { closePdf, loadPdf, type PDFDocumentProxy } from '../../../lib/pdf'
import { PdfPages } from '../../../components/PdfToolPreview'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'

import type { DocumentConfig, Mode } from './documentTypes'

type Item = {
  id: number
  description: string
  quantity: string
  price: string
  amount: string
  category: string
  sku: string
  date: string
}
function firstItem(mode: Mode, id: number): Item {
  const descriptions = {
    sale: 'Consulting services',
    receipt: 'Consulting services',
    credit: 'Returned item',
    packing: 'Sample parcel',
    expense: 'Train fare',
    hours: 'Design consultation',
  }
  return {
    id,
    description: id === 1 ? descriptions[mode] : '',
    quantity: mode === 'hours' ? '3.5' : '1',
    price: id === 1 ? (mode === 'hours' ? '85.00' : '125.00') : '',
    amount: id === 1 ? '32.50' : '',
    category: id === 1 ? 'Travel' : '',
    sku: '',
    date: '',
  }
}
function localDate() {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}

export function BusinessDocument({ config, active }: { config: DocumentConfig; active: boolean }) {
  const mode = config.mode ?? 'sale'
  const [fields, setFields] = useState<Record<string, string>>(() => ({
    number: config.prefix + '-001',
    issued: localDate(),
    sender: 'Northline Studio',
    recipient: 'Example Company',
    second_date: '',
    reference: '',
    notes: '',
    tax: '0',
    discount: '0',
    discount_kind: 'Percent',
    currency: 'USD',
    paper: 'A4',
    payment: 'Bank transfer',
  }))
  const [items, setItems] = useState<Item[]>(() => [firstItem(mode, 1)])
  const nextId = useRef(2)
  const [output, setOutput] = useState<{ file: File; doc: PDFDocumentProxy } | null>(null)
  const result = useRef<PDFDocumentProxy | null>(null)
  const request = useRef<AbortController | null>(null)
  const [page, setPage] = useState(1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(
    () => () => {
      request.current?.abort()
      closePdf(result.current)
    },
    [],
  )
  useEffect(() => {
    if (!active) request.current?.abort()
  }, [active])
  function invalidate() {
    request.current?.abort()
    request.current = null
    closePdf(result.current)
    result.current = null
    setOutput(null)
    setPage(1)
    setBusy(false)
    setError('')
  }
  function field(name: string, value: string) {
    invalidate()
    setFields((old) => ({ ...old, [name]: value }))
  }
  function changeItem(id: number, k: keyof Item, value: string) {
    invalidate()
    setItems((old) => old.map((row) => (row.id === id ? { ...row, [k]: value } : row)))
  }
  async function generate() {
    invalidate()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      const response = await runCatalog(
        config.id,
        { ...fields, items: JSON.stringify(items) },
        [],
        controller.signal,
      )
      if (!response.file) throw new Error('The PDF generator did not return a document.')
      controller.signal.throwIfAborted()
      const doc = await loadPdf(response.file, controller.signal)
      if (controller.signal.aborted) {
        closePdf(doc)
        return
      }
      result.current = doc
      setOutput({ doc, file: response.file })
    } catch (err) {
      if (!controller.signal.aborted) setError((err as Error).message)
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }
  const css = FIELD + ' mt-1 block w-full'
  const input = (name: string, label: string, type = 'text') => (
    <label className="block text-sm" key={name}>
      {label}
      <input
        aria-label={label}
        className={css}
        type={type}
        step={type === 'number' ? 'any' : undefined}
        value={fields[name]}
        onChange={(e) => field(name, e.target.value)}
      />
    </label>
  )
  const area = (name: string, label: string) => (
    <label className="block text-sm">
      {label}
      <textarea
        aria-label={label}
        className={css + ' min-h-20'}
        value={fields[name]}
        onChange={(e) => field(name, e.target.value)}
      />
    </label>
  )
  const columns: [keyof Item, string, string][] = []
  if (mode === 'expense' || mode === 'hours') columns.push(['date', 'Date', 'date'])
  if (mode === 'expense') columns.push(['category', 'Category', 'text'])
  if (mode === 'packing') columns.push(['sku', 'SKU', 'text'])
  columns.push(['description', 'Description', 'text'])
  if (mode === 'expense') columns.push(['amount', 'Amount', 'number'])
  else {
    columns.push(['quantity', mode === 'hours' ? 'Hours' : 'Quantity', 'number'])
    if (mode !== 'packing') columns.push(['price', mode === 'hours' ? 'Hourly rate' : 'Unit price', 'number'])
  }
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        {input('number', 'Document number')}
        {input('issued', 'Issue date', 'date')}
        {area('sender', config.from)}
        {area('recipient', config.to)}
        {config.due && input('second_date', config.due, 'date')}
        {input('reference', mode === 'credit' ? 'Original invoice number' : 'Reference (optional)')}
        {mode === 'receipt' && input('payment', 'Payment method')}
      </div>
      <section aria-label="Line items" className="space-y-3">
        <h2 className="font-medium">Line items</h2>
        {items.map((item, i) => (
          <fieldset
            key={item.id}
            className="grid gap-3 rounded-lg border border-zinc-200 p-3 sm:grid-cols-3 dark:border-zinc-700"
          >
            <legend className="px-1 text-sm">Item {i + 1}</legend>
            {columns.map(([k, label, type]) => (
              <label key={k} className={'text-sm ' + (k === 'description' ? 'sm:col-span-2' : '')}>
                {label}
                <input
                  aria-label={'Item ' + (i + 1) + ' ' + label.toLowerCase()}
                  className={css}
                  type={type}
                  step={type === 'number' ? 'any' : undefined}
                  value={item[k]}
                  onChange={(e) => changeItem(item.id, k, e.target.value)}
                />
              </label>
            ))}
            <button
              type="button"
              disabled={items.length === 1}
              aria-label={'Remove item ' + (i + 1)}
              className="self-end justify-self-start text-sm text-rose-600 disabled:opacity-40"
              onClick={() => {
                invalidate()
                setItems((old) => old.filter((r) => r.id !== item.id))
              }}
            >
              Remove item
            </button>
          </fieldset>
        ))}
        <button
          className="text-sm font-medium text-rose-600"
          type="button"
          disabled={items.length >= 500}
          onClick={() => {
            const id = nextId.current++
            invalidate()
            setItems((old) => [...old, firstItem(mode, id)])
          }}
        >
          Add item
        </button>
      </section>
      <div className="grid gap-3 sm:grid-cols-2">
        {mode !== 'packing' && input('currency', 'Currency code')}
        {mode !== 'packing' && mode !== 'expense' && (
          <>
            {input('tax', 'Tax (%)', 'number')}
            <label className="text-sm">
              Discount type
              <select
                aria-label="Discount type"
                className={css}
                value={fields.discount_kind}
                onChange={(e) => field('discount_kind', e.target.value)}
              >
                <option>Percent</option>
                <option>Fixed amount</option>
              </select>
            </label>
            {input('discount', 'Discount', 'number')}
          </>
        )}
        <label className="text-sm">
          Paper
          <select
            aria-label="Paper"
            className={css}
            value={fields.paper}
            onChange={(e) => field('paper', e.target.value)}
          >
            <option>A4</option>
            <option>Letter</option>
          </select>
        </label>
      </div>
      {area('notes', 'Notes')}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <Button disabled={busy} onClick={() => void generate()}>
        {busy ? 'Creating PDF…' : 'Generate PDF'}
      </Button>
      {output && (
        <section aria-label="Document preview" className="space-y-3">
          <PdfPages doc={output.doc} page={page} onPage={setPage} />
          <Button onClick={() => saveFile(output.file)}>Download PDF</Button>
        </section>
      )}
    </div>
  )
}

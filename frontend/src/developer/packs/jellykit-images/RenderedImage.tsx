import { useEffect, useRef } from 'react'
import { saveFile } from '../../../lib/api'
import { Button } from '../../../components/ui'

export function RenderedImage({ file }: { file: File }) {
  const preview = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!preview.current) return
    const url = URL.createObjectURL(file)
    preview.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return (
    <section className="space-y-2" aria-label="Export preview">
      <img ref={preview} alt="Export preview" className="max-h-96 max-w-full object-contain" />
      <Button onClick={() => saveFile(file)}>Download {file.name}</Button>
    </section>
  )
}

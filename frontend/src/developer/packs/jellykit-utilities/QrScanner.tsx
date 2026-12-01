import { useEffect, useRef, useState } from 'react'
import { runCatalog } from '../../types'
import { withCaptureAccess } from '../../../lib/capture'
import { Button, FIELD } from '../../../components/ui'

export function QrScanner({ active }: { active: boolean }) {
  const [result, setResult] = useState(''),
    [error, setError] = useState(''),
    [scanning, setScanning] = useState(false)
  const [camera, setCamera] = useState(false),
    [opening, setOpening] = useState(false)
  const player = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null)
  const request = useRef<AbortController | null>(null),
    generation = useRef(0)
  function stopCamera() {
    generation.current++
    for (const track of stream.current?.getTracks() ?? []) track.stop()
    stream.current = null
    if (player.current) player.current.srcObject = null
    setCamera(false)
    setOpening(false)
  }
  useEffect(() => {
    if (active) return
    const id = setTimeout(() => {
      stopCamera()
      request.current?.abort()
      setScanning(false)
    }, 0)
    return () => clearTimeout(id)
  }, [active])
  useEffect(
    () => () => {
      generation.current++
      request.current?.abort()
      stream.current?.getTracks().forEach((t) => t.stop())
    },
    [],
  )
  async function decode(file: File) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setError('')
    setScanning(true)
    setResult('')
    try {
      const output = await runCatalog('qr-scanner', {}, [file], controller.signal)
      if (!controller.signal.aborted) setResult(output.text ?? 'No QR code found.')
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (request.current === controller) setScanning(false)
    }
  }
  useEffect(() => {
    if (!active) return
    function paste(event: ClipboardEvent) {
      const image = Array.from(event.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'))
      if (image) {
        event.preventDefault()
        void decode(image)
      }
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [active])
  async function startCamera() {
    request.current?.abort()
    setScanning(false)
    stopCamera()
    setError('')
    setOpening(true)
    setResult('')
    const version = generation.current
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('Camera capture requires a secure local browser or the desktop app.')
      const media = await withCaptureAccess(['camera'], () =>
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' } },
        }),
      )
      if (version !== generation.current) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      stream.current = media
      const video = player.current
      if (!video) throw new Error('The preview is unavailable.')
      video.srcObject = media
      await video.play()
      if (version === generation.current) setCamera(true)
    } catch (e) {
      if (version === generation.current) {
        stopCamera()
        setError((e as Error).message)
      }
    } finally {
      if (version === generation.current) setOpening(false)
    }
  }
  async function snap() {
    const video = player.current
    if (!video?.videoWidth) {
      setError('Wait for a camera frame.')
      return
    }
    const version = generation.current
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1800 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (blob && version === generation.current)
      await decode(new File([blob], 'camera.png', { type: 'image/png' }))
  }
  return (
    <div
      className="space-y-4"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const image = e.dataTransfer.files[0]
        if (image) void decode(image)
      }}
    >
      <label className="block text-sm">
        QR image
        <input
          className={FIELD + ' mt-1 block w-full'}
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void decode(file)
          }}
        />
      </label>
      <p className="text-sm text-zinc-500">
        Choose an image, drop a screenshot or paste one from the clipboard.
      </p>
      <video
        aria-label="QR camera preview"
        ref={player}
        muted
        playsInline
        className={camera || opening ? 'max-h-72 w-full rounded-lg bg-black object-contain' : 'hidden'}
      />
      <div className="flex gap-4">
        {camera ? (
          <>
            <Button disabled={scanning} onClick={() => void snap()}>
              Read camera frame
            </Button>
            <button onClick={stopCamera}>Stop camera</button>
          </>
        ) : (
          <Button disabled={opening} onClick={() => void startCamera()}>
            Use camera
          </Button>
        )}
      </div>
      {scanning && <p role="status">Reading QR image…</p>}
      {result && (
        <label className="block text-sm">
          Decoded QR content
          <textarea
            aria-label="Decoded QR content"
            readOnly
            value={result}
            className={FIELD + ' block w-full font-mono'}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

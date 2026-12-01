import { useCallback, useEffect, useRef, useState } from 'react'
import { withCaptureAccess } from '../../../lib/capture'
import type { CaptureKind, DisplaySources } from '../../../lib/desktop'
import { saveFile } from '../../../lib/api'
import { Button, ErrorMessage, FIELD } from '../../../components/ui'
import { runCatalog } from '../../types'

type Mode = 'photo' | 'screen' | 'camera' | 'voice'
type Phase = 'idle' | 'opening' | 'preview' | 'countdown' | 'recording' | 'paused' | 'finishing'
type Result = { file: File; url: string }
const clock = (seconds: number) =>
  Math.floor(seconds / 60) + ':' + String(Math.floor(seconds) % 60).padStart(2, '0')

function recordingType(voice: boolean, target: string) {
  const types = voice
    ? ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']
    : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4', 'video/webm']
  const candidates = types.filter(
    (type) =>
      target === 'Automatic' ||
      target === 'WAV' ||
      (target === 'WebM' ? type.includes('webm') : type.includes('mp4')),
  )
  const found = candidates.find((type) => MediaRecorder.isTypeSupported(type))
  if (!found && target !== 'Automatic' && target !== 'WAV')
    throw new Error('This browser cannot record the chosen format. Select Automatic.')
  return found
}

export function CapturePanel({ mode, active }: { mode: Mode; active: boolean }) {
  const photo = mode === 'photo',
    voice = mode === 'voice',
    screen = mode === 'screen'
  const [phase, setPhase] = useState<Phase>('idle')
  const [mic, setMic] = useState(!screen)
  const [system, setSystem] = useState(false)
  const [format, setFormat] = useState('Automatic')
  const [delay, setDelay] = useState(0)
  const [countdown, setCountdown] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [options, setOptions] = useState<DisplaySources | null>(null)
  const sourceOptions = useRef<DisplaySources | null>(null)
  const liveVideo = useRef<HTMLVideoElement>(null)
  const sources = useRef<MediaStream[]>([])
  const recording = useRef<MediaRecorder | null>(null)
  const mixer = useRef<AudioContext | null>(null)
  const outputUrl = useRef('')
  const generation = useRef(0)
  const acquiring = useRef<AbortController | null>(null)
  const encoding = useRef<AbortController | null>(null)
  const ticking = useRef<number | undefined>(undefined)
  const started = useRef(0)
  const accumulated = useRef(0)

  const releaseSources = useCallback(() => {
    for (const source of sources.current) source.getTracks().forEach((track) => track.stop())
    sources.current = []
    if (liveVideo.current) liveVideo.current.srcObject = null
    const context = mixer.current
    mixer.current = null
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }, [])

  const cancel = useCallback(() => {
    generation.current++
    if (acquiring.current && screen) window.pdferDesktop?.cancelDisplaySelection?.()
    acquiring.current?.abort()
    acquiring.current = null
    const chooser = sourceOptions.current
    if (chooser) window.pdferDesktop?.selectDisplaySource?.(chooser.id, null)
    sourceOptions.current = null
    encoding.current?.abort()
    encoding.current = null
    clearInterval(ticking.current)
    const rec = recording.current
    recording.current = null
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null
      rec.ondataavailable = null
      rec.onerror = null
      try {
        rec.stop()
      } catch {
        /* Already ended. */
      }
    }
    releaseSources()
  }, [releaseSources, screen])

  useEffect(() => {
    if (!active) {
      cancel()
      return
    }
    return cancel
  }, [active, cancel])
  useEffect(() => {
    if (!active) {
      const timer = window.setTimeout(() => {
        setPhase('idle')
        setOptions(null)
      }, 0)
      return () => clearTimeout(timer)
    }
  }, [active])
  useEffect(
    () => () => {
      if (outputUrl.current) URL.revokeObjectURL(outputUrl.current)
    },
    [],
  )
  useEffect(() => {
    if (!active || !screen) return
    return window.pdferDesktop?.onDisplaySources?.((request) => {
      if (!acquiring.current || acquiring.current.signal.aborted) {
        window.pdferDesktop?.selectDisplaySource?.(request.id, null)
        return
      }
      sourceOptions.current = request
      setOptions(request)
    })
  }, [active, screen])

  function finishFile(file: File) {
    if (outputUrl.current) URL.revokeObjectURL(outputUrl.current)
    const url = URL.createObjectURL(file)
    outputUrl.current = url
    setResult({ file, url })
  }

  async function open() {
    if (phase !== 'idle') return
    cancel()
    const current = generation.current
    const acquisition = new AbortController()
    acquiring.current = acquisition
    setError('')
    setNotice('')
    setElapsed(0)
    setOptions(null)
    setPhase('opening')
    function retain(stream: MediaStream) {
      if (generation.current !== current) {
        stream.getTracks().forEach((track) => track.stop())
        throw new DOMException('Cancelled', 'AbortError')
      }
      sources.current.push(stream)
      return stream
    }
    try {
      if (!navigator.mediaDevices || (!photo && typeof MediaRecorder === 'undefined'))
        throw new Error('Media capture is unavailable in this browser.')
      const kinds: CaptureKind[] = screen ? ['display'] : voice ? [] : ['camera']
      if (voice || (!photo && mic)) kinds.push('microphone')
      const media = await withCaptureAccess(
        kinds,
        async () => {
          if (!screen) {
            return retain(
              await navigator.mediaDevices.getUserMedia({
                audio: voice || (!photo && mic),
                video: voice ? false : { width: { ideal: 1280 }, height: { ideal: 720 } },
              }),
            )
          }
          if (!navigator.mediaDevices.getDisplayMedia)
            throw new Error('Screen sharing is unavailable in this browser.')
          const display = retain(await navigator.mediaDevices.getDisplayMedia({ video: true, audio: system }))
          if (system && !display.getAudioTracks().length)
            setNotice('The selected source did not supply system audio.')
          const tracks = [...display.getAudioTracks()]
          if (mic) {
            const microphone = retain(
              await navigator.mediaDevices.getUserMedia({ audio: true, video: false }),
            )
            tracks.push(...microphone.getAudioTracks())
          }
          if (tracks.length < 2) return retain(new MediaStream([...display.getVideoTracks(), ...tracks]))
          const context = new AudioContext()
          mixer.current = context
          const mixed = context.createMediaStreamDestination()
          for (const track of tracks) context.createMediaStreamSource(new MediaStream([track])).connect(mixed)
          await context.resume()
          return retain(new MediaStream([...display.getVideoTracks(), ...mixed.stream.getAudioTracks()]))
        },
        acquisition.signal,
      )
      if (acquiring.current === acquisition) acquiring.current = null
      if (generation.current !== current) return
      if (!voice && liveVideo.current) {
        liveVideo.current.srcObject = media
        await liveVideo.current.play()
      }
      if (generation.current !== current) return
      if (photo) {
        media.getVideoTracks()[0]?.addEventListener(
          'ended',
          () => {
            if (generation.current === current) {
              cancel()
              setPhase('idle')
              setNotice('Camera stopped.')
            }
          },
          { once: true },
        )
        setPhase('preview')
        return
      }
      const type = recordingType(voice, format)
      const rec = type ? new MediaRecorder(media, { mimeType: type }) : new MediaRecorder(media)
      const chunks: Blob[] = []
      let bytes = 0
      recording.current = rec
      const stop = () => {
        if (generation.current === current && rec.state !== 'inactive') {
          rec.stop()
          setPhase('finishing')
        }
      }
      const limit = format === 'WAV' ? 60 * 1024 * 1024 : 128 * 1024 * 1024
      rec.ondataavailable = (event) => {
        if (generation.current !== current || !event.data.size) return
        chunks.push(event.data)
        bytes += event.data.size
        if (bytes >= limit && rec.state !== 'inactive') {
          setNotice('The recording reached its file-size limit.')
          stop()
        }
      }
      rec.onerror = () => {
        if (generation.current !== current) return
        cancel()
        setError('The recording device or encoder failed.')
        setPhase('idle')
      }
      rec.onstop = async () => {
        if (generation.current !== current) return
        clearInterval(ticking.current)
        recording.current = null
        releaseSources()
        setPhase('finishing')
        try {
          if (!chunks.length) throw new Error('The device did not produce any recording data.')
          const mime = rec.mimeType || chunks[0].type || (voice ? 'audio/webm' : 'video/webm')
          const ext = mime.includes('mp4') ? (voice ? 'm4a' : 'mp4') : mime.includes('ogg') ? 'ogg' : 'webm'
          let file = new File(chunks, mode + '-recording.' + ext, { type: mime })
          if (format === 'WAV') {
            const controller = new AbortController()
            encoding.current = controller
            const converted = await runCatalog(
              'audio-converter',
              { start: '0', end: '', rate: '', depth: '16-bit PCM' },
              [file],
              controller.signal,
            )
            if (!converted.file) throw new Error('The recording could not be converted to WAV.')
            file = new File([converted.file], 'voice-recording.wav', { type: 'audio/wav' })
          }
          if (generation.current === current) finishFile(file)
        } catch (err) {
          if (generation.current === current) setError((err as Error).message)
        } finally {
          if (generation.current === current) {
            encoding.current = null
            setPhase('idle')
          }
        }
      }
      for (const track of voice ? media.getAudioTracks() : media.getVideoTracks())
        track.addEventListener('ended', stop, { once: true })
      accumulated.current = 0
      started.current = performance.now()
      rec.start(400)
      setPhase('recording')
      ticking.current = window.setInterval(() => {
        const ms = accumulated.current + (rec.state === 'recording' ? performance.now() - started.current : 0)
        setElapsed(ms / 1000)
      }, 250)
    } catch (err) {
      if (generation.current === current) {
        cancel()
        setOptions(null)
        setPhase('idle')
        setError((err as Error).message || 'Capture could not start.')
      }
    }
  }

  function photograph() {
    const video = liveVideo.current,
      current = generation.current
    if (!video?.videoWidth) {
      setError('Wait for the camera preview.')
      return
    }
    function take() {
      if (current !== generation.current || !video) return
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d')
      if (!context) {
        setError('The image canvas is unavailable.')
        setPhase('preview')
        return
      }
      context.drawImage(video, 0, 0)
      canvas.toBlob((blob) => {
        if (generation.current !== current) return
        if (blob) {
          finishFile(new File([blob], 'webcam-photo.png', { type: 'image/png' }))
          setNotice('Photo captured.')
        } else setError('Could not save the captured frame.')
        setPhase('preview')
      }, 'image/png')
    }
    setError('')
    if (!delay) {
      take()
      return
    }
    let left = delay
    setPhase('countdown')
    setCountdown(left)
    ticking.current = window.setInterval(() => {
      if (current !== generation.current) return
      left--
      if (left > 0) setCountdown(left)
      else {
        clearInterval(ticking.current)
        take()
      }
    }, 1000)
  }

  function pause() {
    const rec = recording.current
    if (rec?.state === 'recording') {
      rec.pause()
      accumulated.current += performance.now() - started.current
      setPhase('paused')
    } else if (rec?.state === 'paused') {
      started.current = performance.now()
      rec.resume()
      setPhase('recording')
    }
  }

  function select(id: string | null) {
    if (sourceOptions.current) window.pdferDesktop?.selectDisplaySource?.(sourceOptions.current.id, id)
    sourceOptions.current = null
    setOptions(null)
  }

  return (
    <div className="space-y-4">
      {photo ? (
        <label className="block text-sm">
          Countdown
          <select
            aria-label="Countdown"
            className={FIELD + ' block'}
            disabled={phase === 'countdown'}
            value={delay}
            onChange={(e) => setDelay(Number(e.target.value))}
          >
            {[0, 3, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n ? n + ' seconds' : 'No delay'}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <fieldset disabled={phase !== 'idle'} className="flex flex-wrap items-center gap-4 text-sm">
          {!voice && (
            <label className="flex gap-2">
              <input type="checkbox" checked={mic} onChange={(e) => setMic(e.target.checked)} />
              Include microphone
            </label>
          )}
          {screen && (
            <label className="flex gap-2">
              <input type="checkbox" checked={system} onChange={(e) => setSystem(e.target.checked)} />
              Include available system audio
            </label>
          )}
          <label>
            Output format
            <select
              className={FIELD + ' ml-2'}
              aria-label="Output format"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
            >
              {['Automatic', 'WebM', voice ? 'M4A' : 'MP4', ...(voice ? ['WAV'] : [])].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {phase === 'idle' && (
          <Button onClick={() => void open()}>{photo ? 'Start camera' : 'Start recording'}</Button>
        )}
        {phase === 'opening' && (
          <Button
            onClick={() => {
              cancel()
              setOptions(null)
              setPhase('idle')
            }}
          >
            Cancel capture
          </Button>
        )}
        {phase === 'preview' && <Button onClick={photograph}>Take photo</Button>}
        {photo && ['preview', 'countdown'].includes(phase) && (
          <button
            onClick={() => {
              cancel()
              setPhase('idle')
            }}
          >
            Stop camera
          </button>
        )}
        {['recording', 'paused'].includes(phase) && (
          <>
            <Button
              onClick={() => {
                const rec = recording.current
                if (rec && rec.state !== 'inactive') {
                  rec.stop()
                  setPhase('finishing')
                }
              }}
            >
              Stop recording
            </Button>
            <button onClick={pause}>{phase === 'paused' ? 'Resume' : 'Pause'}</button>
          </>
        )}
        {phase !== 'idle' && (
          <span role="status">
            {phase === 'opening'
              ? 'Waiting for source selection…'
              : phase === 'countdown'
                ? 'Photo in ' + countdown
                : phase === 'finishing'
                  ? 'Preparing recording…'
                  : phase === 'preview'
                    ? 'Camera live'
                    : (phase === 'paused' ? 'Paused · ' : 'Recording · ') + clock(elapsed)}
          </span>
        )}
      </div>
      {options && (
        <section aria-label="Choose screen or window" className="space-y-3 rounded-lg border p-3">
          <h2 className="font-medium">Choose a screen or window</h2>
          <div className="grid max-h-80 grid-cols-2 gap-3 overflow-auto sm:grid-cols-3">
            {options.sources.map((source) => (
              <button
                key={source.id}
                type="button"
                onClick={() => select(source.id)}
                className="space-y-1 rounded border p-2 text-left text-sm"
              >
                {source.thumbnail && (
                  <img alt="" src={source.thumbnail} className="h-20 w-full object-contain" />
                )}
                <span className="break-all">{source.name}</span>
              </button>
            ))}
          </div>
          <button onClick={() => select(null)}>Cancel selection</button>
        </section>
      )}
      {!voice && (
        <video
          ref={liveVideo}
          muted
          playsInline
          autoPlay
          aria-label="Live capture preview"
          className={phase === 'idle' ? 'hidden' : 'max-h-80 w-full rounded bg-black object-contain'}
        />
      )}
      {notice && (
        <p className="text-sm" role="status">
          {notice}
        </p>
      )}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {result && (
        <div className="space-y-2" aria-label="Capture result">
          {photo ? (
            <img alt="Captured photo" src={result.url} className="max-h-72 max-w-full object-contain" />
          ) : voice ? (
            <audio controls src={result.url} aria-label="Recorded audio" />
          ) : (
            <video
              controls
              playsInline
              src={result.url}
              aria-label="Recorded video"
              className="max-h-72 w-full object-contain"
            />
          )}
          <Button onClick={() => saveFile(result.file)}>Download {result.file.name}</Button>
        </div>
      )}
    </div>
  )
}

export function WebcamPhoto({ active }: { active: boolean }) {
  return <CapturePanel mode="photo" active={active} />
}
export function ScreenRecorder({ active }: { active: boolean }) {
  return <CapturePanel mode="screen" active={active} />
}
export function WebcamRecorder({ active }: { active: boolean }) {
  return <CapturePanel mode="camera" active={active} />
}
export function VoiceRecorder({ active }: { active: boolean }) {
  return <CapturePanel mode="voice" active={active} />
}

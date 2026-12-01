export type UpdateState = {
  status: 'disabled' | 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error'
  currentVersion: string
  version?: string
  percent?: number
  message?: string
}
export type OcrSetupState = { status: 'idle' | 'installing' | 'ready' | 'error' | 'unsupported'; message?: string }

export type DisplaySources = { id: string; sources: { id: string; name: string; thumbnail: string }[] }
export type CaptureKind = 'camera' | 'microphone' | 'display'

export interface DesktopApi {
  markdownPicture?(id: string, url: string): Promise<string>
  cancelMarkdownPicture?(id: string): void
  authorizeCapture?(kinds: CaptureKind[]): Promise<string>
  releaseCapture?(id: string): void
  onDisplaySources?(listener: (request: DisplaySources) => void): () => void
  cancelDisplaySelection?(): void
  selectDisplaySource?(id: string, source: string | null): void
  /** 'hidden' when the window has no system title bar and the page must leave room for the window buttons. */
  titleBar: 'hidden' | 'native'
  getUpdateState(): Promise<UpdateState>
  checkForUpdates(): Promise<UpdateState>
  downloadUpdate(): Promise<UpdateState>
  installUpdate(): Promise<boolean>
  onUpdateState(callback: (state: UpdateState) => void): () => void
  getOcrSetupState(): Promise<OcrSetupState>
  installOcr(): Promise<OcrSetupState>
  onOcrSetupState(callback: (state: OcrSetupState) => void): () => void
}

declare global { interface Window { pdferDesktop?: DesktopApi } }

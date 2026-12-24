/// <reference types="vite/client" />
const origin = import.meta.env.VITE_API_ORIGIN as string | undefined
export const hosted = import.meta.env.VITE_HOSTED === '1' || !!origin
export const API = origin || location.origin
const edgeUrl = new URL(location.origin)
edgeUrl.port = '8765'
export const EDGE = hosted ? API : edgeUrl.origin
export const WS = API.replace(/^http/, 'ws') + '/ws'
export const session = hosted ? crypto.randomUUID().replaceAll('-', '') : ''

export function request(url: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers)
  if (session) headers.set('X-Session', session)
  return fetch(new URL(url, API), {
    ...options, headers, redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(15000)
  })
}

// The stream belongs to this page, including navigation into Calibration Lab.
let dispose: (() => void) | undefined
let paused = false
export function stopCapture() { dispose?.(); dispose = undefined }
export function pauseCapture(value: boolean) { paused = value }
window.addEventListener('pagehide', stopCapture)

export async function prepareCapture(mode: 'camera'|'video', file: File|undefined, notify: (s:string)=>void) {
  stopCapture()
  const video = document.createElement('video')
  video.playsInline = video.muted = video.loop = true
  if (mode === 'camera') {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('A secure browser with webcam support is required.')
    video.srcObject = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal:'environment'}}, audio:false})
  } else {
    if (!file) throw Error('Choose a video first.')
    video.src = URL.createObjectURL(file)
  }
  let active = true, timer = 0
  dispose = () => {
    active = false
    clearTimeout(timer)
    video.pause()
    if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach(t=>t.stop())
    if (video.src) URL.revokeObjectURL(video.src)
    video.srcObject = null
    video.removeAttribute('src')
  }
  await video.play()
  if (video.srcObject instanceof MediaStream) {
    video.srcObject.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (active) { stopCapture(); notify('Camera disconnected. Restart input to resume.') }
    })
  }
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 480
  const ctx = canvas.getContext('2d', {willReadFrequently:true})!
  const upload = async () => {
    if (!active) return
    try {
      if (!paused && video.readyState >= 2) {
        const scale = Math.min(640/video.videoWidth,480/video.videoHeight)
        const w = video.videoWidth*scale, h = video.videoHeight*scale
        ctx.fillRect(0,0,640,480)
        ctx.drawImage(video,(640-w)/2,(480-h)/2,w,h)
        const pixels = ctx.getImageData(0,0,640,480).data
        const gray = new Uint8Array(640*480)
        for (let i=0; i<gray.length; i++) gray[i] = (77*pixels[i*4]+150*pixels[i*4+1]+29*pixels[i*4+2])>>8
        const response = await request('/edge/frame',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:gray})
        if (!response.ok && response.status!==409) throw Error('Frame upload failed')
      }
      if (active) timer = window.setTimeout(upload, 300)
    } catch {
      if (active) { stopCapture(); notify('Capture stopped. Check the connection and restart input.') }
    }
  }
  return () => { paused=false; void upload() }
}

// Phase 9 — Video Interview reliability verification harness.
//
// Mounts the REAL, unmodified production hook (hooks/useNovaVideo.js) in a
// jsdom environment, with a controllable fake getUserMedia/enumerateDevices
// standing in for the real MediaDevices API (see
// scripts/verify-video-lifecycle.mjs for why: headless-browser+localhost
// testing is not viable in this sandbox, and no environment here has real
// camera/mic hardware to exercise anyway).
//
// This is invoked by scripts/verify-video-lifecycle.mjs, which sets up the
// jsdom globals and fake APIs BEFORE this module (and therefore the hook) is
// ever imported.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { useNovaVideo } from '@/hooks/useNovaVideo'

function Harness({ apiRef }) {
  const video = useNovaVideo()
  apiRef.current = video
  return <div data-testid="stream">{video.stream ? 'active' : 'none'}</div>
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

async function mount() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const apiRef = { current: null }
  await act(async () => { root.render(<Harness apiRef={apiRef} />) })
  await act(async () => { await sleep(10) }) // let hydration effects settle
  return {
    api: () => apiRef.current,
    unmount: async () => { await act(async () => { root.unmount() }) },
  }
}

export async function run() {
  const out = {}

  // ---- Scenario 1: camera + mic both granted ----
  {
    window.__videoTest.reset()
    const h = await mount()
    await act(async () => { await h.api().requestAccess({ video: true, audio: true }) })
    const v = h.api()
    out.grantBoth = {
      streamActive: !!v.stream,
      cameraOn: v.cameraOn,
      micOn: v.micOn,
      permissionCamera: v.permission.camera,
      permissionMicrophone: v.permission.microphone,
      error: v.error,
    }
    await h.unmount()
  }

  // ---- Scenario 2: camera permission denied ----
  {
    window.__videoTest.reset()
    window.__videoTest.nextError = { name: 'NotAllowedError' }
    const h = await mount()
    let threw = false
    await act(async () => { try { await h.api().requestAccess({ video: true, audio: false }) } catch { threw = true } })
    const v = h.api()
    out.denyCamera = {
      threw,
      streamActive: !!v.stream,
      permissionCamera: v.permission.camera,
      errorCode: v.error?.code,
    }
    await h.unmount()
  }

  // ---- Scenario 3: both camera + mic denied ----
  {
    window.__videoTest.reset()
    window.__videoTest.nextError = { name: 'NotAllowedError' }
    const h = await mount()
    await act(async () => { try { await h.api().requestAccess({ video: true, audio: true }) } catch {} })
    const v = h.api()
    out.denyBoth = { permissionCamera: v.permission.camera, permissionMicrophone: v.permission.microphone }
    await h.unmount()
  }

  // ---- Scenario 4: camera/mic toggle while a stream is live ----
  {
    window.__videoTest.reset()
    const h = await mount()
    await act(async () => { await h.api().requestAccess({ video: true, audio: true }) })
    const before = h.api()
    await act(async () => { before.toggleCamera() })
    await act(async () => { h.api().toggleMic() })
    const v = h.api()
    out.toggle = {
      cameraOnAfterToggle: v.cameraOn,   // expect false (started true)
      micOnAfterToggle: v.micOn,         // expect false
      streamStillActive: !!v.stream,     // toggling must NOT tear down the stream
      liveTrackEnabledMatchesState: v.stream.getVideoTracks()[0].enabled === v.cameraOn && v.stream.getAudioTracks()[0].enabled === v.micOn,
    }
    await h.unmount()
  }

  // ---- Scenario 5: device switch re-requests with the new deviceId ----
  {
    window.__videoTest.reset()
    window.__videoTest.devices = [
      { deviceId: 'cam1', kind: 'videoinput', label: 'Camera 1' },
      { deviceId: 'cam2', kind: 'videoinput', label: 'Camera 2' },
      { deviceId: 'mic1', kind: 'audioinput', label: 'Mic 1' },
    ]
    const h = await mount()
    await act(async () => { await h.api().requestAccess({ video: true, audio: true }) })
    const constraintsAtFirstGrant = window.__videoTest.lastConstraints
    await act(async () => { h.api().selectCamera('cam2') })
    await act(async () => { await sleep(20) }) // let the device-switch effect's requestAccess resolve
    out.deviceSwitch = {
      firstRequestHadNoExplicitDevice: !constraintsAtFirstGrant.video?.deviceId,
      secondRequestUsedNewDevice: window.__videoTest.lastConstraints?.video?.deviceId?.exact === 'cam2',
      streamStillActiveAfterSwitch: !!h.api().stream,
    }
    await h.unmount()
  }

  // ---- Scenario 6: network online/offline/online ----
  {
    window.__videoTest.reset()
    const h = await mount()
    const initiallyOnline = h.api().online
    await act(async () => { window.dispatchEvent(new window.Event('offline')) })
    const afterOffline = h.api().online
    await act(async () => { window.dispatchEvent(new window.Event('online')) })
    const afterOnline = h.api().online
    out.network = { initiallyOnline, afterOffline, afterOnline }
    await h.unmount()
  }

  // ---- Scenario 7: unmount stops every live track (privacy — camera light must turn off) ----
  {
    window.__videoTest.reset()
    const h = await mount()
    await act(async () => { await h.api().requestAccess({ video: true, audio: true }) })
    const tracks = h.api().stream.getTracks()
    await h.unmount()
    out.cleanupStopsTracks = { allTracksStopped: tracks.every((t) => t.stopped === true) }
  }

  return out
}

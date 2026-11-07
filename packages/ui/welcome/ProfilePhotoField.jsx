'use client'
// Settings → Profile → Your details: the person's profile photo.
//
//   - The picture is kept by Clerk (our sign-in provider), not by us. Choosing a file hands it to Clerk and shows what Clerk now holds;
//     the round pictures in the sidebar, the top bar and the phone menu are Clerk's own button, so they change by themselves.
//   - Choosing a file uploads it at once, as Clerk's own uploader does. A file of the wrong type or over 10 MB is turned away here, in
//     plain words, before anything is sent (rules and wording: profile-photo.js).
//   - "Remove photo" only appears when there is a picture of their own to remove. Nothing about the photo is kept in our database.
//   - If the picture cannot be shown (blocked or offline), two letters on a plain disc stand in for it instead of a broken-image mark.
import { useEffect, useRef, useState } from 'react'
import { useUser } from '@clerk/nextjs'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PHOTO_ACCEPT, PHOTO_HINT, PHOTO_MESSAGES, checkPhotoFile, initialsOf, photoErrorText } from './profile-photo.js'

const labelClass = 'text-xs uppercase tracking-[0.18em] text-muted-foreground'

export function ProfilePhotoField({ name }) {
  const { isLoaded, user } = useUser()
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(null) // 'upload' | 'remove' | null
  const [error, setError] = useState('')
  const [preview, setPreview] = useState('') // the chosen file, shown while it is on its way to Clerk
  const [brokenSrc, setBrokenSrc] = useState('') // the address that failed to load, so a new picture gets a fresh try

  // Let go of the local preview if the page is left while it is showing.
  useEffect(() => () => { if (preview) { try { URL.revokeObjectURL(preview) } catch { /* not important */ } } }, [preview])

  if (!isLoaded) {
    return (
      <div data-testid="profile-photo" aria-busy="true" className="flex items-center gap-4">
        <div className="h-16 w-16 shrink-0 animate-pulse rounded-full bg-muted/40" aria-hidden="true" />
        <div className="h-8 w-32 animate-pulse rounded-2xl bg-muted/40" aria-hidden="true" />
      </div>
    )
  }
  if (!user) return null

  const hasOwnPhoto = user.hasImage === true
  const shown = preview || (typeof user.imageUrl === 'string' ? user.imageUrl : '')
  const showLetters = !shown || shown === brokenSrc
  const letters = initialsOf(name || user.fullName, user.primaryEmailAddress?.emailAddress)
  const working = busy !== null

  const onChoose = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = '' // so choosing the same file again still counts as a choice
    if (!file || working) return
    const check = checkPhotoFile(file)
    if (!check.ok) { setError(check.error); return }
    setError('')
    setBusy('upload')
    try { setPreview(URL.createObjectURL(file)) } catch { /* no preview: the spinner still shows */ }
    try {
      await user.setProfileImage({ file })
      toast.success(PHOTO_MESSAGES.saved)
    } catch (err) {
      setError(photoErrorText(err, PHOTO_MESSAGES.saveFailed))
    } finally {
      setPreview('')
      setBusy(null)
    }
  }

  const onRemove = async () => {
    if (working) return
    setError('')
    setBusy('remove')
    try {
      await user.setProfileImage({ file: null })
      toast.success(PHOTO_MESSAGES.removed)
    } catch (err) {
      setError(photoErrorText(err, PHOTO_MESSAGES.removeFailed))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div data-testid="profile-photo" className="flex items-center gap-4">
      <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full ring-1 ring-primary/30">
        {showLetters ? (
          <span data-testid="profile-photo-letters" role="img" aria-label="Your profile photo" className="grid h-full w-full place-items-center bg-primary/15 text-lg font-semibold text-primary">{letters || '·'}</span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- Clerk's own picture address, or a local preview of the file just chosen
          <img
            data-testid="profile-photo-image"
            src={shown}
            alt="Your profile photo"
            width={64}
            height={64}
            className="h-full w-full object-cover"
            onError={() => setBrokenSrc(shown)}
          />
        )}
        {working ? (
          <span className="absolute inset-0 grid place-items-center bg-background/60" aria-hidden="true">
            <Loader2 className="h-5 w-5 animate-spin" />
          </span>
        ) : null}
      </div>

      <div className="min-w-0">
        <div className={labelClass}>Profile photo</div>
        <input
          ref={inputRef}
          type="file"
          accept={PHOTO_ACCEPT}
          onChange={onChoose}
          className="hidden"
          data-testid="profile-photo-input"
          aria-label="Choose a profile photo"
          tabIndex={-1}
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={working} onClick={() => inputRef.current?.click()} aria-describedby="profile-photo-hint" className="rounded-2xl">
            {busy === 'upload' ? <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Saving…</> : hasOwnPhoto ? 'Change photo' : 'Upload photo'}
          </Button>
          {hasOwnPhoto ? (
            <Button type="button" variant="ghost" size="sm" disabled={working} onClick={onRemove} className="rounded-2xl text-muted-foreground hover:text-foreground">
              {busy === 'remove' ? 'Removing…' : 'Remove photo'}
            </Button>
          ) : null}
        </div>
        <p id="profile-photo-hint" className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{PHOTO_HINT}</p>
        {error ? <p role="alert" data-testid="profile-photo-error" className="mt-1.5 text-xs leading-relaxed text-destructive">{error}</p> : null}
      </div>
    </div>
  )
}

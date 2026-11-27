import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { adminPath, api, ApiError, clubPhotoUrl, errorMessage } from '../../shared/api'
import type { Business, BusinessProfile, FieldErrors } from '../../shared/api'
import { Button, Field, focusFirstError, Notice } from '../../shared/ui'

const photoTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxPhotoBytes = 10 * 1024 * 1024
const maxPhotoEdge = 1200
const jpegPrefix = 'data:image/jpeg;base64,'

async function preparePhoto(file: File) {
  const image = await createImageBitmap(file)
  try {
    const scale = Math.min(1, maxPhotoEdge / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No se pudo preparar la foto.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const preview = canvas.toDataURL('image/jpeg', 0.85)
    if (!preview.startsWith(jpegPrefix)) throw new Error('No se pudo preparar la foto.')
    return preview
  } finally {
    image.close()
  }
}

export function ClubProfile({ business, disabled, onPending, onSaved, onSessionExpired }: {
  business: Business
  disabled: boolean
  onPending: (pending: { dirty: boolean; busy: boolean }) => void
  onSaved: (profile: BusinessProfile) => void
  onSessionExpired: () => void
}) {
  const [name, setName] = useState(business.name)
  const [description, setDescription] = useState(business.description ?? '')
  const [photo, setPhoto] = useState<{ preview: string; name: string } | null>()
  const [preparing, setPreparing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fields, setFields] = useState<FieldErrors>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const busy = preparing || saving
  const dirty = name.trim() !== business.name || description.trim() !== (business.description ?? '') || photo !== undefined
  const preview = photo === undefined ? clubPhotoUrl(business) : photo?.preview
  const initials = (name.trim() || business.name).split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('')

  useEffect(() => { onPending({ dirty, busy }) }, [dirty, busy, onPending])

  async function selectPhoto(file: File) {
    setNotice('')
    setFields((previous) => ({ ...previous, photo: '' }))
    if (!photoTypes.includes(file.type) || file.size === 0 || file.size > maxPhotoBytes) {
      setFields((previous) => ({ ...previous, photo: file.size > maxPhotoBytes
        ? 'Elegí una foto de hasta 10 MB.' : 'Elegí una foto válida en JPG, PNG o WebP.' }))
      return
    }
    setPreparing(true)
    try {
      setPhoto({ preview: await preparePhoto(file), name: file.name })
    } catch {
      setFields((previous) => ({ ...previous, photo: 'No pudimos abrir la foto. Elegí otra imagen.' }))
    } finally {
      setPreparing(false)
      requestAnimationFrame(() => picker.current?.focus())
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || busy || !dirty) return
    const form = event.currentTarget
    const cleanedName = name.trim()
    setError('')
    setNotice('')
    if (!cleanedName) {
      const invalid = { name: 'Ingresá el nombre del club.' }
      setFields(invalid)
      focusFirstError(form, invalid)
      return
    }
    setFields({})
    setSaving(true)
    try {
      const profile = await api<BusinessProfile>(`${adminPath(business.id)}/profile`, {
        method: 'PATCH',
        body: {
          name: cleanedName,
          description: description.trim() || null,
          photo: photo === null ? null : photo?.preview.slice(jpegPrefix.length),
        },
      })
      onSaved(profile)
      setName(profile.name)
      setDescription(profile.description ?? '')
      setPhoto(undefined)
      setNotice('Guardaste el perfil del club.')
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        onSessionExpired()
        return
      }
      setError(errorMessage(cause))
      if (cause instanceof ApiError && cause.fieldErrors) {
        const details = cause.fieldErrors
        setFields(details)
        requestAnimationFrame(() => focusFirstError(form, details))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="panel club-profile" aria-labelledby="perfil-club-titulo">
      <h2 id="perfil-club-titulo">Perfil del club</h2>
      <form noValidate className="form-stack" onSubmit={(event) => void save(event)}>
        {error && <Notice tone="error">{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
        <fieldset className="form-stack" disabled={disabled || busy}>
          <div className="club-profile-photo">
            <div className="club-profile-avatar" aria-hidden="true">
              {preview ? <img src={preview} alt="" /> : initials}
            </div>
            <div className="club-profile-photo-controls">
              <p className="club-profile-photo-label">Foto del club <span className="muted">(opcional)</span></p>
              <p id="club-photo-hint" className="muted">JPG, PNG o WebP de hasta 10 MB.</p>
              <input hidden ref={fileInput} type="file" aria-label="Foto del club" accept={photoTypes.join(',')}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (file) void selectPhoto(file)
                }} />
              <div className="inline-actions">
                <Button ref={picker} variant="secondary" name="photo" aria-invalid={Boolean(fields.photo) || undefined}
                  aria-describedby={fields.photo ? 'club-photo-hint club-photo-error' : 'club-photo-hint'}
                  onClick={() => fileInput.current?.click()}>
                  {preparing ? 'Preparando foto…' : preview ? 'Cambiar foto' : 'Elegir foto'}
                </Button>
                {(photo !== undefined || business.photoVersion) && (
                  <Button variant="plain" onClick={() => {
                    setPhoto(photo === undefined ? null : undefined)
                    setFields((previous) => ({ ...previous, photo: '' }))
                    setNotice('')
                    requestAnimationFrame(() => picker.current?.focus())
                  }}>{photo === null ? 'Conservar foto' : photo ? 'Descartar selección' : 'Quitar foto'}</Button>
                )}
              </div>
              {photo && <p className="muted club-profile-filename" role="status">{photo.name}</p>}
              {photo === null && <p className="muted" role="status">La foto se quitará al guardar el perfil.</p>}
              {fields.photo && <p className="field-error" id="club-photo-error" role="alert">{fields.photo}</p>}
            </div>
          </div>
          <Field id="club-profile-name" name="name" label="Nombre del club" maxLength={80} required
            value={name} error={fields.name} onChange={(event) => { setName(event.target.value); setNotice('') }} />
          <div className="field">
            <label htmlFor="club-profile-description">Descripción <span className="muted">(opcional)</span></label>
            <textarea id="club-profile-description" name="description" className="resize-none" rows={4} maxLength={600}
              value={description} onChange={(event) => { setDescription(event.target.value); setNotice('') }}
              aria-invalid={Boolean(fields.description) || undefined} aria-describedby="club-description-hint" />
            <span id="club-description-hint" className={fields.description ? 'field-error' : 'muted'}>
              {fields.description || 'Contales a los jugadores qué van a encontrar en tu club. Hasta 600 caracteres.'}
            </span>
          </div>
        </fieldset>
        <Button type="submit" busy={saving} disabled={disabled || preparing || !dirty}>
          {saving ? 'Guardando perfil…' : 'Guardar perfil'}
        </Button>
      </form>
    </section>
  )
}

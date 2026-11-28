import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { Business, SettingsData } from '../../shared/api'
import { Button, Field, Notice } from '../../shared/ui'
import { ClubPublicIntro } from '../public-booking/ClubPublicIntro'

export function ClubHome({ businessId, slug, settingsTo, onSessionExpired }: {
  businessId: string
  slug: string
  settingsTo: string
  onSessionExpired: () => void
}) {
  const [business, setBusiness] = useState<Business>()
  const [failure, setFailure] = useState('')
  const [revision, setRevision] = useState(0)
  const [linkFeedback, setLinkFeedback] = useState('')
  const bookingPath = `/club/${encodeURIComponent(slug)}`
  const bookingUrl = new URL(bookingPath, window.location.origin).href

  useEffect(() => {
    const controller = new AbortController()
    setFailure('')
    api<SettingsData>(`${adminPath(businessId)}/settings`, { signal: controller.signal }).then(({ business }) => {
      if (!controller.signal.aborted) setBusiness(business)
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setFailure(errorMessage(cause))
    })
    return () => controller.abort()
  }, [businessId, onSessionExpired, revision])

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(bookingUrl)
      setLinkFeedback('Enlace copiado.')
    } catch {
      document.getElementById('club-booking-link')?.focus()
      setLinkFeedback('Copiá el enlace seleccionado para compartirlo.')
    }
  }

  async function shareLink() {
    try {
      await navigator.share({ title: business?.name ?? 'PassEvent Shift', url: bookingUrl })
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) void copyLink()
    }
  }

  return (
    <div className="club-home-layout">
      <section className="panel club-home-preview" aria-labelledby="club-vista-previa">
        <h2 id="club-vista-previa">Vista previa de la ficha pública</h2>
        <div className="club-home-preview-frame">
          {failure ? (
            <>
              <Notice tone="error">{failure}</Notice>
              <Button variant="secondary" onClick={() => setRevision((value) => value + 1)}>Reintentar</Button>
            </>
          ) : business ? <ClubPublicIntro business={business} variant="reception-preview" />
            : <p className="muted" role="status">Cargando la ficha del club…</p>}
        </div>
        <Link className="button button-plain" to={settingsTo}>Editar perfil</Link>
      </section>

      <section className="panel" aria-labelledby="club-enlace-reservas">
        <h2 id="club-enlace-reservas">Enlace de reservas</h2>
        <div className="form-stack">
          <Field id="club-booking-link" label="Enlace para compartir" type="url" readOnly value={bookingUrl}
            onFocus={(event) => event.currentTarget.select()} />
          <div className="inline-actions">
            <Link className="button button-primary" to={bookingPath}>Abrir reservas</Link>
            <Button variant="secondary" onClick={() => void copyLink()}>Copiar enlace</Button>
            {typeof navigator.share === 'function' && (
              <Button variant="plain" onClick={() => void shareLink()}>Compartir</Button>
            )}
          </div>
          <p className="club-home-link-feedback muted" role="status">{linkFeedback}</p>
        </div>
      </section>
    </div>
  )
}

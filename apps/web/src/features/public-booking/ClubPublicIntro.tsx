import { clubPhotoUrl } from '../../shared/api'
import type { Business } from '../../shared/api'
import { ClubAvatar } from '../../shared/ClubAvatar'

export function ClubPublicIntro({ business, variant = 'public-booking' }: {
  business?: Pick<Business, 'slug' | 'name' | 'description' | 'photoVersion' | 'photoUrl'>
  variant?: 'public-booking' | 'reception-preview'
}) {
  const photo = business && clubPhotoUrl(business)
  const isReceptionPreview = variant === 'reception-preview'

  return (
    <div className="public-club-intro">
      {business && (photo || isReceptionPreview) && (
        <ClubAvatar name={business.name} photo={photo} className="public-club-photo" />
      )}
      <div className="public-club-copy">
        {isReceptionPreview ? <h3>{business?.name}</h3> : (
          <>
            {business && <p className="page-caption">{business.name}</p>}
            <h1>Reservá tu cancha</h1>
          </>
        )}
        {business?.description && <p className="public-club-description">{business.description}</p>}
      </div>
    </div>
  )
}

import { clubPhotoUrl } from '../../shared/api'
import type { Business } from '../../shared/api'

export function ClubPublicIntro({ business, heading: Heading = 'h1' }: {
  business?: Pick<Business, 'slug' | 'name' | 'description' | 'photoVersion' | 'photoUrl'>
  heading?: 'h1' | 'h3'
}) {
  const photo = business && clubPhotoUrl(business)
  return (
    <div className="public-club-intro">
      {photo && <img className="public-club-photo" src={photo} width={112} height={112} alt="" />}
      <div className="public-club-copy">
        {business && <p className="page-caption">{business.name}</p>}
        <Heading>Reservá tu cancha</Heading>
        {business?.description && <p className="public-club-description">{business.description}</p>}
      </div>
    </div>
  )
}

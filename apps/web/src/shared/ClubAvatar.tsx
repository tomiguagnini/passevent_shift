export function ClubAvatar({ name, photo, className = '' }: {
  name: string
  photo?: string
  className?: string
}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('')

  return (
    <div className={`club-avatar ${className}`} aria-hidden="true">
      {photo ? <img src={photo} alt="" /> : initials}
    </div>
  )
}

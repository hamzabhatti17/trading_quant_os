import { UserRole } from '@quant-os/shared-types'
import { useRole } from '@/hooks/use-role'

interface Props {
  roles: UserRole[]
  children: React.ReactNode
  fallback?: React.ReactNode
}

export function ProtectedAction({ roles, children, fallback = null }: Props) {
  const { role } = useRole()
  if (!roles.includes(role as UserRole)) return <>{fallback}</>
  return <>{children}</>
}

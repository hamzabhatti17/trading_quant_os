import { UserRole } from '@quant-os/shared-types';

import { useAuthStore } from '../stores/auth.store';

/**
 * Role-based access control hook — mirrors web use-role, adapted for React Native.
 */
export function useRole() {
  const user = useAuthStore((s) => s.user);

  return {
    role: user?.role ?? UserRole.Viewer,
    isAdmin: user?.role === UserRole.Admin,
    isEditor: user?.role === UserRole.Editor || user?.role === UserRole.Admin,
    isViewer: user?.role === UserRole.Viewer || user?.role === undefined,
    can: (action: 'create' | 'edit' | 'manage_users') => {
      if (action === 'create' || action === 'edit') return user?.role !== UserRole.Viewer;
      if (action === 'manage_users') return user?.role === UserRole.Admin;
      return false;
    },
  };
}

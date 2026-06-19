import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, patch, del } from '../lib/api';

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'editor' | 'viewer';
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateUserInput {
  name: string;
  email: string;
  password: string;
  role: 'admin' | 'editor' | 'viewer';
  is_active?: boolean;
}

export interface UpdateUserInput {
  name?: string;
  email?: string;
  password?: string;
  role?: 'admin' | 'editor' | 'viewer';
  is_active?: boolean;
}

export function useUsers() {
  return useQuery<ManagedUser[], ApiError>({
    queryKey: ['admin-users'],
    queryFn: () => get<ManagedUser[]>('/admin/users'),
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation<ManagedUser, ApiError, CreateUserInput>({
    mutationFn: (body) => post<ManagedUser>('/admin/users', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation<ManagedUser, ApiError, { id: string; body: UpdateUserInput }>({
    mutationFn: ({ id, body }) => patch<ManagedUser>(`/admin/users/${id}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });
}

export function useDeleteUser() {
  const queryClient = useQueryClient();
  return useMutation<{ id: string }, ApiError, string>({
    mutationFn: (id) => del<{ id: string }>(`/admin/users/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });
}

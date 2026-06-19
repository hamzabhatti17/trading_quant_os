'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useRole } from '@/hooks/use-role'
import { 
  Shield, 
  UserPlus, 
  Search, 
  Edit, 
  Trash2, 
  Power, 
  Mail, 
  User, 
  Lock,
  Loader2,
  Users,
  CheckCircle2,
  AlertTriangle,
  X,
  UserCheck,
  UserX
} from 'lucide-react'
import { 
  useUsers, 
  useCreateUser, 
  useUpdateUser, 
  useDeleteUser,
  ManagedUser
} from '@/hooks/use-users'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { toast } from 'sonner'

export default function UserManagementPage() {
  const { isAdmin } = useRole()
  const router = useRouter()

  // Guard routing
  useEffect(() => {
    if (!isAdmin) {
      router.replace('/')
    }
  }, [isAdmin, router])

  // Queries & Mutations
  const { data: usersList = [], isLoading, error } = useUsers()
  const createUserMutation = useCreateUser()
  const updateUserMutation = useUpdateUser()
  const deleteUserMutation = useDeleteUser()

  // Search & Filter States
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Dialog States
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  
  // Selected User for Edit/Delete
  const [selectedUser, setSelectedUser] = useState<ManagedUser | null>(null)

  // Form States (Create)
  const [createForm, setCreateForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'viewer' as 'admin' | 'editor' | 'viewer',
    is_active: true
  })

  // Form States (Edit)
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'viewer' as 'admin' | 'editor' | 'viewer',
    is_active: true
  })

  // Timeago helper
  const formatTimeAgo = (dateString: string | null) => {
    if (!dateString) return 'Never'
    const now = new Date()
    const date = new Date(dateString)
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    
    if (diffMins < 1) return 'Just now'
    if (diffMins < 60) return `${diffMins}m ago`
    
    const diffHours = Math.floor(diffMins / 60)
    if (diffHours < 24) return `${diffHours}h ago`
    
    const diffDays = Math.floor(diffHours / 24)
    if (diffDays === 1) return 'Yesterday'
    if (diffDays < 7) return `${diffDays}d ago`
    
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  }

  if (!isAdmin) return null

  // Stats calculation
  const totalUsers = usersList.length
  const adminCount = usersList.filter(u => u.role === 'admin').length
  const editorCount = usersList.filter(u => u.role === 'editor').length
  const viewerCount = usersList.filter(u => u.role === 'viewer').length
  const activeCount = usersList.filter(u => u.is_active).length

  // Filtered Users
  const filteredUsers = usersList.filter(user => {
    const matchesSearch = 
      user.name.toLowerCase().includes(search.toLowerCase()) ||
      user.email.toLowerCase().includes(search.toLowerCase())
    
    const matchesRole = roleFilter === 'all' || user.role === roleFilter
    const matchesStatus = 
      statusFilter === 'all' || 
      (statusFilter === 'active' && user.is_active) || 
      (statusFilter === 'inactive' && !user.is_active)

    return matchesSearch && matchesRole && matchesStatus
  })

  // Create User Handler
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createForm.name.trim() || !createForm.email.trim() || !createForm.password.trim()) {
      toast.error('Required Fields', { description: 'Please fill in all fields.' })
      return
    }

    try {
      await createUserMutation.mutateAsync({
        name: createForm.name.trim(),
        email: createForm.email.trim().toLowerCase(),
        password: createForm.password,
        role: createForm.role,
        is_active: createForm.is_active
      })
      toast.success('User Created', { description: `${createForm.name} has been added successfully.` })
      setIsCreateOpen(false)
      setCreateForm({
        name: '',
        email: '',
        password: '',
        role: 'viewer',
        is_active: true
      })
    } catch (err: any) {
      toast.error('Creation Failed', { description: err.message || 'Failed to create user.' })
    }
  }

  // Edit User Handler
  const handleEditUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedUser) return
    if (!editForm.name.trim() || !editForm.email.trim()) {
      toast.error('Required Fields', { description: 'Name and email cannot be empty.' })
      return
    }

    try {
      const updatePayload: any = {
        name: editForm.name.trim(),
        email: editForm.email.trim().toLowerCase(),
        role: editForm.role,
        is_active: editForm.is_active
      }

      if (editForm.password.trim()) {
        updatePayload.password = editForm.password
      }

      await updateUserMutation.mutateAsync({
        id: selectedUser.id,
        body: updatePayload
      })
      toast.success('User Updated', { description: `Account for ${editForm.name} updated successfully.` })
      setIsEditOpen(false)
      setSelectedUser(null)
    } catch (err: any) {
      toast.error('Update Failed', { description: err.message || 'Failed to update user.' })
    }
  }

  // Toggle User Status Handler
  const handleToggleStatus = async (user: ManagedUser) => {
    try {
      await updateUserMutation.mutateAsync({
        id: user.id,
        body: { is_active: !user.is_active }
      })
      toast.success('Status Updated', { 
        description: `${user.name} is now ${!user.is_active ? 'Active' : 'Inactive'}.` 
      })
    } catch (err: any) {
      toast.error('Status Update Failed', { description: err.message || 'Failed to update user status.' })
    }
  }

  // Delete User Handler
  const handleDeleteUser = async () => {
    if (!selectedUser) return
    try {
      await deleteUserMutation.mutateAsync(selectedUser.id)
      toast.success('User Deleted', { description: `${selectedUser.name}'s account has been deleted.` })
      setIsDeleteOpen(false)
      setSelectedUser(null)
    } catch (err: any) {
      toast.error('Deletion Failed', { description: err.message || 'Failed to delete user.' })
    }
  }

  // Open Edit Modal
  const openEditModal = (user: ManagedUser) => {
    setSelectedUser(user)
    setEditForm({
      name: user.name,
      email: user.email,
      password: '',
      role: user.role,
      is_active: user.is_active
    })
    setIsEditOpen(true)
  }

  // Open Delete Modal
  const openDeleteModal = (user: ManagedUser) => {
    setSelectedUser(user)
    setIsDeleteOpen(true)
  }

  return (
    <div className="flex flex-col gap-6 select-none animate-in fade-in-50 duration-200">
      {/* Page Title & Add Button */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-text-primary flex items-center gap-3">
            <Shield className="w-6.5 h-6.5 text-accent-blue" />
            User Management
          </h1>
          <p className="text-xs text-text-secondary mt-1">
            System administration: create, modify, and manage workspace users, roles, and states.
          </p>
        </div>
        <Button 
          onClick={() => setIsCreateOpen(true)}
          className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold shadow-md shadow-accent-blue/10 flex items-center gap-2 self-start sm:self-auto"
        >
          <UserPlus className="w-4.5 h-4.5" />
          <span>Add User</span>
        </Button>
      </div>

      {/* Stats Cards Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Card className="bg-bg-surface border-border-default shadow-sm">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-accent-blue/10 text-accent-blue">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold tracking-wider text-text-secondary">Total Users</p>
              <h3 className="text-xl font-extrabold mt-0.5 text-text-primary">{isLoading ? '...' : totalUsers}</h3>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-surface border-border-default shadow-sm">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-emerald-500/10 text-emerald-400">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold tracking-wider text-text-secondary">Active</p>
              <h3 className="text-xl font-extrabold mt-0.5 text-text-primary">{isLoading ? '...' : activeCount}</h3>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-surface border-border-default shadow-sm">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-purple-500/10 text-purple-400">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold tracking-wider text-text-secondary">Admins</p>
              <h3 className="text-xl font-extrabold mt-0.5 text-text-primary">{isLoading ? '...' : adminCount}</h3>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-surface border-border-default shadow-sm">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-blue-500/10 text-blue-400">
              <User className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold tracking-wider text-text-secondary">Editors</p>
              <h3 className="text-xl font-extrabold mt-0.5 text-text-primary">{isLoading ? '...' : editorCount}</h3>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-bg-surface border-border-default shadow-sm col-span-2 lg:col-span-1">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-neutral-500/10 text-neutral-400">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[10px] uppercase font-bold tracking-wider text-text-secondary">Viewers</p>
              <h3 className="text-xl font-extrabold mt-0.5 text-text-primary">{isLoading ? '...' : viewerCount}</h3>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search & Filters */}
      <div className="bg-bg-surface border border-border-default rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-text-secondary opacity-60" />
          <Input 
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email..." 
            className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Label className="text-[10px] uppercase tracking-wider font-bold text-text-secondary whitespace-nowrap">Role</Label>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="h-8 rounded-md border border-border-default bg-bg-elevated text-xs text-text-primary px-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-blue"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <Label className="text-[10px] uppercase tracking-wider font-bold text-text-secondary whitespace-nowrap">Status</Label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-md border border-border-default bg-bg-elevated text-xs text-text-primary px-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-blue"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-bg-surface border border-border-default rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border-default bg-bg-base/40 text-text-secondary uppercase tracking-wider font-semibold">
                <th className="p-4 font-semibold text-[10px]">User Details</th>
                <th className="p-4 font-semibold text-[10px]">Role</th>
                <th className="p-4 font-semibold text-[10px]">Account Status</th>
                <th className="p-4 font-semibold text-[10px]">Last Active</th>
                <th className="p-4 font-semibold text-[10px]">Registered On</th>
                <th className="p-4 font-semibold text-[10px] text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default/60">
              {isLoading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-border-default" />
                        <div className="space-y-2">
                          <div className="h-3 w-28 rounded bg-border-default" />
                          <div className="h-2 w-36 rounded bg-border-default" />
                        </div>
                      </div>
                    </td>
                    <td className="p-4"><div className="h-5 w-16 rounded bg-border-default" /></td>
                    <td className="p-4"><div className="h-5 w-16 rounded bg-border-default" /></td>
                    <td className="p-4"><div className="h-3 w-16 rounded bg-border-default" /></td>
                    <td className="p-4"><div className="h-3 w-20 rounded bg-border-default" /></td>
                    <td className="p-4 text-right"><div className="h-8 w-16 ml-auto rounded bg-border-default" /></td>
                  </tr>
                ))
              ) : error ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-accent-orange font-medium bg-accent-orange/5">
                    <AlertTriangle className="w-5 h-5 mx-auto mb-2 text-accent-orange" />
                    Failed to load users: {error.message || 'API Communication Error'}
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-text-secondary bg-bg-surface/30">
                    <Users className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    No users match your current filter settings.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => {
                  const isPendingActions = 
                    (updateUserMutation.isPending && selectedUser?.id === user.id) || 
                    (deleteUserMutation.isPending && selectedUser?.id === user.id)
                  const initials = user.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
                  
                  return (
                    <tr key={user.id} className="hover:bg-bg-elevated/20 transition-colors">
                      {/* Name and Email */}
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-bg-elevated border border-border-default flex items-center justify-center font-bold text-accent-blue tracking-tighter text-xs">
                            {initials}
                          </div>
                          <div>
                            <p className="font-semibold text-text-primary text-sm flex items-center gap-1.5">
                              {user.name}
                            </p>
                            <p className="text-text-secondary font-mono text-[10px]">{user.email}</p>
                          </div>
                        </div>
                      </td>

                      {/* Role Badge */}
                      <td className="p-4">
                        {user.role === 'admin' && (
                          <Badge className="bg-purple-500/10 text-purple-400 border border-purple-500/20 font-bold capitalize px-2 py-0.5 text-[10px]">
                            {user.role}
                          </Badge>
                        )}
                        {user.role === 'editor' && (
                          <Badge className="bg-blue-500/10 text-blue-400 border border-blue-500/20 font-bold capitalize px-2 py-0.5 text-[10px]">
                            {user.role}
                          </Badge>
                        )}
                        {user.role === 'viewer' && (
                          <Badge className="bg-neutral-500/10 text-neutral-400 border border-neutral-500/20 font-bold capitalize px-2 py-0.5 text-[10px]">
                            {user.role}
                          </Badge>
                        )}
                      </td>

                      {/* Status Indicator */}
                      <td className="p-4">
                        {user.is_active ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 pulse-success-dot" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-400 border border-rose-500/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 pulse-error-dot" />
                            Inactive
                          </span>
                        )}
                      </td>

                      {/* Last login */}
                      <td className="p-4 text-text-secondary font-medium">
                        {formatTimeAgo(user.last_login_at)}
                      </td>

                      {/* Created date */}
                      <td className="p-4 text-text-secondary font-medium">
                        {new Date(user.created_at).toLocaleDateString(undefined, { 
                          year: 'numeric', 
                          month: 'short', 
                          day: 'numeric' 
                        })}
                      </td>

                      {/* Actions */}
                      <td className="p-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Toggle Active status */}
                          <Button
                            size="icon"
                            variant="outline"
                            onClick={() => {
                              setSelectedUser(user)
                              handleToggleStatus(user)
                            }}
                            disabled={isPendingActions}
                            className={`h-7.5 w-7.5 p-0 ${user.is_active ? 'hover:text-rose-400 hover:bg-rose-500/10 text-rose-400/80 border-rose-500/20 bg-rose-500/5' : 'hover:text-emerald-400 hover:bg-emerald-500/10 text-emerald-500/80 border-emerald-500/20 bg-emerald-500/5'}`}
                            title={user.is_active ? "Deactivate Account" : "Activate Account"}
                          >
                            {isPendingActions && selectedUser?.id === user.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : user.is_active ? (
                              <UserX className="w-3.5 h-3.5" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5" />
                            )}
                          </Button>

                          {/* Edit Details */}
                          <Button
                            size="icon"
                            variant="outline"
                            onClick={() => openEditModal(user)}
                            disabled={isPendingActions}
                            className="h-7.5 w-7.5 p-0 hover:text-accent-blue hover:bg-accent-blue/10 border-border-default/40"
                            title="Edit Account Details"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </Button>

                          {/* Delete Account */}
                          <Button
                            size="icon"
                            variant="outline"
                            onClick={() => openDeleteModal(user)}
                            disabled={isPendingActions}
                            className="h-7.5 w-7.5 p-0 hover:text-rose-400 hover:bg-rose-500/10 border-border-default/40"
                            title="Delete Account"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE USER DIALOG */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="border-border-default bg-bg-surface max-w-md w-full animate-in fade-in-50 zoom-in-95 duration-150">
          <DialogHeader>
            <DialogTitle className="text-text-primary text-base font-bold flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-accent-blue" />
              Create User Account
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              Add a new staff member or manager with role access configurations.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateUser} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="create-name" className="text-xs font-semibold text-text-secondary">Full Name</Label>
              <div className="relative">
                <User className="absolute left-3 top-3 w-4 h-4 text-text-secondary opacity-60" />
                <Input 
                  id="create-name"
                  placeholder="John Doe"
                  value={createForm.name}
                  onChange={(e) => setCreateForm({...createForm, name: e.target.value})}
                  className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="create-email" className="text-xs font-semibold text-text-secondary">Email Address</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 w-4 h-4 text-text-secondary opacity-60" />
                <Input 
                  id="create-email"
                  type="email"
                  placeholder="john@example.com"
                  value={createForm.email}
                  onChange={(e) => setCreateForm({...createForm, email: e.target.value})}
                  className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="create-password" className="text-xs font-semibold text-text-secondary">Password</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 w-4 h-4 text-text-secondary opacity-60" />
                <Input 
                  id="create-password"
                  type="password"
                  placeholder="•••••••• (min 6 characters)"
                  value={createForm.password}
                  onChange={(e) => setCreateForm({...createForm, password: e.target.value})}
                  className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="create-role" className="text-xs font-semibold text-text-secondary">Access Role</Label>
                <select
                  id="create-role"
                  value={createForm.role}
                  onChange={(e) => setCreateForm({...createForm, role: e.target.value as any})}
                  className="w-full h-10 rounded-md border border-border-default bg-bg-elevated text-xs text-text-primary px-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-blue"
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="create-status" className="text-xs font-semibold text-text-secondary">Account Status</Label>
                <select
                  id="create-status"
                  value={createForm.is_active ? 'active' : 'inactive'}
                  onChange={(e) => setCreateForm({...createForm, is_active: e.target.value === 'active'})}
                  className="w-full h-10 rounded-md border border-border-default bg-bg-elevated text-xs text-text-primary px-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-blue"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            <DialogFooter className="pt-3 border-t border-border-default/40 flex flex-row gap-2 justify-end">
              <Button 
                type="button" 
                variant="outline" 
                onClick={() => setIsCreateOpen(false)}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button 
                type="submit" 
                disabled={createUserMutation.isPending}
                className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold text-xs"
              >
                {createUserMutation.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Creating...
                  </>
                ) : (
                  'Create User'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* EDIT USER DIALOG */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="border-border-default bg-bg-surface max-w-md w-full animate-in fade-in-50 zoom-in-95 duration-150">
          <DialogHeader>
            <DialogTitle className="text-text-primary text-base font-bold flex items-center gap-2">
              <Edit className="w-5 h-5 text-accent-blue" />
              Edit User Settings
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs">
              Modify account attributes or change role permission profiles.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditUser} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-name" className="text-xs font-semibold text-text-secondary">Full Name</Label>
              <div className="relative">
                <User className="absolute left-3 top-3 w-4 h-4 text-text-secondary opacity-60" />
                <Input 
                  id="edit-name"
                  placeholder="John Doe"
                  value={editForm.name}
                  onChange={(e) => setEditForm({...editForm, name: e.target.value})}
                  className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-email" className="text-xs font-semibold text-text-secondary">Email Address</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 w-4 h-4 text-text-secondary opacity-60" />
                <Input 
                  id="edit-email"
                  type="email"
                  placeholder="john@example.com"
                  value={editForm.email}
                  onChange={(e) => setEditForm({...editForm, email: e.target.value})}
                  className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-password" className="text-xs font-semibold text-text-secondary">
                New Password <span className="text-[10px] text-text-secondary font-normal">(Leave blank to keep existing)</span>
              </Label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 w-4 h-4 text-text-secondary opacity-60" />
                <Input 
                  id="edit-password"
                  type="password"
                  placeholder="••••••••"
                  value={editForm.password}
                  onChange={(e) => setEditForm({...editForm, password: e.target.value})}
                  className="pl-10 bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 text-xs focus-visible:ring-accent-blue"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="edit-role" className="text-xs font-semibold text-text-secondary">Access Role</Label>
                <select
                  id="edit-role"
                  value={editForm.role}
                  onChange={(e) => setEditForm({...editForm, role: e.target.value as any})}
                  className="w-full h-10 rounded-md border border-border-default bg-bg-elevated text-xs text-text-primary px-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-blue"
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-status" className="text-xs font-semibold text-text-secondary">Account Status</Label>
                <select
                  id="edit-status"
                  value={editForm.is_active ? 'active' : 'inactive'}
                  onChange={(e) => setEditForm({...editForm, is_active: e.target.value === 'active'})}
                  className="w-full h-10 rounded-md border border-border-default bg-bg-elevated text-xs text-text-primary px-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-blue"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            <DialogFooter className="pt-3 border-t border-border-default/40 flex flex-row gap-2 justify-end">
              <Button 
                type="button" 
                variant="outline" 
                onClick={() => setIsEditOpen(false)}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button 
                type="submit" 
                disabled={updateUserMutation.isPending}
                className="bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold text-xs"
              >
                {updateUserMutation.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save Changes'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DELETE USER DIALOG */}
      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent className="border-border-default bg-bg-surface max-w-sm w-full animate-in fade-in-50 zoom-in-95 duration-150">
          <DialogHeader className="flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-full bg-rose-500/10 text-rose-400 flex items-center justify-center mb-3">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <DialogTitle className="text-text-primary text-base font-bold">
              Confirm Account Deletion
            </DialogTitle>
            <DialogDescription className="text-text-secondary text-xs mt-1">
              Are you absolutely sure you want to delete <span className="font-semibold text-text-primary">{selectedUser?.name}</span>? This action is permanent and cannot be undone.
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="mt-4 flex flex-row gap-2 w-full">
            <Button 
              type="button" 
              variant="outline" 
              onClick={() => setIsDeleteOpen(false)}
              className="flex-1 text-xs"
            >
              Cancel
            </Button>
            <Button 
              type="button" 
              onClick={handleDeleteUser}
              disabled={deleteUserMutation.isPending}
              className="bg-rose-500 hover:bg-rose-500/90 text-white font-bold flex-1 text-xs"
            >
              {deleteUserMutation.isPending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete Account'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

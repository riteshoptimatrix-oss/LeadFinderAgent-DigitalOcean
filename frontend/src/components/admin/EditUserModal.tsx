'use client';

import React from 'react';
import UserFormModal from './UserFormModal';
import type { AdminUserRecord } from './userMeta';

interface EditUserModalProps {
  user: AdminUserRecord | null;
  isOpen: boolean;
  isPlatformScope?: boolean;
  callerRole?: string;
  onClose: () => void;
  onSuccess: () => void;
}

export default function EditUserModal({
  user,
  isOpen,
  isPlatformScope = false,
  callerRole = 'ADMIN',
  onClose,
  onSuccess,
}: EditUserModalProps) {
  return (
    <UserFormModal
      mode="edit"
      user={user}
      isPlatformScope={isPlatformScope}
      callerRole={callerRole}
      isOpen={isOpen}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

'use client';

import React from 'react';
import UserFormModal from './UserFormModal';

interface CreateUserModalProps {
  isOpen: boolean;
  isPlatformScope?: boolean;
  callerRole?: string;
  onClose: () => void;
  onSuccess: () => void;
}

export default function CreateUserModal({
  isOpen,
  isPlatformScope = false,
  callerRole = 'ADMIN',
  onClose,
  onSuccess,
}: CreateUserModalProps) {
  return (
    <UserFormModal
      mode="create"
      isPlatformScope={isPlatformScope}
      callerRole={callerRole}
      isOpen={isOpen}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

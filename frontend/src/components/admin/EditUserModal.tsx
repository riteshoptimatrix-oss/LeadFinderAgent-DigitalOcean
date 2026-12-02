'use client';

import React from 'react';
import UserFormModal from './UserFormModal';
import type { AdminUserRecord } from './userMeta';

interface EditUserModalProps {
  user: AdminUserRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function EditUserModal({
  user,
  isOpen,
  onClose,
  onSuccess,
}: EditUserModalProps) {
  return (
    <UserFormModal
      mode="edit"
      user={user}
      isOpen={isOpen}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

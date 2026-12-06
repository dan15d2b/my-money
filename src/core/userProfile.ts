export type AuthProviderKind = 'password' | 'google' | 'local';

export interface UserProfile {
  uid: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  photoUrl: string | null;
  provider: AuthProviderKind;
  emailVerified: boolean;
  profileCompleted: boolean;
  updatedAt: string;
}

export function extractPhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 11);
}

/**
 * Formata telefone brasileiro: (DD) 9XXXX-XXXX ou (DD) XXXX-XXXX.
 */
export function formatBrazilianPhone(raw: string): string {
  const digits = extractPhoneDigits(raw);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  }
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

export function isValidEmail(raw: string): boolean {
  const trimmed = raw.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function isValidBrazilianPhone(raw: string): boolean {
  const digits = extractPhoneDigits(raw);
  return digits.length === 10 || digits.length === 11;
}

export function splitFullName(fullName: string | null | undefined): {
  firstName: string;
  lastName: string;
} {
  const clean = (fullName ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return { firstName: '', lastName: '' };
  const parts = clean.split(' ');
  const firstName = parts[0] ?? '';
  const lastName = parts.slice(1).join(' ');
  return { firstName, lastName };
}

export function validateProfileFields(input: {
  firstName: string;
  lastName: string;
  phone: string;
}): string | null {
  if (input.firstName.trim().length < 2) {
    return 'Informe seu nome (mínimo 2 letras).';
  }
  if (input.lastName.trim().length < 2) {
    return 'Informe seu sobrenome (mínimo 2 letras).';
  }
  if (!isValidBrazilianPhone(input.phone)) {
    return 'Informe um telefone válido com DDD (10 ou 11 dígitos).';
  }
  return null;
}

export function isUserProfileComplete(profile: UserProfile | null): boolean {
  if (!profile) return false;
  return (
    profile.profileCompleted &&
    profile.firstName.trim().length >= 2 &&
    profile.lastName.trim().length >= 2 &&
    isValidBrazilianPhone(profile.phone)
  );
}

export function getUserInitials(profile: Pick<UserProfile, 'firstName' | 'lastName'> | null): string {
  if (!profile) return 'WM';
  const a = profile.firstName.trim().charAt(0).toUpperCase();
  const b = profile.lastName.trim().charAt(0).toUpperCase();
  return (a + b) || 'WM';
}

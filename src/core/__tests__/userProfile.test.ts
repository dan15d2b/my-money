import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES } from '../../database/defaultCategories';
import {
  formatBrazilianPhone,
  getUserInitials,
  isUserProfileComplete,
  isValidBrazilianPhone,
  isValidEmail,
  splitFullName,
  validateProfileFields,
  type UserProfile,
} from '../userProfile';

describe('userProfile.ts & defaultCategories.ts — Cadastro de Usuário e 10 Categorias Padrão', () => {
  it('possui exatamente 10 categorias padrão incluindo Outros', () => {
    expect(DEFAULT_CATEGORIES).toHaveLength(10);
    const names = DEFAULT_CATEGORIES.map((c) => c.name);
    expect(names).toContain('Alimentação');
    expect(names).toContain('Combustível & Transp.');
    expect(names).toContain('Outros');
  });

  it('formata e valida telefone brasileiro, e-mail e campos obrigatórios de perfil', () => {
    expect(formatBrazilianPhone('11987654321')).toBe('(11) 98765-4321');
    expect(formatBrazilianPhone('1132145678')).toBe('(11) 3214-5678');
    expect(isValidBrazilianPhone('(11) 98765-4321')).toBe(true);
    expect(isValidBrazilianPhone('11987')).toBe(false);
    expect(isValidEmail('cliente@gmail.com')).toBe(true);
    expect(isValidEmail('invalido@')).toBe(false);

    expect(
      validateProfileFields({
        firstName: 'Lucas',
        lastName: 'Brito',
        phone: '(11) 98765-4321',
      }),
    ).toBeNull();

    expect(
      validateProfileFields({
        firstName: 'L',
        lastName: 'Brito',
        phone: '(11) 98765-4321',
      }),
    ).toBeTruthy();
  });

  it('exige confirmação de nome, sobrenome e telefone mesmo após login com Google', () => {
    expect(splitFullName('Maria Clara Silva')).toEqual({
      firstName: 'Maria',
      lastName: 'Clara Silva',
    });

    const incompleteGoogleUser: UserProfile = {
      uid: 'uid_google_1',
      firstName: 'Maria',
      lastName: 'Silva',
      phone: '',
      email: 'maria@gmail.com',
      photoUrl: null,
      provider: 'google',
      emailVerified: true,
      profileCompleted: false,
      updatedAt: '2026-12-05T00:00:00.000Z',
    };

    expect(isUserProfileComplete(incompleteGoogleUser)).toBe(false);

    const completed: UserProfile = {
      ...incompleteGoogleUser,
      phone: '(11) 99999-8888',
      profileCompleted: true,
    };
    expect(isUserProfileComplete(completed)).toBe(true);
    expect(getUserInitials(completed)).toBe('MS');
  });
});

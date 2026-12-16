import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  formatBrazilianPhone,
  isUserProfileComplete,
  isValidEmail,
  splitFullName,
  validateProfileFields,
  type UserProfile,
} from '../core/userProfile';
import { getSetting, setSetting } from '../database/repositories';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  getFirebaseAuth,
  getFirebaseDb,
  isFirebaseAuthConfigured,
  mapFirebaseErrorToPtBr,
} from '../services/firebase';
import { useDatabase } from './DatabaseContext';

const ACTIVE_PROFILE_KEY = 'user_profile_active_v1';

function uidProfileKey(uid: string): string {
  return `user_profile_uid_${uid}`;
}

function readLocalStorageProfile(uid: string): UserProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(uidProfileKey(uid));
    return parseProfileJson(raw);
  } catch {
    return null;
  }
}

function writeLocalStorageProfile(profile: UserProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(uidProfileKey(profile.uid), JSON.stringify(profile));
  } catch {
    // Ignora storage indisponível (ex.: aba privada restrita)
  }
}

async function saveProfileToCloud(next: UserProfile): Promise<void> {
  if (!isUserProfileComplete(next) || !next.uid || next.uid === 'local_profile') {
    return;
  }
  const firestore = getFirebaseDb();
  if (!firestore) return;
  try {
    await setDoc(
      doc(firestore, 'users', next.uid),
      {
        email: next.email,
        firstName: next.firstName,
        lastName: next.lastName,
        phone: next.phone,
        updatedAt: next.updatedAt,
      },
      { merge: true },
    );
  } catch {
    // Offline ou erro transitório: será reenviado na próxima sincronização
  }
}

export interface SignUpEmailInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  password: string;
}

export interface ProfileUpdateInput {
  firstName: string;
  lastName: string;
  phone: string;
}

interface AuthContextValue {
  isLoading: boolean;
  isFirebaseConfigured: boolean;
  profile: UserProfile | null;
  isAuthenticated: boolean;
  needsEmailVerification: boolean;
  needsProfileCompletion: boolean;
  signUpWithEmail: (input: SignUpEmailInput) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  completeOrUpdateProfile: (input: ProfileUpdateInput) => Promise<void>;
  checkEmailVerified: () => Promise<boolean>;
  resendVerificationEmail: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  saveLocalProfile: (input: {
    firstName: string;
    lastName: string;
    phone: string;
    email: string;
  }) => Promise<void>;
  signOutAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function parseProfileJson(raw: string | null): UserProfile | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as UserProfile;
    if (parsed && typeof parsed.uid === 'string') {
      return parsed;
    }
  } catch {
    // Ignora JSON corrompido
  }
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { db, isReady } = useDatabase();
  const isFirebaseConfigured = useMemo(() => isFirebaseAuthConfigured(), []);

  const [isLoading, setIsLoading] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const persistProfile = useCallback(
    async (next: UserProfile | null) => {
      setProfile(next);
      if (next && isUserProfileComplete(next)) {
        writeLocalStorageProfile(next);
      }
      if (!isReady) return;
      if (next) {
        const serialized = JSON.stringify(next);
        await setSetting(db, ACTIVE_PROFILE_KEY, serialized);
        await setSetting(db, uidProfileKey(next.uid), serialized);
      } else {
        await setSetting(db, ACTIVE_PROFILE_KEY, '');
      }
    },
    [db, isReady],
  );

  // Hidrata sessão local ou Firebase Auth
  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    if (!isFirebaseConfigured) {
      getSetting(db, ACTIVE_PROFILE_KEY).then((raw) => {
        if (cancelled) return;
        setProfile(parseProfileJson(raw));
        setIsLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      setIsLoading(false);
      return;
    }

    let unsub: (() => void) | null = null;

    // Aguarda eventual retorno de signInWithRedirect (usado no PWA do iPhone)
    // antes de concluir a hidratação da sessão.
    getRedirectResult(auth)
      .catch(() => {
        // Ignora ausência de redirect pendente
      })
      .finally(() => {
        if (cancelled) return;
        unsub = onAuthStateChanged(auth, async (fbUser) => {
          if (cancelled) return;
          setFirebaseUser(fbUser);

          if (!fbUser) {
            setProfile(null);
            setIsLoading(false);
            return;
          }

          const rawSaved = await getSetting(db, uidProfileKey(fbUser.uid));
          if (cancelled) return;

          const dbSaved = parseProfileJson(rawSaved);
          const lsSaved = readLocalStorageProfile(fbUser.uid);
          const saved = isUserProfileComplete(dbSaved)
            ? dbSaved
            : isUserProfileComplete(lsSaved)
              ? lsSaved
              : (dbSaved ?? lsSaved);
          const hasCompleteLocal = isUserProfileComplete(saved);
          const isGoogle = fbUser.providerData.some(
            (p) => p.providerId === 'google.com',
          );
          const nameParts = splitFullName(fbUser.displayName);

          // Se este dispositivo ainda não tem o perfil completo, tenta restaurar da nuvem (Firestore)
          let cloudProfile: {
            firstName?: string;
            lastName?: string;
            phone?: string;
          } | null = null;
          let needsUserDocBackfill = false;
          if (!hasCompleteLocal) {
            try {
              const firestore = getFirebaseDb();
              if (firestore) {
                const snap = await getDoc(doc(firestore, 'users', fbUser.uid));
                if (snap.exists()) {
                  const data = snap.data() as {
                    firstName?: string;
                    lastName?: string;
                    phone?: string;
                  };
                  if (data.firstName && data.lastName && data.phone) {
                    cloudProfile = data;
                  }
                }
                // Fallback: busca também em users/{uid}/sync/core caso o doc raiz não tenha o telefone
                if (!cloudProfile) {
                  const coreSnap = await getDoc(
                    doc(firestore, 'users', fbUser.uid, 'sync', 'core'),
                  );
                  if (coreSnap.exists()) {
                    const coreData = coreSnap.data() as {
                      profile?: {
                        firstName?: string;
                        lastName?: string;
                        phone?: string;
                      };
                    };
                    const p = coreData.profile;
                    if (p?.firstName && p?.lastName && p?.phone) {
                      cloudProfile = p;
                      needsUserDocBackfill = true;
                    }
                  }
                }
              }
            } catch {
              // Sem rede ou Firestore indisponível: segue com estado local
            }
          }
          if (cancelled) return;

          const merged: UserProfile = {
            uid: fbUser.uid,
            firstName:
              saved?.firstName || cloudProfile?.firstName || nameParts.firstName,
            lastName:
              saved?.lastName || cloudProfile?.lastName || nameParts.lastName,
            phone:
              saved?.phone ||
              cloudProfile?.phone ||
              formatBrazilianPhone(fbUser.phoneNumber ?? ''),
            email: fbUser.email || saved?.email || '',
            photoUrl: fbUser.photoURL || saved?.photoUrl || null,
            provider: isGoogle ? 'google' : 'password',
            emailVerified: isGoogle ? true : fbUser.emailVerified,
            // Se já foi confirmado localmente ou restaurado da nuvem, não pede novamente
            profileCompleted: Boolean(hasCompleteLocal || cloudProfile),
            updatedAt: saved?.updatedAt ?? new Date().toISOString(),
          };

          if (isUserProfileComplete(merged)) {
            writeLocalStorageProfile(merged);
            if (!isUserProfileComplete(dbSaved)) {
              const serialized = JSON.stringify(merged);
              await setSetting(db, ACTIVE_PROFILE_KEY, serialized);
              await setSetting(db, uidProfileKey(fbUser.uid), serialized);
            }
            if (needsUserDocBackfill || hasCompleteLocal) {
              void saveProfileToCloud(merged);
            }
          }

          setProfile(merged);
          setIsLoading(false);
        });
      });

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [db, isReady, isFirebaseConfigured]);

  const signUpWithEmail = useCallback(
    async (input: SignUpEmailInput) => {
      const profileErr = validateProfileFields(input);
      if (profileErr) throw new Error(profileErr);
      if (!isValidEmail(input.email)) {
        throw new Error('Informe um endereço de e-mail válido.');
      }
      if (input.password.length < 6) {
        throw new Error('A senha precisa ter pelo menos 6 caracteres.');
      }

      const auth = getFirebaseAuth();
      if (!auth) {
        throw new Error(
          'Firebase ainda não configurado no .env. Configure suas chaves ou use o cadastro local.',
        );
      }

      try {
        const cred = await createUserWithEmailAndPassword(
          auth,
          input.email.trim(),
          input.password,
        );
        const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`;
        await updateProfile(cred.user, { displayName: fullName });
        await sendEmailVerification(cred.user);

        const nextProfile: UserProfile = {
          uid: cred.user.uid,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          phone: formatBrazilianPhone(input.phone),
          email: input.email.trim(),
          photoUrl: cred.user.photoURL,
          provider: 'password',
          emailVerified: cred.user.emailVerified,
          profileCompleted: true,
          updatedAt: new Date().toISOString(),
        };

        await persistProfile(nextProfile);
        await saveProfileToCloud(nextProfile);
      } catch (err: unknown) {
        throw new Error(mapFirebaseErrorToPtBr(err));
      }
    },
    [persistProfile],
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      if (!isValidEmail(email)) {
        throw new Error('Informe um endereço de e-mail válido.');
      }
      if (!password) {
        throw new Error('Informe sua senha.');
      }
      const auth = getFirebaseAuth();
      if (!auth) {
        throw new Error('Firebase ainda não configurado no .env.');
      }
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } catch (err: unknown) {
        throw new Error(mapFirebaseErrorToPtBr(err));
      }
    },
    [],
  );

  const signInWithGoogle = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) {
      throw new Error(
        'Firebase ainda não configurado no .env para login com Google.',
      );
    }

    // 1. Android / iOS nativo (Capacitor): usa seletor nativo de contas do Google
    // com skipNativeAuth + useCredentialManager: false para evitar conflito de nonce
    // ao autenticar o Firebase JS SDK (Auth + Firestore) via signInWithCredential.
    if (Capacitor.isNativePlatform()) {
      try {
        let result;
        try {
          result = await FirebaseAuthentication.signInWithGoogle({
            useCredentialManager: false,
          });
        } catch (firstErr: unknown) {
          const msg =
            firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
          if (msg.includes('cancel')) {
            throw firstErr;
          }
          result = await FirebaseAuthentication.signInWithGoogle({
            useCredentialManager: true,
          });
        }
        const idToken = result.credential?.idToken;
        if (!idToken) {
          throw new Error(
            'Não foi possível obter a credencial do Google no aparelho. Tente novamente ou entre com e-mail e senha.',
          );
        }
        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
        return;
      } catch (err: unknown) {
        throw new Error(mapFirebaseErrorToPtBr(err));
      }
    }

    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    // 2. iPhone / iPad em modo Tela de Início (PWA standalone) na mesma origem do authDomain
    // (what-money-b3e41.firebaseapp.com): usa redirect same-origin.
    // Em outros domínios (ex.: .web.app ou desktop), usa popup para evitar erro de redirect_uri.
    const isIosStandalone =
      typeof window !== 'undefined' &&
      /iPad|iPhone|iPod/.test(window.navigator.userAgent) &&
      ((window.navigator as { standalone?: boolean }).standalone === true ||
        window.matchMedia('(display-mode: standalone)').matches);
    const isSameOriginAsAuthDomain =
      typeof window !== 'undefined' &&
      Boolean(auth.config.authDomain) &&
      window.location.hostname === auth.config.authDomain;

    if (isIosStandalone && isSameOriginAsAuthDomain) {
      await signInWithRedirect(auth, provider);
      return;
    }

    try {
      await signInWithPopup(auth, provider);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      if (
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        isSameOriginAsAuthDomain
      ) {
        await signInWithRedirect(auth, provider);
        return;
      }
      throw new Error(mapFirebaseErrorToPtBr(err));
    }
  }, []);

  const completeOrUpdateProfile = useCallback(
    async (input: ProfileUpdateInput) => {
      const err = validateProfileFields(input);
      if (err) throw new Error(err);

      const firstName = input.firstName.trim();
      const lastName = input.lastName.trim();
      const phone = formatBrazilianPhone(input.phone);

      const auth = getFirebaseAuth();
      if (auth?.currentUser) {
        await updateProfile(auth.currentUser, {
          displayName: `${firstName} ${lastName}`,
        });
      }

      const base = profile;
      const next: UserProfile = {
        uid: base?.uid ?? auth?.currentUser?.uid ?? 'local_user',
        firstName,
        lastName,
        phone,
        email: base?.email ?? auth?.currentUser?.email ?? '',
        photoUrl: base?.photoUrl ?? auth?.currentUser?.photoURL ?? null,
        provider: base?.provider ?? 'local',
        emailVerified: base?.emailVerified ?? true,
        profileCompleted: true,
        updatedAt: new Date().toISOString(),
      };

      await persistProfile(next);
      await saveProfileToCloud(next);
    },
    [profile, persistProfile],
  );

  const checkEmailVerified = useCallback(async (): Promise<boolean> => {
    const auth = getFirebaseAuth();
    if (!auth?.currentUser) return false;
    try {
      await auth.currentUser.reload();
      const verified = auth.currentUser.emailVerified;
      if (verified && profile) {
        await persistProfile({
          ...profile,
          emailVerified: true,
          updatedAt: new Date().toISOString(),
        });
      }
      return verified;
    } catch (err: unknown) {
      throw new Error(mapFirebaseErrorToPtBr(err));
    }
  }, [profile, persistProfile]);

  const resendVerificationEmail = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth?.currentUser) {
      throw new Error('Sessão expirada. Entre novamente.');
    }
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err: unknown) {
      throw new Error(mapFirebaseErrorToPtBr(err));
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    if (!isValidEmail(email)) {
      throw new Error('Informe um endereço de e-mail válido para recuperar a senha.');
    }
    const auth = getFirebaseAuth();
    if (!auth) {
      throw new Error('Firebase ainda não configurado no .env.');
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err: unknown) {
      throw new Error(mapFirebaseErrorToPtBr(err));
    }
  }, []);

  const saveLocalProfile = useCallback(
    async (input: {
      firstName: string;
      lastName: string;
      phone: string;
      email: string;
    }) => {
      const profileErr = validateProfileFields(input);
      if (profileErr) throw new Error(profileErr);
      if (!isValidEmail(input.email)) {
        throw new Error('Informe um endereço de e-mail válido.');
      }

      const next: UserProfile = {
        uid: 'local_profile',
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        phone: formatBrazilianPhone(input.phone),
        email: input.email.trim(),
        photoUrl: null,
        provider: 'local',
        emailVerified: true,
        profileCompleted: true,
        updatedAt: new Date().toISOString(),
      };
      await persistProfile(next);
    },
    [persistProfile],
  );

  const signOutAccount = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (Capacitor.isNativePlatform()) {
      await FirebaseAuthentication.signOut().catch(() => undefined);
    }
    if (auth?.currentUser) {
      await signOut(auth);
    }
    await persistProfile(null);
  }, [persistProfile]);

  const isAuthenticated = isFirebaseConfigured
    ? Boolean(firebaseUser)
    : Boolean(profile);

  const needsEmailVerification = Boolean(
    isFirebaseConfigured &&
      firebaseUser &&
      profile?.provider === 'password' &&
      !profile.emailVerified,
  );

  const needsProfileCompletion = Boolean(
    isAuthenticated &&
      !needsEmailVerification &&
      !isUserProfileComplete(profile),
  );

  return (
    <AuthContext.Provider
      value={{
        isLoading,
        isFirebaseConfigured,
        profile,
        isAuthenticated,
        needsEmailVerification,
        needsProfileCompletion,
        signUpWithEmail,
        signInWithEmail,
        signInWithGoogle,
        completeOrUpdateProfile,
        checkEmailVerified,
        resendVerificationEmail,
        sendPasswordReset,
        saveLocalProfile,
        signOutAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider');
  }
  return ctx;
}

import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

interface FirebaseEnvConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

function readFirebaseConfig(): FirebaseEnvConfig | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() ?? '';
  let authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim() ?? '';

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  // No Firebase Hosting (.web.app / .firebaseapp.com), usa o próprio domínio (same-origin)
  // para evitar bloqueio de cookies terceiros / ITP no Safari e PWA do iPhone.
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === `${projectId}.web.app` || host === `${projectId}.firebaseapp.com`) {
      authDomain = host;
    }
  }

  return { apiKey, authDomain, projectId, appId };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedFirestore: Firestore | null = null;

export function isFirebaseAuthConfigured(): boolean {
  return readFirebaseConfig() !== null;
}

function getOrCreateFirebaseApp(): FirebaseApp | null {
  if (cachedApp) return cachedApp;
  const cfg = readFirebaseConfig();
  if (!cfg) return null;
  cachedApp = getApps()[0] ?? initializeApp(cfg);
  return cachedApp;
}

export function getFirebaseAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;

  const app = getOrCreateFirebaseApp();
  if (!app) return null;

  cachedAuth = getAuth(app);
  cachedAuth.languageCode = 'pt-BR';
  return cachedAuth;
}

export function getFirebaseDb(): Firestore | null {
  if (cachedFirestore) return cachedFirestore;

  const app = getOrCreateFirebaseApp();
  if (!app) return null;

  cachedFirestore = getFirestore(app);
  return cachedFirestore;
}

export function mapFirebaseErrorToPtBr(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.';
    case 'auth/invalid-email':
      return 'O endereço de e-mail informado não é válido.';
    case 'auth/weak-password':
      return 'A senha precisa ter pelo menos 6 caracteres.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos. Verifique e tente novamente.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.';
    case 'auth/popup-closed-by-user':
      return 'Login com Google cancelado antes de concluir.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela do Google. Permita popups e tente novamente.';
    case 'auth/unauthorized-domain':
      return 'Domínio ainda não autorizado no Firebase Console (Authentication -> Settings -> Authorized domains).';
    case 'auth/network-request-failed':
      return 'Sem conexão com a internet. Verifique sua rede e tente novamente.';
    default:
      return err instanceof Error && err.message
        ? err.message
        : 'Não foi possível concluir a autenticação. Tente novamente.';
  }
}

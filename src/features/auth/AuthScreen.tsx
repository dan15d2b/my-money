import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatBrazilianPhone } from '../../core/userProfile';

type AuthMode = 'signup' | 'login' | 'reset';

function GoogleLogoSvg() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.19 7.19 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76z"
      />
    </svg>
  );
}

export function AuthScreen() {
  const {
    isFirebaseConfigured,
    profile,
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
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>('signup');
  const [firstName, setFirstName] = useState(profile?.firstName ?? '');
  const [lastName, setLastName] = useState(profile?.lastName ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [email, setEmail] = useState(profile?.email ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (needsProfileCompletion && profile) {
      setFirstName(profile.firstName);
      setLastName(profile.lastName);
      setPhone(profile.phone);
      setEmail(profile.email);
    }
  }, [needsProfileCompletion, profile]);

  const clearFeedback = () => {
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const handleSubmitSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy('submit');
    try {
      if (isFirebaseConfigured) {
        await signUpWithEmail({ firstName, lastName, phone, email, password });
      } else {
        await saveLocalProfile({ firstName, lastName, phone, email });
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível criar sua conta.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy('submit');
    try {
      await signInWithEmail(email, password);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível entrar.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSubmitReset = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy('reset');
    try {
      await sendPasswordReset(email);
      setInfoMsg(
        'Link de recuperação enviado para o seu e-mail. Confira também a pasta de spam.',
      );
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar o e-mail de recuperação.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleGoogleSignIn = async () => {
    clearFeedback();
    setBusy('google');
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível entrar com o Google.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy('profile');
    try {
      await completeOrUpdateProfile({ firstName, lastName, phone });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível salvar seus dados.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleCheckVerified = async () => {
    clearFeedback();
    setBusy('verify');
    try {
      const ok = await checkEmailVerified();
      if (!ok) {
        setErrorMsg(
          'Ainda não identificamos a confirmação. Abra o link enviado no seu e-mail e tente novamente.',
        );
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao verificar confirmação.',
      );
    } finally {
      setBusy(null);
    }
  };

  const handleResendVerification = async () => {
    clearFeedback();
    setBusy('resend');
    try {
      await resendVerificationEmail();
      setInfoMsg('Novo e-mail de confirmação enviado.');
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao reenviar e-mail.',
      );
    } finally {
      setBusy(null);
    }
  };

  const headline = needsEmailVerification
    ? 'Confirme seu e-mail'
    : needsProfileCompletion
      ? 'Como podemos te chamar?'
      : mode === 'login'
        ? 'Bem-vindo de volta'
        : mode === 'reset'
          ? 'Recuperar senha'
          : 'Crie sua conta';

  const subtitle = needsEmailVerification
    ? `Enviamos um link para ${profile?.email ?? 'seu e-mail'}.`
    : needsProfileCompletion
      ? `Conectado como ${profile?.email ?? ''}. Confirme seus dados para continuar.`
      : mode === 'login'
        ? 'Entre para acessar suas finanças no My Money.'
        : mode === 'reset'
          ? 'Enviaremos um link para você escolher uma nova senha.'
          : 'Comece a organizar seu dinheiro de verdade.';

  return (
    <div
      className="flex min-h-dvh w-full items-center justify-center sm:py-4"
      style={{ backgroundColor: 'var(--color-bg-outer)' }}
    >
      <div
        className="flex min-h-dvh w-full max-w-[430px] flex-col justify-between overflow-y-auto px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:min-h-[820px] sm:rounded-[32px] sm:border"
        style={{
          backgroundColor: 'var(--color-bg-app)',
          borderColor: 'var(--color-border-strong)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.36)',
        }}
      >
        {/* Marca + Título Editorial Alinhado à Esquerda */}
        <div>
          <div className="flex items-center gap-3">
            <img
              src="/icon-192.png"
              alt="My Money"
              width={44}
              height={44}
              className="h-11 w-11 rounded-2xl shadow-sm"
            />
            <span className="text-base font-bold tracking-tight text-ink">
              My Money
            </span>
          </div>

          <h1 className="mt-7 text-[26px] font-bold leading-tight tracking-tight text-ink">
            {headline}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">{subtitle}</p>
        </div>

        {/* Corpo Principal — Limpo, sem caixas dentro de caixas */}
        <div className="my-7 flex flex-col gap-5">
          {needsEmailVerification ? (
            <div className="flex flex-col gap-3.5">
              <div
                className="flex items-center gap-3.5 rounded-3xl p-4"
                style={{ backgroundColor: 'var(--color-bg-surface)' }}
              >
                <span
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                  style={{
                    backgroundColor: 'var(--color-brand-soft)',
                    color: 'var(--color-brand)',
                  }}
                >
                  <MailCheck className="h-6 w-6" aria-hidden="true" />
                </span>
                <p className="text-xs leading-relaxed text-muted">
                  Abra a mensagem enviada pelo <strong className="text-ink">My Money</strong>,
                  toque no link de confirmação e depois volte aqui.
                </p>
              </div>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleCheckVerified()}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--color-brand)',
                  color: 'var(--color-text-on-brand)',
                }}
              >
                {busy === 'verify' ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Já confirmei meu e-mail</span>
              </button>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleResendVerification()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-xs font-semibold text-ink transition-transform active:scale-[0.97] disabled:opacity-50"
                style={{ backgroundColor: 'var(--color-bg-surface)' }}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busy === 'resend' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Reenviar e-mail</span>
              </button>

              <button
                type="button"
                onClick={() => void signOutAccount()}
                className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Usar outro e-mail</span>
              </button>
            </div>
          ) : needsProfileCompletion ? (
            <form
              onSubmit={(e) => void handleCompleteProfile(e)}
              className="flex flex-col gap-3.5"
            >
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted">Nome</span>
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Ex.: Daniel"
                    className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted">
                    Sobrenome
                  </span>
                  <input
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Ex.: Brito"
                    className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted">Telefone</span>
                <input
                  type="tel"
                  required
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => setPhone(formatBrazilianPhone(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={busy !== null}
                className="mt-2 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--color-brand)',
                  color: 'var(--color-text-on-brand)',
                }}
              >
                {busy === 'profile' && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>Continuar</span>
              </button>

              <button
                type="button"
                onClick={() => void signOutAccount()}
                className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-muted"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Trocar conta</span>
              </button>
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              {isFirebaseConfigured && mode !== 'reset' && (
                <>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleGoogleSignIn()}
                    className="flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-full px-5 text-sm font-semibold transition-transform active:scale-[0.97] disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      color: 'var(--color-text-primary)',
                      boxShadow: 'var(--shadow-card)',
                    }}
                  >
                    {busy === 'google' ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <GoogleLogoSvg />
                    )}
                    <span>Continuar com Google</span>
                  </button>

                  <div className="flex items-center gap-3 text-xs text-muted">
                    <span
                      className="h-px flex-1"
                      style={{ backgroundColor: 'var(--color-border-strong)' }}
                    />
                    <span>ou</span>
                    <span
                      className="h-px flex-1"
                      style={{ backgroundColor: 'var(--color-border-strong)' }}
                    />
                  </div>
                </>
              )}

              {mode === 'signup' && (
                <form
                  onSubmit={(e) => void handleSubmitSignUp(e)}
                  className="flex flex-col gap-3.5"
                >
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-muted">
                        Nome
                      </span>
                      <input
                        type="text"
                        required
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        placeholder="Seu nome"
                        className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                      />
                    </label>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-muted">
                        Sobrenome
                      </span>
                      <input
                        type="text"
                        required
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        placeholder="Sobrenome"
                        className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted">
                      Telefone
                    </span>
                    <input
                      type="tel"
                      required
                      inputMode="tel"
                      value={phone}
                      onChange={(e) =>
                        setPhone(formatBrazilianPhone(e.target.value))
                      }
                      placeholder="(11) 99999-9999"
                      className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted">
                      E-mail
                    </span>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nome@email.com"
                      className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                    />
                  </label>

                  {isFirebaseConfigured && (
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-medium text-muted">
                        Senha
                      </span>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Mínimo 6 caracteres"
                          className="field-fintech min-h-12 w-full rounded-2xl pr-12 pl-3.5 text-sm text-ink outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={
                            showPassword ? 'Ocultar senha' : 'Ver senha'
                          }
                          className="absolute top-0 right-0 flex h-12 w-12 items-center justify-center text-muted"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </label>
                  )}

                  <button
                    type="submit"
                    disabled={busy !== null}
                    className="mt-2 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--color-brand)',
                      color: 'var(--color-text-on-brand)',
                    }}
                  >
                    {busy === 'submit' && (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    <span>Criar conta</span>
                  </button>
                </form>
              )}

              {mode === 'login' && isFirebaseConfigured && (
                <form
                  onSubmit={(e) => void handleSubmitLogin(e)}
                  className="flex flex-col gap-3.5"
                >
                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted">
                      E-mail
                    </span>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nome@email.com"
                      className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted">
                      Senha
                    </span>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Sua senha"
                        className="field-fintech min-h-12 w-full rounded-2xl pr-12 pl-3.5 text-sm text-ink outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={
                          showPassword ? 'Ocultar senha' : 'Ver senha'
                        }
                        className="absolute top-0 right-0 flex h-12 w-12 items-center justify-center text-muted"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setMode('reset');
                    }}
                    className="self-end text-xs font-semibold"
                    style={{ color: 'var(--color-brand)' }}
                  >
                    Esqueci minha senha
                  </button>

                  <button
                    type="submit"
                    disabled={busy !== null}
                    className="mt-1 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--color-brand)',
                      color: 'var(--color-text-on-brand)',
                    }}
                  >
                    {busy === 'submit' && (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    <span>Entrar</span>
                  </button>
                </form>
              )}

              {mode === 'reset' && isFirebaseConfigured && (
                <form
                  onSubmit={(e) => void handleSubmitReset(e)}
                  className="flex flex-col gap-3.5"
                >
                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted">
                      E-mail da conta
                    </span>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nome@email.com"
                      className="field-fintech min-h-12 rounded-2xl px-3.5 text-sm text-ink outline-none"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={busy !== null}
                    className="mt-1 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--color-brand)',
                      color: 'var(--color-text-on-brand)',
                    }}
                  >
                    {busy === 'reset' && (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    <span>Enviar link</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setMode('login');
                    }}
                    className="text-xs font-semibold text-muted"
                  >
                    Voltar para o login
                  </button>
                </form>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              className="rounded-2xl px-4 py-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--color-negative-soft)',
                color: 'var(--color-negative)',
              }}
            >
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div
              className="rounded-2xl px-4 py-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--color-positive-soft)',
                color: 'var(--color-positive)',
              }}
            >
              {infoMsg}
            </div>
          )}
        </div>

        {/* Rodapé limpo com troca entre Criar conta / Entrar */}
        <div className="text-center">
          {!needsEmailVerification &&
            !needsProfileCompletion &&
            isFirebaseConfigured &&
            mode !== 'reset' && (
              <p className="text-xs text-muted">
                {mode === 'signup' ? 'Já tem conta?' : 'Ainda não tem conta?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode(mode === 'signup' ? 'login' : 'signup');
                  }}
                  className="font-bold"
                  style={{ color: 'var(--color-brand)' }}
                >
                  {mode === 'signup' ? 'Entrar' : 'Criar conta'}
                </button>
              </p>
            )}
        </div>
      </div>
    </div>
  );
}

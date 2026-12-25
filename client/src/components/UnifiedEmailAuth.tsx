import { useState } from 'react';
import { useSignIn, useSignUp } from '@clerk/react';

type AuthFlow = 'signin' | 'signup';

type ClerkLikeError = {
  code?: string;
  longMessage?: string;
  message?: string;
  errors?: { code?: string; longMessage?: string; message?: string }[];
  cause?: unknown;
};

function getErrorCodes(err: unknown): string[] {
  if (!err || typeof err !== 'object') return [];
  const e = err as ClerkLikeError;
  const codes: string[] = [];
  if (Array.isArray(e.errors)) {
    for (const item of e.errors) {
      if (item?.code) codes.push(item.code);
    }
  }
  if (e.code) codes.push(e.code);
  if (e.cause && typeof e.cause === 'object') {
    codes.push(...getErrorCodes(e.cause));
  }
  return codes;
}

const POLISH_ERROR_BY_CODE: Record<string, string> = {
  form_code_incorrect: 'Nieprawidłowy kod. Sprawdź wiadomość e-mail i spróbuj ponownie.',
  verification_expired: 'Kod wygasł. Wyślij nowy kod na swój adres e-mail.',
  verification_failed: 'Zbyt wiele błędnych prób. Wyślij nowy kod na e-mail.',
  form_param_format_invalid: 'Podaj poprawny adres e-mail.',
  too_many_requests: 'Zbyt wiele prób. Poczekaj chwilę i spróbuj ponownie.',
  captcha_invalid: 'Nie udało się przejść weryfikacji anty-bot. Odśwież stronę i spróbuj ponownie.',
  captcha_missing_token: 'Poczekaj chwilę na załadowanie weryfikacji i spróbuj ponownie.',
};

function getErrorMessage(err: unknown, fallback: string): string {
  const codes = getErrorCodes(err);
  for (const code of codes) {
    if (POLISH_ERROR_BY_CODE[code]) return POLISH_ERROR_BY_CODE[code];
  }
  if (!err || typeof err !== 'object') return fallback;
  const e = err as ClerkLikeError;
  return (
    e.errors?.[0]?.longMessage ??
    e.errors?.[0]?.message ??
    e.longMessage ??
    e.message ??
    fallback
  );
}

interface UnifiedEmailAuthFormProps {
  onSuccess?: () => void;
}

export function UnifiedEmailAuthForm({ onSuccess }: UnifiedEmailAuthFormProps) {
  const { signIn, fetchStatus: signInStatus } = useSignIn();
  const { signUp, fetchStatus: signUpStatus } = useSignUp();

  const [step, setStep] = useState<'email' | 'code'>('email');
  const [flow, setFlow] = useState<AuthFlow>('signin');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLoading = busy || signInStatus === 'fetching' || signUpStatus === 'fetching';

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = email.trim().toLowerCase();
    if (!normalized || !normalized.includes('@')) {
      setError('Podaj poprawny adres e-mail.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      // 1. Try signing in an existing account first
      const signInRes = await signIn.emailCode.sendCode({ emailAddress: normalized });
      if (!signInRes.error) {
        setFlow('signin');
        setStep('code');
        return;
      }

      const errCodes = getErrorCodes(signInRes.error);
      const isNotFound =
        errCodes.includes('form_identifier_not_found') ||
        errCodes.includes('identifier_not_found') ||
        /couldn't find your account/i.test(getErrorMessage(signInRes.error, ''));

      if (!isNotFound) {
        setError(getErrorMessage(signInRes.error, 'Nie udało się wysłać kodu. Spróbuj ponownie.'));
        return;
      }

      // 2. Account doesn't exist yet — automatically create it and send verification code
      const createRes = await signUp.create({ emailAddress: normalized });
      if (createRes.error) {
        setError(getErrorMessage(createRes.error, 'Nie udało się utworzyć konta. Spróbuj ponownie.'));
        return;
      }

      const sendRes = await signUp.verifications.sendEmailCode();
      if (sendRes.error) {
        setError(getErrorMessage(sendRes.error, 'Nie udało się wysłać kodu weryfikacyjnego.'));
        return;
      }

      setFlow('signup');
      setStep('code');
    } catch (err) {
      setError(getErrorMessage(err, 'Wystąpił błąd podczas logowania. Spróbuj ponownie.'));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setError('Wpisz 6-cyfrowy kod z wiadomości e-mail.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      if (flow === 'signin') {
        const verifyRes = await signIn.emailCode.verifyCode({ code: trimmed });
        if (verifyRes.error) {
          setError(getErrorMessage(verifyRes.error, 'Nieprawidłowy lub wygasły kod.'));
          return;
        }
        const finRes = await signIn.finalize();
        if (finRes.error) {
          setError(getErrorMessage(finRes.error, 'Nie udało się dokończyć logowania.'));
          return;
        }
      } else {
        const verifyRes = await signUp.verifications.verifyEmailCode({ code: trimmed });
        if (verifyRes.error) {
          setError(getErrorMessage(verifyRes.error, 'Nieprawidłowy lub wygasły kod.'));
          return;
        }
        const finRes = await signUp.finalize();
        if (finRes.error) {
          setError(getErrorMessage(finRes.error, 'Nie udało się dokończyć rejestracji.'));
          return;
        }
      }

      onSuccess?.();
    } catch (err) {
      setError(getErrorMessage(err, 'Wystąpił błąd weryfikacji kodu.'));
    } finally {
      setBusy(false);
    }
  };

  const resetToEmail = () => {
    setStep('email');
    setCode('');
    setError(null);
  };

  if (step === 'code') {
    return (
      <form className="unified-auth-form" onSubmit={(e) => void handleVerifyCode(e)}>
        <p className="unified-auth-hint">
          Wysłaliśmy 6-cyfrowy kod na adres <strong>{email.trim().toLowerCase()}</strong>.
          {flow === 'signup' && ' Po wpisaniu kodu automatycznie utworzymy Twoje konto.'}
        </p>

        {error && <div className="unified-auth-error">⚠️ {error}</div>}

        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="unified-auth-input unified-auth-code"
          placeholder="000000"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          autoFocus
        />

        <div className="unified-auth-actions">
          <button type="submit" className="unified-auth-submit" disabled={isLoading}>
            {isLoading ? 'Sprawdzanie...' : 'Potwierdź kod'}
          </button>
          <button type="button" className="unified-auth-secondary" onClick={resetToEmail} disabled={isLoading}>
            ← Zmień e-mail
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="unified-auth-form" onSubmit={(e) => void handleSendCode(e)}>
      {error && <div className="unified-auth-error">⚠️ {error}</div>}

      <input
        type="email"
        autoComplete="email"
        className="unified-auth-input"
        placeholder="twoj@email.pl"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
      />

      <div id="clerk-captcha" />

      <button type="submit" className="unified-auth-submit" disabled={isLoading}>
        {isLoading ? 'Wysyłanie kodu...' : 'Wyślij kod na e-mail'}
      </button>
      <p className="unified-auth-footnote">
        Bez hasła — jeśli nie masz jeszcze konta, utworzymy je automatycznie.
      </p>
    </form>
  );
}

interface UnifiedAuthModalButtonProps {
  className?: string;
  children: React.ReactNode;
}

export function UnifiedAuthModalButton({ className, children }: UnifiedAuthModalButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {children}
      </button>

      {open && (
        <div
          className="unified-auth-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Zaloguj się do Kto to wie"
          onClick={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
        >
          <div className="unified-auth-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="unified-auth-close"
              aria-label="Zamknij"
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
            <div className="unified-auth-modal-icon">✨</div>
            <h2 className="unified-auth-modal-title">Zaloguj się do Kto to wie</h2>
            <UnifiedEmailAuthForm onSuccess={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}

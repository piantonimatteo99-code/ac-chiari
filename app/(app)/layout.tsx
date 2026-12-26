'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Sidebar from '@/components/sidebar';
import Header from '@/components/header';
import { useUser, useAuth, useImpersonation } from '@/src/firebase';
import { signOut } from 'firebase/auth';
import { Toaster } from '@/components/ui/toaster';
import { PwaInstallDialog } from '@/components/pwa-install-dialog';
import { ProfileOnboardingDialog, PostOnboardingDialog } from '@/components/profile-onboarding-dialog';
import { AiAssistant } from '@/components/ai-assistant';
import { OnboardingTutorial, useOnboardingTutorial } from '@/components/onboarding-tutorial';
import { PullToRefresh } from '@/components/pull-to-refresh';
import { useUserData } from '@/src/hooks/use-user-data';
import { ImpersonationBanner } from '@/components/impersonation-banner';
import { Button } from '@/components/ui/button';

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, isUserLoading } = useUser();
  const { isImpersonating, stopImpersonation } = useImpersonation();
  const { userData, isLoading: isUserDataLoading } = useUserData();
  const router = useRouter();
  const auth = useAuth();

  // Tutorial onboarding
  const { shouldShow: showTutorial, markDone: markTutorialDone } = useOnboardingTutorial();
  const [showPostDialog, setShowPostDialog] = useState(false);

  useEffect(() => {
    if (isUserLoading || isUserDataLoading) return;

    if (!user) {
      router.push('/login');
      return;
    }

    if (!user.emailVerified && !isImpersonating) {
      if (auth) {
        signOut(auth);
      }
      router.push('/login?error=email_not_verified');
      return;
    }

    // Se l'utente è autenticato ma non è registrato in questo tenant,
    // redirigiamo senza fare signOut (il signOut avviene nella pagina di login
    // se necessario, non qui dove potremmo avere un falso negativo da Firestore).
    // In modalità impersonificazione non redirigiamo al login: mostriamo un avviso con uscita.
    if (!userData && !isImpersonating) {
      router.push('/login?error=not_registered_tenant');
    }
  }, [user, isUserLoading, userData, isUserDataLoading, isImpersonating, router, auth]);

  if (isUserLoading || isUserDataLoading || !user || (!user.emailVerified && !isImpersonating) || (!userData && !isImpersonating)) {
    return <div className="flex items-center justify-center min-h-screen">Caricamento...</div>;
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-muted/40">
      <Sidebar />
      <div className="flex flex-col sm:pl-64 min-h-screen">
        <ImpersonationBanner />
        <PullToRefresh>
          <div className="flex flex-col sm:gap-4 sm:py-4">
            <Header />
            <main className="flex-1 gap-4 p-4 sm:px-6 sm:py-0 md:gap-8">
              {!userData && isImpersonating ? (
                <div className="rounded-xl border bg-card p-6 text-center space-y-3 max-w-md mx-auto mt-8">
                  <p className="font-semibold">Profilo utente non trovato</p>
                  <p className="text-sm text-muted-foreground">
                    Questo utente non ha ancora un documento nella collezione <code>users</code> di Firestore.
                  </p>
                  <Button onClick={stopImpersonation}>Torna ad Admin</Button>
                </div>
              ) : (
                children
              )}
            </main>
          </div>
        </PullToRefresh>
      </div>
      <Toaster />

      {/* Tutorial interattivo — mostrato solo ai nuovi utenti, PRIMA di tutto */}
      {!isImpersonating && showTutorial && (
        <OnboardingTutorial
          onComplete={() => {
            markTutorialDone();
            setShowPostDialog(true);
          }}
        />
      )}

      {/* Dialog post-tutorial: aggiungi dati / installa app */}
      {!isImpersonating && showPostDialog && (
        <PostOnboardingDialog
          forceShow
          onClose={() => setShowPostDialog(false)}
        />
      )}

      {/* Dialog per utenti già registrati senza profilo completo (senza tutorial) */}
      {!isImpersonating && !showTutorial && !showPostDialog && <ProfileOnboardingDialog />}

      {/* PWA install auto (per chi non ha visto il tutorial) */}
      {!isImpersonating && !showTutorial && <PwaInstallDialog />}

      {/* AI Assistant — floating chat bubble */}
      <AiAssistant />
    </div>
  );
}

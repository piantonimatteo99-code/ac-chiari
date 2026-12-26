'use client';

import { useState } from 'react';
import { Eye, ArrowLeftRight, X } from 'lucide-react';
import { useImpersonation } from '@/src/firebase';
import { useUserData } from '@/src/hooks/use-user-data';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ImpersonateUserDialog } from '@/components/impersonate-user-dialog';

export function ImpersonationBanner() {
  const { isImpersonating, impersonatedUser, stopImpersonation } = useImpersonation();
  const { userData } = useUserData();
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);

  if (!isImpersonating || !impersonatedUser) return null;

  const displayName =
    userData?.displayName ||
    impersonatedUser.displayName ||
    impersonatedUser.email ||
    impersonatedUser.uid;

  return (
    <>
      <div className="sticky top-0 z-50 w-full bg-amber-500 text-amber-950 border-b border-amber-600/40 shadow-sm px-3 py-2 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 max-w-screen-2xl mx-auto">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="inline-flex items-center justify-center rounded-full bg-amber-950/15 p-1 shrink-0">
              <Eye className="h-4 w-4" />
            </span>
            <span className="text-xs sm:text-sm font-medium">
              Visualizzazione utente:{' '}
              <strong className="font-bold">{displayName}</strong>
              {impersonatedUser.email && (
                <span className="hidden md:inline text-amber-950/80 ml-1">
                  ({impersonatedUser.email})
                </span>
              )}
            </span>
            {userData?.roles && userData.roles.length > 0 && (
              <div className="hidden sm:flex items-center gap-1">
                {userData.roles.map((role) => (
                  <Badge
                    key={role}
                    variant="outline"
                    className="border-amber-950/30 bg-amber-950/10 text-amber-950 text-[10px] capitalize px-1.5 py-0"
                  >
                    {role}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setIsSwitcherOpen(true)}
              className="h-7 text-xs bg-amber-950/10 hover:bg-amber-950/20 text-amber-950 border border-amber-950/20"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 mr-1" />
              Cambia utente
            </Button>
            <Button
              size="sm"
              onClick={stopImpersonation}
              className="h-7 text-xs bg-amber-950 hover:bg-amber-900 text-amber-50"
            >
              <X className="h-3.5 w-3.5 mr-1" />
              Torna ad Admin
            </Button>
          </div>
        </div>
      </div>

      <ImpersonateUserDialog open={isSwitcherOpen} onOpenChange={setIsSwitcherOpen} />
    </>
  );
}

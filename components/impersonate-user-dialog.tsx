'use client';

import { useState, useMemo } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { collection } from 'firebase/firestore';
import { Eye, Search, Check } from 'lucide-react';
import { useFirestore, useCollection, useMemoFirebase, useImpersonation } from '@/src/firebase';
import type { UserData } from '@/src/hooks/use-user-data';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

interface ImpersonateUserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ImpersonateUserDialog({ open, onOpenChange }: ImpersonateUserDialogProps) {
  const firestore = useFirestore();
  const router = useRouter();
  const pathname = usePathname();
  const { isRealAdmin, realUser, impersonatedUser, startImpersonation } = useImpersonation();
  const [search, setSearch] = useState('');

  const usersQuery = useMemoFirebase(() => {
    if (!firestore || !isRealAdmin || !open) return null;
    return collection(firestore, 'users');
  }, [firestore, isRealAdmin, open]);

  const { data: users, isLoading } = useCollection<UserData>(usersQuery);

  const filteredUsers = useMemo(() => {
    if (!users) return [];
    const term = search.trim().toLowerCase();
    const sorted = [...users].sort((a, b) => {
      const nameA = (a.displayName || `${a.nome ?? ''} ${a.cognome ?? ''}` || a.email || '').toLowerCase();
      const nameB = (b.displayName || `${b.nome ?? ''} ${b.cognome ?? ''}` || b.email || '').toLowerCase();
      return nameA.localeCompare(nameB, 'it');
    });

    if (!term) return sorted;
    return sorted.filter((u) => {
      const fullName = `${u.displayName ?? ''} ${u.nome ?? ''} ${u.cognome ?? ''}`.toLowerCase();
      const email = (u.email ?? '').toLowerCase();
      const roles = (u.roles ?? []).join(' ').toLowerCase();
      return fullName.includes(term) || email.includes(term) || roles.includes(term);
    });
  }, [users, search]);

  if (!isRealAdmin) return null;

  const handleSelectUser = (target: UserData) => {
    startImpersonation({
      uid: target.id,
      email: target.email ?? null,
      displayName: target.displayName || `${target.nome ?? ''} ${target.cognome ?? ''}`.trim() || target.email || target.id,
    });
    onOpenChange(false);
    setSearch('');
    if (pathname?.startsWith('/admin')) {
      router.push('/dashboard');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Eye className="h-5 w-5 text-amber-600" />
            Visualizza come utente
          </DialogTitle>
          <DialogDescription>
            Seleziona un utente per vedere l&apos;applicazione esattamente come la vede lui e individuare eventuali problemi.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Cerca per nome, email o ruolo..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            autoFocus
          />
        </div>

        <ScrollArea className="h-80 pr-3">
          {isLoading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              Caricamento utenti...
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              Nessun utente trovato.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {filteredUsers.map((u) => {
                const isSelf = u.id === realUser?.uid;
                const isSelected = impersonatedUser?.uid === u.id;
                const label = u.displayName || `${u.nome ?? ''} ${u.cognome ?? ''}`.trim() || u.email || u.id;

                return (
                  <button
                    key={u.id}
                    type="button"
                    disabled={isSelf}
                    onClick={() => handleSelectUser(u)}
                    className={cn(
                      'flex items-center justify-between gap-3 w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                      isSelf
                        ? 'opacity-50 cursor-not-allowed bg-muted/40'
                        : 'hover:bg-accent hover:border-accent-foreground/20 cursor-pointer',
                      isSelected && 'border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm truncate">{label}</span>
                        {isSelf && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                            Tu (Admin)
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end max-w-[180px]">
                      {(u.roles ?? []).map((role) => (
                        <Badge key={role} variant="secondary" className="text-[10px] capitalize px-1.5 py-0">
                          {role}
                        </Badge>
                      ))}
                      {isSelected && <Check className="h-4 w-4 text-amber-600 ml-1" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

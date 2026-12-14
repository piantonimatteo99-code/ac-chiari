'use client';

import { useMemo, useState, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useFirestore, useCollection, useUser, useMemoFirebase } from '@/src/firebase';
import { collection, query, where } from 'firebase/firestore';
import type { UserData } from '@/src/hooks/use-user-data';
import type { Raccolta } from '@/components/raccolta-card';
import type { Membro } from '../nucleo-familiare/page';
import { useUserData } from '@/src/hooks/use-user-data';
import { IscrizioneFamigliaCard, type PaymentSelection } from '@/components/iscrizione-famiglia-card';
import { Button } from '@/components/ui/button';
import { AlertCircle, ArrowRight } from 'lucide-react';
import type { Tariffa } from '../tesserati/tariffe/page';
import type { Group } from '../admin/gestione-gruppi/tutti-i-gruppi/page';

import dynamic from 'next/dynamic';
import { UserProfileDialog } from '@/components/user-profile-dialog';
import { AddFamiliareDialog } from '@/components/add-familiare-dialog';

const UploadReceiptDialog = dynamic(() => 
    import('@/components/upload-receipt-dialog').then(mod => mod.UploadReceiptDialog), 
    { 
        ssr: false,
        loading: () => <div className="fixed inset-0 bg-background/80 flex items-center justify-center"><p>Caricamento...</p></div>
    }
);


export interface UnifiedMember extends Partial<Membro>, Partial<UserData> {
  id: string;
  nome?: string;
  cognome?: string;
  groupId?: string;
  familyId?: string;
  dataNascita?: string;
  codiceFiscale?: string;
  luogoNascita?: string;
  isEducator?: boolean;
}


export default function IscrizioniPage() {
    const firestore = useFirestore();
    const { user } = useUser();
    const { userData, isLoading: isUserLoading } = useUserData();
    const resolvedFamilyId = userData?.familyId ?? user?.uid;

    const [paymentSelections, setPaymentSelections] = useState<Record<string, PaymentSelection>>({});
    const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);
    const [isProfileOpen, setIsProfileOpen] = useState(false);

    // Dialog per modificare i dati di un membro ghost (figlio senza account proprio)
    const [editingFamiliare, setEditingFamiliare] = useState<Membro | null>(null);
    const [isFamiliareDialogOpen, setIsFamiliareDialogOpen] = useState(false);

    const handleOpenEditFamiliare = useCallback((membro: Membro) => {
        setEditingFamiliare(membro);
        setIsFamiliareDialogOpen(true);
    }, []);

    const handleSelectionChange = useCallback((raccoltaId: string, selection: PaymentSelection) => {
        setPaymentSelections(prev => ({
            ...prev,
            [raccoltaId]: selection,
        }));
    }, []);

    const raccolteQuery = useMemoFirebase(() => {
        if (!firestore) return null;
        return query(collection(firestore, 'raccolte'), where('archived', '!=', true));
    }, [firestore]);
    const { data: raccolte, isLoading: isLoadingRaccolte } = useCollection<Raccolta>(raccolteQuery);
    const currentUserId = user?.uid;

    const membriQuery = useMemoFirebase(() => {
        if (!firestore || !resolvedFamilyId) return null;
        return collection(firestore, 'famiglie', resolvedFamilyId, 'membri');
    }, [firestore, resolvedFamilyId]);
    const { data: membri, isLoading: isLoadingMembri } = useCollection<Membro>(membriQuery);
    
    const tariffeQuery = useMemoFirebase(() => {
        if (!firestore) return null;
        return collection(firestore, 'tariffe-tesseramento');
    }, [firestore]);
    const { data: tariffe, isLoading: isLoadingTariffe } = useCollection<Tariffa>(tariffeQuery);

    const gruppiQuery = useMemoFirebase(() => {
        if (!firestore) return null;
        return collection(firestore, 'gruppi');
    }, [firestore]);
    const { data: gruppi, isLoading: isLoadingGruppi } = useCollection<Group>(gruppiQuery);

    const educatoriGroup = useMemo(() => {
        if (!gruppi) return undefined;
        return gruppi.find(g => g.name?.trim().toLowerCase() === 'educatori')
            ?? gruppi.find(g => g.name?.toLowerCase().includes('educator'));
    }, [gruppi]);

    const educatorUserIds = useMemo(() => {
        const ids = new Set<string>();
        if (userData?.roles?.includes('educatore') && userData.id) {
            ids.add(userData.id);
        }
        gruppi?.forEach(g => (g.educatorIds ?? []).forEach(id => ids.add(id)));
        educatoriGroup?.memberIds?.forEach(id => ids.add(id));
        return ids;
    }, [userData, gruppi, educatoriGroup]);

    // Mappa id→Membro per accesso rapido dai figli ghost nella card
    const membroById = useMemo((): Record<string, Membro> => {
        if (!membri) return {};
        return Object.fromEntries(membri.map(m => [m.id, m]));
    }, [membri]);

    const userAndFamily = useMemo((): UnifiedMember[] => {
        if (!userData && !membri) return [];
        
        const allFamilyMembers: UnifiedMember[] = [];
        if(userData && userData.id && userData.nome && userData.cognome) {
            allFamilyMembers.push({
                id: userData.id,
                nome: userData.nome,
                cognome: userData.cognome,
                groupId: userData.groupId,
                familyId: userData.id, 
                dataNascita: userData.dataNascita,
                // Propaga i campi anagrafici necessari per la verifica tesseramento
                codiceFiscale: userData.codiceFiscale,
                luogoNascita: userData.luogoNascita,
                roles: userData.roles,
                isEducator: educatorUserIds.has(userData.id),
            });
        }

        if (membri) {
            membri.forEach(membro => {
                if(membro.id && membro.nome && membro.cognome) {
                    allFamilyMembers.push({
                        id: membro.id,
                        nome: membro.nome,
                        cognome: membro.cognome,
                        groupId: membro.groupId,
                        familyId: userData?.id,
                        dataNascita: membro.dataNascita,
                        // Propaga i campi anagrafici necessari per la verifica tesseramento
                        codiceFiscale: membro.codiceFiscale,
                        luogoNascita: membro.luogoNascita,
                        isEducator: educatorUserIds.has(membro.id),
                    });
                }
            });
        }

        return allFamilyMembers;

    }, [userData, membri, educatorUserIds]);

    const relevantRaccolte = useMemo(() => {
        if (!raccolte || userAndFamily.length === 0) return [];
        
        const familyGroupIds = new Set(userAndFamily.map(member => member.groupId).filter(Boolean));
        const hasEducatorInFamily = userAndFamily.some(member => member.isEducator);

        return raccolte.filter(raccolta => {
            const activePhases = [
                raccolta.faseConferma,
                raccolta.faseCaparra,
                raccolta.faseSaldo
            ].filter(fase => fase.attiva);

            const hasActivePhase = activePhases.length > 0 && activePhases.some(fase => !fase.conclusa);
            if (!hasActivePhase) return false;

            // Raccolta creata automaticamente da modulo:
            // mostra se l'utente corrente è nei confermatiIds (indipendentemente dal gruppo)
            const isFromForm = !!(raccolta as any).fromFormId;
            if (isFromForm && currentUserId && raccolta.confermatiIds?.includes(currentUserId)) {
                return true;
            }

            // Priorità gruppo Educatori: se almeno un membro è educatore e la raccolta include il gruppo Educatori
            const inEducatoriGroup = !!(hasEducatorInFamily && educatoriGroup && raccolta.gruppiId.includes(educatoriGroup.id));
            const inGroup = inEducatoriGroup || raccolta.gruppiId.some(groupId => familyGroupIds.has(groupId));
            if (!inGroup) return false;

            if (raccolta.tipo === 'tesseramento') return true;

            return true;
        });
    }, [raccolte, userAndFamily, currentUserId, educatoriGroup]);
    
    const { totalDue, membersToPayCount, paymentItems, relevantRaccolteForDialog } = useMemo(() => {
        let total = 0;
        const memberIds = new Set<string>();
        const items: { raccoltaId: string; raccoltaNome: string; memberId: string; memberName: string; phase: string; amount: string }[] = [];
        const relevantRaccolteMap = new Map<string, Raccolta>();

        for (const raccoltaId in paymentSelections) {
            const selection = paymentSelections[raccoltaId];
            const raccolta = relevantRaccolte.find(r => r.id === raccoltaId);
            if (!raccolta) continue;

            const { totalDue: raccoltaTotal, membersToPay, itemsToPay } = selection;
            if (raccoltaTotal > 0) {
                total += raccoltaTotal;
                membersToPay.forEach(member => memberIds.add(member.id));
                itemsToPay.forEach(item => {
                    items.push({
                        raccoltaId: raccolta.id,
                        raccoltaNome: raccolta.nome,
                        memberId: item.memberId,
                        memberName: item.memberName,
                        phase: item.phase,
                        amount: item.amount,
                    });
                });
                if(!relevantRaccolteMap.has(raccolta.id)) {
                relevantRaccolteMap.set(raccolta.id, raccolta);
                }
            }
        }
        
        return { 
            totalDue: total, 
            membersToPayCount: memberIds.size,
            paymentItems: items,
            relevantRaccolteForDialog: Array.from(relevantRaccolteMap.values())
        };
    }, [paymentSelections, relevantRaccolte]);

    const isLoading = isUserLoading || isLoadingRaccolte || isLoadingMembri || isLoadingTariffe || isLoadingGruppi;
    
    const handleOpenPaymentDialog = () => {
        if (totalDue > 0) {
            setIsUploadDialogOpen(true);
        }
    };


    if (isLoading) {
        return <p>Caricamento iscrizioni...</p>;
    }

    return (
        <div className="space-y-8 pb-32">

            {/* Alert: missing profile data */}
            {!isLoading && !userData?.codiceFiscale && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800 p-4 flex flex-col sm:flex-row items-start sm:items-center gap-4">
                    <div className="h-10 w-10 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
                        <AlertCircle className="h-5 w-5 text-amber-600" />
                    </div>
                    <div className="flex-1">
                        <p className="font-semibold text-sm text-amber-900 dark:text-amber-100">Dati anagrafici mancanti</p>
                        <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                            Per poter procedere con le iscrizioni e il tesseramento devi prima inserire i tuoi dati personali.
                        </p>
                    </div>
                    <Button
                        size="sm"
                        className="h-8 text-xs bg-amber-600 hover:bg-amber-700 text-white shrink-0"
                        onClick={() => setIsProfileOpen(true)}
                        data-assistant="complete-profile-btn"
                    >
                        Inserisci i dati
                        <ArrowRight className="h-3 w-3 ml-1" />
                    </Button>
                </div>
            )}

            {!isLoading && relevantRaccolte.length === 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle>Nessuna Iscrizione Disponibile</CardTitle>
                        <CardDescription>
                        Al momento non ci sono raccolte fondi o attività a cui puoi iscriverti.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="text-center py-12 text-muted-foreground">
                            <p>Controlla più tardi o contatta un amministratore se credi ci sia un errore.</p>
                        </div>
                    </CardContent>
                </Card>
            )}

            {!isLoading && relevantRaccolte.length > 0 && (
                <div className="space-y-8">
                    {relevantRaccolte.map(raccolta => {
                return (
                    <IscrizioneFamigliaCard 
                        key={raccolta.id}
                        raccolta={raccolta}
                        familyMembers={userAndFamily}
                        onSelectionChange={handleSelectionChange}
                        tariffe={tariffe}
                        currentUserId={currentUserId}
                        onOpenUserProfile={() => setIsProfileOpen(true)}
                        onEditFamiliare={handleOpenEditFamiliare}
                        membroById={membroById}
                        educatoriGroupId={educatoriGroup?.id}
                    />
                );
            })}
                </div>
            )}

            {totalDue > 0 && (
                <div className="fixed bottom-0 left-0 sm:left-64 right-0 z-50 border-t bg-background/95 backdrop-blur-sm shadow-[0_-4px_16px_rgba(0,0,0,0.08)]">
                    <div className="max-w-6xl mx-auto flex items-center justify-between gap-4 px-4 py-3">
                        <div>
                            <p className="text-xs text-muted-foreground">Totale per {membersToPayCount} {membersToPayCount > 1 ? 'membri' : 'membro'}</p>
                            <p className='text-2xl font-bold leading-tight'>€{totalDue.toFixed(2)}</p>
                        </div>
                        <Button size="lg" onClick={handleOpenPaymentDialog} className="shrink-0">
                           Paga e Carica Ricevuta <ArrowRight className='ml-2 h-4 w-4' />
                        </Button>
                    </div>
                </div>
            )}

            {isUploadDialogOpen && (
                <UploadReceiptDialog
                    isOpen={isUploadDialogOpen}
                    onOpenChange={setIsUploadDialogOpen}
                    raccolte={relevantRaccolteForDialog}
                    importoAtteso={totalDue.toFixed(2)}
                    paymentItems={paymentItems}
                    onSuccess={() => {
                        // Reset selections for all cards after a successful payment
                        setPaymentSelections({});
                        // Potresti voler forzare un re-render delle card qui se non si aggiornano
                    }}
                />
            )}

            {/* Profile dialog — triggered dall'alert globale o dal bottone "Completa" del capofamiglia */}
            <UserProfileDialog isOpen={isProfileOpen} onOpenChange={setIsProfileOpen} />

            {/* Dialog modifica dati per figli ghost — triggered dal bottone "Completa" nella card */}
            {user && (
                <AddFamiliareDialog
                    isOpen={isFamiliareDialogOpen}
                    onOpenChange={(open) => {
                        setIsFamiliareDialogOpen(open);
                        if (!open) setEditingFamiliare(null);
                    }}
                    membroToEdit={editingFamiliare}
                    user={user}
                    userData={userData ?? null}
                />
            )}
        </div>
    );
}

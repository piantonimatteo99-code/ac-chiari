'use client';

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useUser } from '@/src/firebase';
import {
  addFeedback,
  deleteFeedbackByUser,
  Feedback,
  FeedbackType,
  subscribeUserFeedbacks,
} from '@/lib/firebase/feedback';
import { triggerNotification } from '@/lib/trigger-notification';
import { Button } from '@/components/ui/button';
import {
  ArrowLeft,
  Bug,
  ChevronRight,
  ImagePlus,
  Lightbulb,
  Loader2,
  MessageSquare,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useToast } from '@/components/ui/use-toast';
import Image from 'next/image';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import { FeedbackChat, getFeedbackStatusBadgeClass } from './feedback-chat';
import { cn } from '@/lib/utils';

type DialogView = 'list' | 'create' | 'detail';

export function FeedbackDialog() {
  const { user } = useUser();
  const pathname = usePathname();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [tickets, setTickets] = useState<Feedback[]>([]);
  const [view, setView] = useState<DialogView>('create');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form state
  const [type, setType] = useState<FeedbackType>('Miglioramento');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // Subscribe to user's non-deleted tickets in real time
  useEffect(() => {
    if (!user?.uid) {
      setTickets([]);
      return;
    }
    const unsub = subscribeUserFeedbacks(user.uid, (items) => {
      setTickets(items);
    });
    return () => unsub();
  }, [user?.uid]);

  const unreadCount = useMemo(
    () => tickets.filter((t) => t.unreadByUser).length,
    [tickets]
  );

  const openTicketsCount = useMemo(
    () => tickets.filter((t) => t.status === 'Nuovo' || t.status === 'In corso').length,
    [tickets]
  );

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) ?? null,
    [tickets, selectedTicketId]
  );

  const activeTickets = useMemo(
    () =>
      tickets
        .filter((t) => t.status === 'Nuovo' || t.status === 'In corso')
        .sort((a, b) => Number(!!b.unreadByUser) - Number(!!a.unreadByUser)),
    [tickets]
  );

  const closedTickets = useMemo(
    () => tickets.filter((t) => t.status === 'Risolto' || t.status === 'Rifiutato'),
    [tickets]
  );

  const handleQuickDelete = async (e: React.MouseEvent, ticket: Feedback) => {
    e.stopPropagation();
    if (!ticket.id || deletingId) return;
    setDeletingId(ticket.id);
    try {
      await deleteFeedbackByUser(ticket);
      toast({
        title: 'Segnalazione eliminata',
        description: 'Rimossa dal tuo elenco.',
      });
    } catch (err) {
      console.error(err);
      toast({
        title: 'Errore',
        description: 'Impossibile eliminare la segnalazione.',
        variant: 'destructive',
      });
    } finally {
      setDeletingId(null);
    }
  };

  // Deep-link from notification (?ticketId=...)
  useEffect(() => {
    if (typeof window === 'undefined' || tickets.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const ticketId = params.get('ticketId');
    if (ticketId && tickets.some((t) => t.id === ticketId)) {
      setSelectedTicketId(ticketId);
      setView('detail');
      setOpen(true);
      params.delete('ticketId');
      const nextSearch = params.toString();
      window.history.replaceState(
        null,
        '',
        nextSearch ? `${pathname}?${nextSearch}` : pathname || '/'
      );
    }
  }, [pathname, tickets]);

  const handleImageSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        toast({
          title: 'Formato non valido',
          description: 'Seleziona un file immagine (PNG, JPG, WEBP…).',
          variant: 'destructive',
        });
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast({ title: 'File troppo grande', description: 'Max 10 MB.', variant: 'destructive' });
        return;
      }
      if (imagePreview) URL.revokeObjectURL(imagePreview);
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    },
    [imagePreview, toast]
  );

  const removeImage = useCallback(() => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [imagePreview]);

  const resetForm = useCallback(() => {
    setDescription('');
    setType('Miglioramento');
    removeImage();
  }, [removeImage]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      if (tickets.length > 0) {
        if (view !== 'detail' || !selectedTicket) {
          setView('list');
        }
      } else {
        setView('create');
      }
    } else {
      resetForm();
      setSelectedTicketId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || !user) return;

    setIsSubmitting(true);
    try {
      let imageUrl: string | undefined;
      let driveFileId: string | undefined;

      if (imageFile) {
        setIsUploadingImage(true);
        try {
          const formData = new FormData();
          formData.append('file', imageFile);
          const safeName = user.displayName?.replace(/[^a-zA-Z0-9-]/g, '_') || user.uid;
          formData.append('name', `segnalazione_${safeName}_${Date.now()}`);

          const res = await fetch('/api/drive/upload-segnalazione', {
            method: 'POST',
            body: formData,
          });
          if (res.ok) {
            const data = await res.json();
            imageUrl = data.file?.webViewLink;
            driveFileId = data.file?.id;
          } else {
            console.warn('Caricamento immagine su Drive non riuscito, continuo senza allegato.');
          }
        } catch (imgErr) {
          console.warn('Errore upload immagine:', imgErr);
        } finally {
          setIsUploadingImage(false);
        }
      }

      const newId = await addFeedback(
        user.uid,
        user.email || '',
        user.displayName || '',
        type,
        description,
        pathname || '/',
        imageUrl,
        driveFileId
      );

      triggerNotification({
        eventType: 'nuovo_feedback',
        title: `💬 Nuova segnalazione: ${type}`,
        body: `${user.displayName || user.email} ha inviato un ${type.toLowerCase()}: "${description.substring(0, 80)}${description.length > 80 ? '...' : ''}"`,
        href: `/admin/segnalazioni?ticketId=${newId}`,
        userId: '__admin_broadcast__',
      });

      toast({
        title: 'Segnalazione inviata!',
        description: 'Puoi seguirne lo stato cliccando sulla lampadina.',
      });
      resetForm();
      setOpen(false);
    } catch (error) {
      console.error(error);
      toast({
        title: 'Errore',
        description: 'Si è verificato un errore, riprova più tardi.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className="relative rounded-full shadow-sm text-yellow-500 hover:text-yellow-600 bg-secondary/60 hover:bg-secondary border-none"
            title={
              unreadCount > 0
                ? `${unreadCount} segnalazion${unreadCount === 1 ? 'e' : 'i'} con nuove risposte`
                : openTicketsCount > 0
                ? `${openTicketsCount} segnalazion${openTicketsCount === 1 ? 'e aperta' : 'i aperte'}`
                : 'Segnala un problema o miglioramento'
            }
          >
            <Lightbulb className="h-5 w-5" />
            {unreadCount > 0 ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground shadow">
                {unreadCount}
              </span>
            ) : openTicketsCount > 0 ? (
              <span className="absolute top-0.5 right-0.5 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background" />
            ) : null}
            <span className="sr-only">Segnala un problema o miglioramento</span>
          </Button>
        </DialogTrigger>

        <DialogContent className="sm:max-w-[520px] flex flex-col max-h-[90vh]">
          {view === 'list' && (
            <>
              <DialogHeader className="pb-2 border-b border-border">
                <div className="flex items-center justify-between gap-3 pr-7">
                  <div className="min-w-0">
                    <DialogTitle className="text-lg">Le tue segnalazioni</DialogTitle>
                    <DialogDescription className="text-xs mt-0.5">
                      Clicca su una segnalazione per aprire la chat
                    </DialogDescription>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5 shrink-0 h-8 px-3"
                    onClick={() => setView('create')}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nuova
                  </Button>
                </div>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto space-y-4 pr-1 py-2 min-h-[180px] max-h-[62vh]">
                {[
                  { label: 'Aperte', items: activeTickets },
                  { label: 'Concluse', items: closedTickets },
                ]
                  .filter((group) => group.items.length > 0)
                  .map((group) => (
                    <div key={group.label} className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-1">
                        {group.label} ({group.items.length})
                      </p>
                      <div className="divide-y divide-border rounded-xl border border-border bg-card overflow-hidden">
                        {group.items.map((ticket) => {
                          const createdDate =
                            ticket.createdAt instanceof Date
                              ? ticket.createdAt
                              : ticket.createdAt?.toDate
                              ? ticket.createdAt.toDate()
                              : new Date();
                          const isClosed =
                            ticket.status === 'Risolto' || ticket.status === 'Rifiutato';
                          const isDeleting = deletingId === ticket.id;

                          return (
                            <div
                              key={ticket.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                setSelectedTicketId(ticket.id!);
                                setView('detail');
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedTicketId(ticket.id!);
                                  setView('detail');
                                }
                              }}
                              className={cn(
                                'group flex items-start gap-2.5 px-3 py-2.5 text-left transition-colors cursor-pointer hover:bg-accent/50',
                                ticket.unreadByUser && 'bg-primary/5',
                                isClosed && !ticket.unreadByUser && 'opacity-75 hover:opacity-100'
                              )}
                            >
                              <div className="mt-0.5 shrink-0">
                                {ticket.type === 'Problema' ? (
                                  <Bug className="h-4 w-4 text-destructive" />
                                ) : (
                                  <Sparkles className="h-4 w-4 text-primary" />
                                )}
                              </div>

                              <div className="flex-1 min-w-0 space-y-1">
                                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-1 font-medium px-1.5 py-0.5 rounded-md text-[10px]',
                                      getFeedbackStatusBadgeClass(ticket.status)
                                    )}
                                  >
                                    {ticket.status}
                                  </span>
                                  {ticket.unreadByUser && (
                                    <span className="inline-flex items-center gap-1 font-semibold text-primary text-[11px]">
                                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                                      Nuova risposta
                                    </span>
                                  )}
                                  <span className="ml-auto shrink-0">
                                    {format(createdDate, 'dd MMM', { locale: it })}
                                  </span>
                                </div>

                                <p className="text-sm font-medium text-foreground line-clamp-1">
                                  {ticket.description}
                                </p>

                                {ticket.lastMessageText && (
                                  <p className="flex items-center gap-1 text-xs text-muted-foreground truncate">
                                    <MessageSquare className="h-3 w-3 shrink-0" />
                                    <span className="truncate">
                                      {ticket.lastMessageBy === 'admin' ? 'Admin: ' : 'Tu: '}
                                      {ticket.lastMessageText}
                                    </span>
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-0.5 shrink-0 self-center">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                  onClick={(e) => handleQuickDelete(e, ticket)}
                                  disabled={isDeleting}
                                  title="Elimina segnalazione"
                                >
                                  {isDeleting ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                  <span className="sr-only">Elimina segnalazione</span>
                                </Button>
                                <ChevronRight className="h-4 w-4 text-muted-foreground/60" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
              </div>
            </>
          )}

          {view === 'detail' && selectedTicket && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2 pr-6">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    onClick={() => {
                      setSelectedTicketId(null);
                      setView('list');
                    }}
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span className="sr-only">Torna all&apos;elenco</span>
                  </Button>
                  <div>
                    <DialogTitle>Dettaglio segnalazione</DialogTitle>
                    <DialogDescription>
                      Stato attuale e chat con gli amministratori
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <FeedbackChat
                feedback={selectedTicket}
                viewerRole="user"
                onDeletedByUser={() => {
                  setSelectedTicketId(null);
                  setView(tickets.length <= 1 ? 'create' : 'list');
                }}
                onPreviewImage={(url) => setPreviewImageUrl(url)}
              />
            </>
          )}

          {view === 'create' && (
            <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
              <DialogHeader>
                <div className="flex items-center gap-2 pr-6">
                  {tickets.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      onClick={() => {
                        resetForm();
                        setView('list');
                      }}
                    >
                      <ArrowLeft className="h-4 w-4" />
                      <span className="sr-only">Torna all&apos;elenco</span>
                    </Button>
                  )}
                  <div>
                    <DialogTitle>Invia una segnalazione</DialogTitle>
                    <DialogDescription>
                      Aiutaci a migliorare l&apos;esperienza. Dicci se hai un&apos;idea o se hai trovato un problema.
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="grid gap-4 py-4 overflow-y-auto flex-1 pr-1">
                <div className="space-y-3">
                  <Label>Tipologia</Label>
                  <RadioGroup
                    value={type}
                    onValueChange={(val) => setType(val as FeedbackType)}
                    className="flex gap-4"
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="Miglioramento" id="type-miglioramento" />
                      <Label htmlFor="type-miglioramento" className="font-normal cursor-pointer">
                        Miglioramento
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="Problema" id="type-problema" />
                      <Label htmlFor="type-problema" className="font-normal cursor-pointer text-destructive">
                        Problema (Bug)
                      </Label>
                    </div>
                  </RadioGroup>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="feedback-description">Descrizione</Label>
                  <Textarea
                    id="feedback-description"
                    placeholder="Descrivi qui il tuo suggerimento o il problema riscontrato..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={4}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label>Screenshot (opzionale)</Label>
                  {imagePreview ? (
                    <div className="relative rounded-lg overflow-hidden border bg-muted">
                      <Image
                        src={imagePreview}
                        alt="Anteprima screenshot"
                        width={420}
                        height={240}
                        className="w-full h-auto max-h-48 object-contain"
                      />
                      <Button
                        type="button"
                        variant="destructive"
                        size="icon"
                        className="absolute top-2 right-2 h-7 w-7 rounded-full shadow"
                        onClick={removeImage}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full flex flex-col items-center justify-center gap-2 p-5 border-2 border-dashed rounded-lg text-muted-foreground hover:border-primary/50 hover:text-primary transition-colors cursor-pointer"
                    >
                      <ImagePlus className="h-8 w-8" />
                      <span className="text-sm">Clicca per allegare uno screenshot</span>
                      <span className="text-xs">PNG, JPG, WEBP — max 10 MB</span>
                    </button>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleImageSelect}
                  />
                </div>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (tickets.length > 0) {
                      resetForm();
                      setView('list');
                    } else {
                      setOpen(false);
                    }
                  }}
                  disabled={isSubmitting}
                >
                  Annulla
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                  {(isSubmitting || isUploadingImage) && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {isUploadingImage
                    ? 'Caricamento immagine...'
                    : isSubmitting
                    ? 'Invio...'
                    : 'Invia'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Modale anteprima screenshot */}
      <Dialog open={!!previewImageUrl} onOpenChange={(v) => { if (!v) setPreviewImageUrl(null); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Screenshot allegato</DialogTitle>
          </DialogHeader>
          {previewImageUrl && (
            <div className="flex justify-center">
              <img
                src={previewImageUrl}
                alt="Screenshot segnalazione"
                className="max-h-[70vh] w-auto rounded-lg object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

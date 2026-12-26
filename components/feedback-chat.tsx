'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Feedback,
  FeedbackMessage,
  FeedbackRole,
  FeedbackStatus,
  archiveFeedbackByAdmin,
  closeFeedback,
  deleteFeedbackByUser,
  markFeedbackRead,
  sendFeedbackMessage,
  subscribeFeedbackMessages,
} from '@/lib/firebase/feedback';
import { triggerNotification } from '@/lib/trigger-notification';
import { useUser } from '@/src/firebase';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Clock,
  ExternalLink,
  ImageIcon,
  Loader2,
  Lock,
  Send,
  Trash2,
} from 'lucide-react';

export function getFeedbackStatusBadgeClass(status: FeedbackStatus): string {
  switch (status) {
    case 'Nuovo':
      return 'bg-blue-500 hover:bg-blue-600 text-white border-0';
    case 'In corso':
      return 'bg-amber-500 hover:bg-amber-600 text-white border-0';
    case 'Risolto':
      return 'bg-green-600 hover:bg-green-700 text-white border-0';
    case 'Rifiutato':
      return 'bg-gray-500 hover:bg-gray-600 text-white border-0';
    default:
      return 'bg-gray-500 text-white border-0';
  }
}

interface FeedbackChatProps {
  feedback: Feedback;
  viewerRole: FeedbackRole;
  onBack?: () => void;
  onDeletedByUser?: () => void;
  onArchivedByAdmin?: () => void;
  onPreviewImage?: (url: string) => void;
}

export function FeedbackChat({
  feedback,
  viewerRole,
  onDeletedByUser,
  onArchivedByAdmin,
  onPreviewImage,
}: FeedbackChatProps) {
  const { user } = useUser();
  const { toast } = useToast();
  const [messages, setMessages] = useState<FeedbackMessage[]>([]);
  const [isLoadingMsgs, setIsLoadingMsgs] = useState(true);
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isArchivingOrDeleting, setIsArchivingOrDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const isClosed = feedback.status === 'Risolto' || feedback.status === 'Rifiutato';
  const canUserReply = viewerRole === 'admin' || !!feedback.hasAdminReplied;

  // Real-time messages listener
  useEffect(() => {
    if (!feedback.id) return;
    setIsLoadingMsgs(true);
    const unsub = subscribeFeedbackMessages(
      feedback.id,
      (msgs) => {
        setMessages(msgs);
        setIsLoadingMsgs(false);
      },
      () => setIsLoadingMsgs(false)
    );
    return () => unsub();
  }, [feedback.id]);

  // Mark as read whenever opened or when unread flag for this role is true
  useEffect(() => {
    if (!feedback.id) return;
    const isUnread = viewerRole === 'user' ? feedback.unreadByUser : feedback.unreadByAdmin;
    if (isUnread) {
      markFeedbackRead(feedback.id, viewerRole).catch((err) =>
        console.warn('Errore markFeedbackRead:', err)
      );
    }
  }, [feedback.id, feedback.unreadByUser, feedback.unreadByAdmin, viewerRole]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!feedback.id || !user || !text.trim() || isSending || isClosed || !canUserReply) return;

    const messageText = text.trim();
    setIsSending(true);
    try {
      await sendFeedbackMessage(feedback.id, {
        senderId: user.uid,
        senderName: user.displayName || user.email || (viewerRole === 'admin' ? 'Admin' : 'Utente'),
        senderRole: viewerRole,
        text: messageText,
        currentStatus: feedback.status,
      });
      setText('');

      if (viewerRole === 'admin') {
        triggerNotification({
          eventType: 'risposta_feedback',
          title: '💡 Risposta alla tua segnalazione',
          body: messageText.length > 90 ? `${messageText.slice(0, 90)}...` : messageText,
          href: `/dashboard?ticketId=${feedback.id}`,
          userId: feedback.userId,
        });
      } else {
        triggerNotification({
          eventType: 'feedback_risposta_utente',
          title: `💬 Nuova risposta da ${feedback.userName || feedback.userEmail}`,
          body: messageText.length > 90 ? `${messageText.slice(0, 90)}...` : messageText,
          href: `/admin/segnalazioni?ticketId=${feedback.id}`,
          userId: '__admin_broadcast__',
        });
      }
    } catch (err) {
      console.error(err);
      toast({
        title: 'Errore',
        description: 'Impossibile inviare il messaggio.',
        variant: 'destructive',
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleCloseTicket = async () => {
    if (!feedback.id || isClosing || isClosed) return;
    setIsClosing(true);
    try {
      await closeFeedback(feedback.id, viewerRole, 'Risolto');
      toast({
        title: 'Segnalazione conclusa',
        description: 'Lo stato è stato aggiornato a Risolto.',
      });

      if (viewerRole === 'user') {
        triggerNotification({
          eventType: 'feedback_concluso',
          title: '✅ Segnalazione conclusa dall\'utente',
          body: `${feedback.userName || feedback.userEmail} ha concluso la segnalazione "${feedback.description.slice(0, 60)}..."`,
          href: `/admin/segnalazioni?ticketId=${feedback.id}`,
          userId: '__admin_broadcast__',
        });
      } else {
        triggerNotification({
          eventType: 'feedback_concluso',
          title: '✅ Segnalazione conclusa',
          body: `La tua segnalazione "${feedback.description.slice(0, 60)}..." è stata segnata come Risolta.`,
          href: `/dashboard?ticketId=${feedback.id}`,
          userId: feedback.userId,
        });
      }
    } catch (err) {
      console.error(err);
      toast({
        title: 'Errore',
        description: 'Impossibile concludere la segnalazione.',
        variant: 'destructive',
      });
    } finally {
      setIsClosing(false);
    }
  };

  const handleDeleteForUser = async () => {
    if (!feedback.id || isArchivingOrDeleting) return;
    setIsArchivingOrDeleting(true);
    try {
      await deleteFeedbackByUser(feedback);
      toast({
        title: 'Segnalazione eliminata',
        description: 'La segnalazione è stata rimossa dal tuo elenco.',
      });
      onDeletedByUser?.();
    } catch (err) {
      console.error(err);
      toast({
        title: 'Errore',
        description: 'Impossibile eliminare la segnalazione.',
        variant: 'destructive',
      });
    } finally {
      setIsArchivingOrDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleArchiveForAdmin = async () => {
    if (!feedback.id || isArchivingOrDeleting) return;
    setIsArchivingOrDeleting(true);
    const nextArchived = !feedback.archivedByAdmin;
    try {
      await archiveFeedbackByAdmin(feedback, nextArchived);
      toast({
        title: nextArchived ? 'Segnalazione archiviata' : 'Segnalazione ripristinata',
        description: nextArchived
          ? 'Spostata nella sezione Archivio (visibile solo lato admin).'
          : 'Ripristinata tra le segnalazioni attive.',
      });
      onArchivedByAdmin?.();
    } catch (err) {
      console.error(err);
      toast({
        title: 'Errore',
        description: 'Impossibile aggiornare l\'archiviazione.',
        variant: 'destructive',
      });
    } finally {
      setIsArchivingOrDeleting(false);
    }
  };

  const createdDate =
    feedback.createdAt instanceof Date
      ? feedback.createdAt
      : feedback.createdAt?.toDate
      ? feedback.createdAt.toDate()
      : new Date();

  return (
    <div className="flex flex-col min-h-0 flex-1 gap-3">
      {/* Riepilogo Ticket */}
      <div className="rounded-lg border bg-muted/40 p-3 space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant={feedback.type === 'Problema' ? 'destructive' : 'secondary'}>
              {feedback.type}
            </Badge>
            <Badge className={getFeedbackStatusBadgeClass(feedback.status)}>
              {feedback.status}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {format(createdDate, 'dd MMM yyyy HH:mm', { locale: it })}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {feedback.imageUrl && (
              onPreviewImage ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-blue-600"
                  onClick={() => onPreviewImage(feedback.imageUrl!)}
                >
                  <ImageIcon className="h-3.5 w-3.5 mr-1" />
                  Screenshot
                </Button>
              ) : (
                <a
                  href={feedback.imageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline px-2 py-1"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Screenshot
                  <ExternalLink className="h-3 w-3" />
                </a>
              )
            )}
          </div>
        </div>

        <p className="text-sm whitespace-pre-wrap text-foreground leading-relaxed max-h-28 overflow-y-auto">
          {feedback.description}
        </p>

        {viewerRole === 'admin' && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t text-xs text-muted-foreground">
            <span>
              Inviato da: <strong className="text-foreground">{feedback.userName || feedback.userEmail}</strong>
            </span>
            <span>Pagina: {feedback.url}</span>
          </div>
        )}
      </div>

      {/* Area Messaggi */}
      <div className="flex-1 min-h-[200px] max-h-[320px] overflow-y-auto rounded-lg border bg-background p-3 space-y-3">
        {isLoadingMsgs ? (
          <div className="flex items-center justify-center h-full py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-8 text-center text-muted-foreground text-xs gap-1.5">
            <Clock className="h-5 w-5 opacity-60" />
            <p>
              {viewerRole === 'user'
                ? 'Nessuna risposta ancora. Un amministratore prenderà in carico la tua segnalazione.'
                : 'Nessun messaggio nella chat. Scrivi la prima risposta per sbloccare la chat con l\'utente.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderRole === viewerRole;
            const msgDate =
              msg.createdAt instanceof Date
                ? msg.createdAt
                : msg.createdAt?.toDate
                ? msg.createdAt.toDate()
                : new Date();
            return (
              <div
                key={msg.id}
                className={cn('flex flex-col max-w-[85%]', isMine ? 'ml-auto items-end' : 'mr-auto items-start')}
              >
                <div className="flex items-center gap-1.5 mb-0.5 px-1">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {isMine ? 'Tu' : msg.senderRole === 'admin' ? `${msg.senderName} (Admin)` : msg.senderName}
                  </span>
                  <span className="text-[10px] text-muted-foreground/70">
                    {format(msgDate, 'dd/MM HH:mm', { locale: it })}
                  </span>
                </div>
                <div
                  className={cn(
                    'rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words',
                    isMine
                      ? 'bg-primary text-primary-foreground rounded-br-sm'
                      : 'bg-muted text-foreground rounded-bl-sm'
                  )}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input Chat oppure Banner Blocco/Chiusura */}
      {isClosed ? (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/60 px-3 py-2.5 text-xs text-muted-foreground shrink-0">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Segnalazione conclusa ({feedback.status})
            {feedback.closedBy
              ? ` da ${feedback.closedBy === 'admin' ? 'un amministratore' : "dall'utente"}`
              : ''}
            . La chat è in sola lettura.
          </span>
        </div>
      ) : !canUserReply ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/30 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300 shrink-0">
          <Clock className="h-4 w-4 shrink-0" />
          <span>
            Potrai inviare messaggi in questa chat solo dopo la prima risposta di un amministratore.
          </span>
        </div>
      ) : (
        <form onSubmit={handleSend} className="flex gap-2 items-end shrink-0">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              viewerRole === 'admin'
                ? 'Scrivi una risposta all\'utente...'
                : 'Scrivi un messaggio all\'amministratore...'
            }
            rows={2}
            className="resize-none min-h-[56px]"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
          />
          <Button type="submit" size="icon" className="h-10 w-10 shrink-0" disabled={!text.trim() || isSending}>
            {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="sr-only">Invia messaggio</span>
          </Button>
        </form>
      )}

      {/* Azioni Ticket (Concludi / Elimina / Archivia) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t shrink-0">
        <div className="flex items-center gap-2">
          {!isClosed && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-green-700 border-green-300 hover:bg-green-50 dark:text-green-400 dark:border-green-800 dark:hover:bg-green-950/40"
              onClick={handleCloseTicket}
              disabled={isClosing}
            >
              {isClosing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Concludi segnalazione
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {viewerRole === 'user' && (
            confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Rimuovere dal tuo elenco?</span>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleDeleteForUser}
                  disabled={isArchivingOrDeleting}
                >
                  {isArchivingOrDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Conferma'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(false)}
                  disabled={isArchivingOrDeleting}
                >
                  Annulla
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-destructive hover:text-destructive hover:bg-destructive/10"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Elimina
              </Button>
            )
          )}

          {viewerRole === 'admin' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={handleArchiveForAdmin}
              disabled={isArchivingOrDeleting}
            >
              {isArchivingOrDeleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : feedback.archivedByAdmin ? (
                <ArchiveRestore className="h-3.5 w-3.5" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              {feedback.archivedByAdmin ? 'Ripristina da Archivio' : 'Archivia'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

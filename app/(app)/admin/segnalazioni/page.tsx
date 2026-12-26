'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Feedback,
  FeedbackPriority,
  FeedbackStatus,
  archiveFeedbackByAdmin,
  closeFeedback,
  subscribeAllFeedbacks,
  updateFeedbackData,
} from '@/lib/firebase/feedback';
import { triggerNotification } from '@/lib/trigger-notification';
import { useToast } from '@/components/ui/use-toast';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Archive,
  ArchiveRestore,
  ExternalLink,
  ImageIcon,
  Inbox,
  Loader2,
  MessageSquare,
} from 'lucide-react';
import { format } from 'date-fns';
import { it } from 'date-fns/locale';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FeedbackChat, getFeedbackStatusBadgeClass } from '@/components/feedback-chat';
import { cn } from '@/lib/utils';

export default function SegnalazioniAdminPage() {
  const [feedbacks, setFeedbacks] = useState<Feedback[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    setIsLoading(true);
    const unsub = subscribeAllFeedbacks(
      (data) => {
        setFeedbacks(data);
        setIsLoading(false);
      },
      () => {
        toast({
          title: 'Errore',
          description: 'Impossibile caricare le segnalazioni',
          variant: 'destructive',
        });
        setIsLoading(false);
      }
    );
    return () => unsub();
  }, [toast]);

  // Deep-link from notification (?ticketId=...)
  useEffect(() => {
    if (typeof window === 'undefined' || feedbacks.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const ticketId = params.get('ticketId');
    if (ticketId && feedbacks.some((f) => f.id === ticketId)) {
      setSelectedTicketId(ticketId);
      params.delete('ticketId');
      const nextSearch = params.toString();
      window.history.replaceState(
        null,
        '',
        nextSearch ? `${window.location.pathname}?${nextSearch}` : window.location.pathname
      );
    }
  }, [feedbacks]);

  const selectedTicket = useMemo(
    () => feedbacks.find((f) => f.id === selectedTicketId) ?? null,
    [feedbacks, selectedTicketId]
  );

  const handleStatusChange = async (feedback: Feedback, newStatus: FeedbackStatus) => {
    if (!feedback.id) return;
    try {
      if (newStatus === 'Risolto' || newStatus === 'Rifiutato') {
        await closeFeedback(feedback.id, 'admin', newStatus);
        triggerNotification({
          eventType: 'feedback_concluso',
          title: `✅ Segnalazione ${newStatus.toLowerCase()}`,
          body: `La tua segnalazione "${feedback.description.slice(0, 60)}..." è stata aggiornata a ${newStatus}.`,
          href: `/dashboard?ticketId=${feedback.id}`,
          userId: feedback.userId,
        });
      } else {
        await updateFeedbackData(feedback.id, { status: newStatus, unreadByUser: true });
        triggerNotification({
          eventType: 'risposta_feedback',
          title: '💡 Stato segnalazione aggiornato',
          body: `La tua segnalazione è ora "${newStatus}".`,
          href: `/dashboard?ticketId=${feedback.id}`,
          userId: feedback.userId,
        });
      }
      toast({
        title: 'Stato aggiornato',
        description: 'Lo stato della segnalazione è stato modificato.',
      });
    } catch (error) {
      console.error(error);
      toast({
        title: 'Errore',
        description: 'Impossibile aggiornare lo stato.',
        variant: 'destructive',
      });
    }
  };

  const handlePriorityChange = async (feedbackId: string, newPriority: FeedbackPriority) => {
    try {
      await updateFeedbackData(feedbackId, { priority: newPriority });
      toast({
        title: 'Priorità aggiornata',
        description: 'La priorità della segnalazione è stata modificata.',
      });
    } catch (error) {
      console.error(error);
      toast({
        title: 'Errore',
        description: 'Impossibile aggiornare la priorità.',
        variant: 'destructive',
      });
    }
  };

  const handleArchiveToggle = async (feedback: Feedback) => {
    if (!feedback.id) return;
    const nextArchived = !feedback.archivedByAdmin;
    try {
      await archiveFeedbackByAdmin(feedback, nextArchived);
      toast({
        title: nextArchived ? 'Segnalazione archiviata' : 'Segnalazione ripristinata',
        description: nextArchived
          ? 'Spostata in Archivio (rimane visibile all\'utente finché non la elimina).'
          : 'Ripristinata tra le segnalazioni attive.',
      });
    } catch (error) {
      console.error(error);
      toast({
        title: 'Errore',
        description: 'Impossibile aggiornare l\'archiviazione.',
        variant: 'destructive',
      });
    }
  };

  const getPriorityColor = (priority: FeedbackPriority) => {
    switch (priority) {
      case 'Alta':
        return 'text-red-500 font-bold';
      case 'Media':
        return 'text-orange-500 font-bold';
      case 'Bassa':
        return 'text-green-500';
      default:
        return 'text-gray-500';
    }
  };

  const activeFeedbacks = feedbacks.filter((f) => !f.archivedByAdmin);
  const archivedFeedbacks = feedbacks.filter((f) => !!f.archivedByAdmin);
  const unreadActiveCount = activeFeedbacks.filter((f) => f.unreadByAdmin).length;

  const FeedbackTable = ({ items, showPriority = false }: { items: Feedback[]; showPriority?: boolean }) => (
    <div className="rounded-md border bg-card shadow-sm overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Data</TableHead>
            <TableHead>Utente</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead className="w-[28%]">Descrizione</TableHead>
            <TableHead>Pagina</TableHead>
            <TableHead>Screen</TableHead>
            {showPriority && <TableHead>Priorità</TableHead>}
            <TableHead>Stato</TableHead>
            <TableHead className="text-right">Azioni</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={showPriority ? 9 : 8}
                className="text-center h-24 text-muted-foreground"
              >
                Nessuna segnalazione trovata.
              </TableCell>
            </TableRow>
          ) : (
            items.map((feedback) => {
              const createdDate =
                feedback.createdAt instanceof Date
                  ? feedback.createdAt
                  : feedback.createdAt?.toDate
                  ? feedback.createdAt.toDate()
                  : new Date();
              return (
                <TableRow
                  key={feedback.id}
                  className={cn(feedback.unreadByAdmin && 'bg-primary/5')}
                >
                  <TableCell className="whitespace-nowrap text-sm">
                    {format(createdDate, 'dd MMM yyyy HH:mm', { locale: it })}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium text-sm">{feedback.userName || 'Utente'}</span>
                      <span className="text-xs text-muted-foreground">{feedback.userEmail}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={feedback.type === 'Problema' ? 'destructive' : 'secondary'}>
                      {feedback.type}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm max-h-24 overflow-y-auto whitespace-pre-wrap">
                      {feedback.description}
                    </div>
                    {feedback.lastMessageText && (
                      <p className="text-xs text-muted-foreground mt-1 truncate max-w-[260px]">
                        💬 {feedback.lastMessageBy === 'admin' ? 'Admin: ' : 'Utente: '}
                        {feedback.lastMessageText}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <a
                      href={feedback.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-500 hover:underline flex items-center gap-1 text-xs max-w-[140px] truncate"
                      title={feedback.url}
                    >
                      {feedback.url} <ExternalLink className="h-3 w-3 inline flex-shrink-0" />
                    </a>
                  </TableCell>
                  <TableCell>
                    {feedback.imageUrl ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-blue-500 hover:text-blue-700"
                        onClick={() => setSelectedImage(feedback.imageUrl!)}
                        title="Visualizza screenshot"
                      >
                        <ImageIcon className="h-4 w-4" />
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  {showPriority && (
                    <TableCell>
                      <Select
                        value={feedback.priority}
                        onValueChange={(val) =>
                          handlePriorityChange(feedback.id!, val as FeedbackPriority)
                        }
                      >
                        <SelectTrigger
                          className={`w-[130px] h-8 text-xs ${getPriorityColor(feedback.priority)}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Da valutare">Da valutare</SelectItem>
                          <SelectItem value="Bassa" className="text-green-500">
                            Bassa
                          </SelectItem>
                          <SelectItem value="Media" className="text-orange-500">
                            Media
                          </SelectItem>
                          <SelectItem value="Alta" className="text-red-500">
                            Alta
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                  )}
                  <TableCell>
                    <Select
                      value={feedback.status}
                      onValueChange={(val) => handleStatusChange(feedback, val as FeedbackStatus)}
                    >
                      <SelectTrigger
                        className={`w-[125px] h-8 text-xs ${getFeedbackStatusBadgeClass(feedback.status)}`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Nuovo">Nuovo</SelectItem>
                        <SelectItem value="In corso">In corso</SelectItem>
                        <SelectItem value="Risolto">Risolto</SelectItem>
                        <SelectItem value="Rifiutato">Rifiutato</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant={feedback.unreadByAdmin ? 'default' : 'outline'}
                        size="sm"
                        className="relative h-8 gap-1.5 text-xs"
                        onClick={() => setSelectedTicketId(feedback.id!)}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Chat
                        {feedback.unreadByAdmin && (
                          <span className="h-2 w-2 rounded-full bg-destructive" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        onClick={() => handleArchiveToggle(feedback)}
                        title={feedback.archivedByAdmin ? 'Ripristina da Archivio' : 'Archivia (solo admin)'}
                      >
                        {feedback.archivedByAdmin ? (
                          <ArchiveRestore className="h-4 w-4" />
                        ) : (
                          <Archive className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );

  if (isLoading) {
    return (
      <div className="flex justify-center items-center h-[50vh]">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <>
      <div className="container mx-auto py-8 px-4 max-w-7xl">
        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Segnalazioni e Ticket</h1>
            <p className="text-muted-foreground mt-2">
              Gestisci i ticket degli utenti, rispondi in chat e archivia le segnalazioni lato admin.
            </p>
          </div>
        </div>

        <Tabs defaultValue="attive">
          <TabsList className="mb-6">
            <TabsTrigger value="attive" className="gap-2">
              <Inbox className="h-4 w-4" />
              Attive
              {activeFeedbacks.length > 0 && (
                <Badge variant="secondary" className="ml-1 h-5 min-w-5 px-1 text-xs">
                  {activeFeedbacks.length}
                </Badge>
              )}
              {unreadActiveCount > 0 && (
                <Badge variant="destructive" className="h-5 min-w-5 px-1 text-xs">
                  {unreadActiveCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="archivio" className="gap-2">
              <Archive className="h-4 w-4" />
              Archivio
              {archivedFeedbacks.length > 0 && (
                <Badge variant="outline" className="ml-1 h-5 min-w-5 px-1 text-xs text-muted-foreground">
                  {archivedFeedbacks.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="attive">
            <FeedbackTable items={activeFeedbacks} />
          </TabsContent>

          <TabsContent value="archivio">
            <p className="text-sm text-muted-foreground mb-4">
              Le segnalazioni archiviate lato amministratore. L&apos;archiviazione non modifica la visibilità né lo stato lato utente.
            </p>
            <FeedbackTable items={archivedFeedbacks} />
          </TabsContent>
        </Tabs>
      </div>

      {/* Modale Chat Ticket */}
      <Dialog
        open={!!selectedTicket}
        onOpenChange={(v) => {
          if (!v) setSelectedTicketId(null);
        }}
      >
        <DialogContent className="sm:max-w-[560px] flex flex-col max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>Chat Ticket</DialogTitle>
            <DialogDescription>
              Rispondi all&apos;utente, concludi o archivia la segnalazione.
            </DialogDescription>
          </DialogHeader>
          {selectedTicket && (
            <FeedbackChat
              feedback={selectedTicket}
              viewerRole="admin"
              onArchivedByAdmin={() => setSelectedTicketId(null)}
              onPreviewImage={(url) => setSelectedImage(url)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Modale anteprima screenshot */}
      <Dialog
        open={!!selectedImage}
        onOpenChange={(v) => {
          if (!v) setSelectedImage(null);
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Screenshot allegato</DialogTitle>
          </DialogHeader>
          {selectedImage && (
            <div className="flex flex-col items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={selectedImage}
                alt="Screenshot segnalazione"
                className="max-h-[70vh] w-auto rounded-lg border shadow-sm object-contain"
              />
              <a
                href={selectedImage}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-blue-500 hover:underline flex items-center gap-1"
              >
                Apri su Google Drive <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

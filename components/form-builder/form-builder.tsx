'use client';

import { useState, useCallback } from 'react';
import { nanoid } from 'nanoid';
import { collection, addDoc, updateDoc, doc, serverTimestamp } from 'firebase/firestore';
import { useFirestore, useUser } from '@/src/firebase';
import type { FormSchema, FormQuestion, QuestionType } from '@/src/types/form-types';
import { QuestionEditor } from './question-editor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Plus, Save, Eye, Loader2, Link2, Copy, Check,
  ClipboardList, Settings, Sparkles, Banknote, Calendar,
} from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { AiFormGeneratorDialog } from './ai-form-generator-dialog';
import { DatePicker } from '@/components/ui/date-picker';

const DEFAULT_QUESTION = (): FormQuestion => ({
  id: nanoid(8),
  type: 'text',
  label: '',
  required: false,
});

interface Props {
  projectId: string;
  existingForm?: FormSchema;
  onSaved?: (formId: string) => void;
}

export function FormBuilder({ projectId, existingForm, onSaved }: Props) {
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  const [title, setTitle] = useState(existingForm?.title ?? '');
  const [description, setDescription] = useState(existingForm?.description ?? '');
  const [questions, setQuestions] = useState<FormQuestion[]>(
    existingForm?.questions ?? [DEFAULT_QUESTION()]
  );
  const [isPublic, setIsPublic] = useState(existingForm?.isPublic ?? true);
  const [allowAnonymous, setAllowAnonymous] = useState(existingForm?.allowAnonymous ?? true);
  const [allowPortalLogin, setAllowPortalLogin] = useState(existingForm?.allowPortalLogin ?? true);
  const [completelyAnonymous, setCompletelyAnonymous] = useState(existingForm?.completelyAnonymous ?? false);
  const [generateCollection, setGenerateCollection] = useState(existingForm?.generateCollection ?? false);
  const [collectionTitle, setCollectionTitle] = useState(existingForm?.collectionTitle ?? '');
  // Pagamento
  const DEFAULT_IBAN = 'IT67Q0200854341000100216072';
  const DEFAULT_BENEFICIARIO = 'PARROCCHIA DEI SANTI FAUSTINO E GIOVITA UNICREDIT – AG. CHIARI';
  const [accettaBonifico, setAccettaBonifico] = useState(existingForm?.accettaBonifico ?? true);
  const [accettaContanti, setAccettaContanti] = useState(existingForm?.accettaContanti ?? false);
  const [iban, setIban] = useState(existingForm?.iban ?? DEFAULT_IBAN);
  const [beneficiario, setBeneficiario] = useState(existingForm?.beneficiario ?? DEFAULT_BENEFICIARIO);
  // Scadenza
  const parseCloseAt = (val: any): Date | undefined => {
    if (!val) return undefined;
    if (val?.toDate) return val.toDate();
    if (val instanceof Date) return val;
    return undefined;
  };
  const [closeAt, setCloseAt] = useState<Date | undefined>(parseCloseAt(existingForm?.closeAt));
  const [isSaving, setIsSaving] = useState(false);
  const [savedFormId, setSavedFormId] = useState<string | null>(existingForm?.id ?? null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'domande' | 'impostazioni'>('domande');
  const [aiDialogOpen, setAiDialogOpen] = useState(false);

  const addQuestion = () => {
    setQuestions(qs => [...qs, DEFAULT_QUESTION()]);
  };

  // Carica lo schema generato dall'AI nel builder (dopo approvazione)
  const handleAiApprove = (schema: Partial<FormSchema>) => {
    if (schema.title) setTitle(schema.title);
    if (schema.description) setDescription(schema.description);
    if (schema.questions && schema.questions.length > 0) {
      // Assicura che ogni domanda abbia un ID valido
      setQuestions(schema.questions.map(q => ({ ...q, id: q.id || nanoid(8) })));
    }
    if (schema.generateCollection !== undefined) setGenerateCollection(schema.generateCollection);
    if (schema.collectionTitle) setCollectionTitle(schema.collectionTitle);
    setActiveTab('domande');
  };

  const updateQuestion = useCallback((index: number, q: FormQuestion) => {
    setQuestions(qs => qs.map((old, i) => i === index ? q : old));
  }, []);

  const deleteQuestion = useCallback((index: number) => {
    setQuestions(qs => qs.filter((_, i) => i !== index));
  }, []);

  const moveUp = useCallback((index: number) => {
    if (index === 0) return;
    setQuestions(qs => {
      const arr = [...qs];
      [arr[index - 1], arr[index]] = [arr[index], arr[index - 1]];
      return arr;
    });
  }, []);

  const moveDown = useCallback((index: number) => {
    setQuestions(qs => {
      if (index === qs.length - 1) return qs;
      const arr = [...qs];
      [arr[index], arr[index + 1]] = [arr[index + 1], arr[index]];
      return arr;
    });
  }, []);

  // Firestore non accetta `undefined`: converte ricorsivamente undefined → null
  const sanitizeForFirestore = (value: unknown): unknown => {
    if (value === undefined) return null;
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(sanitizeForFirestore);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, sanitizeForFirestore(v)])
    );
  };

  const handleSave = async (status: 'draft' | 'active' = 'draft') => {
    if (!firestore || !user) return;
    if (!title.trim()) {
      toast({ title: 'Titolo obbligatorio', variant: 'destructive' });
      return;
    }
    if (questions.length === 0) {
      toast({ title: 'Aggiungi almeno una domanda', variant: 'destructive' });
      return;
    }

    setIsSaving(true);
    try {
      // Preserva eventuali opzioni o domande rimosse per non perdere le statistiche storiche
      const prevQuestionsById = new Map<string, FormQuestion>();
      for (const pq of existingForm?.questions ?? []) prevQuestionsById.set(pq.id, pq);
      for (const aq of existingForm?.archivedQuestions ?? []) prevQuestionsById.set(aq.id, aq);

      const questionsWithArchive = questions.map(q => {
        const prev = prevQuestionsById.get(q.id);
        if (!prev) return q;
        const currentOptIds = new Set((q.options ?? []).map(o => o.id));
        const prevAllOpts = [
          ...(prev.options ?? []),
          ...(prev.archivedOptions ?? []),
        ];
        const archivedOptsMap = new Map<string, (typeof prevAllOpts)[number]>();
        for (const o of prevAllOpts) {
          if (!currentOptIds.has(o.id) && !archivedOptsMap.has(o.id)) {
            archivedOptsMap.set(o.id, o);
          }
        }
        const archivedOptions = Array.from(archivedOptsMap.values());
        return archivedOptions.length > 0 ? { ...q, archivedOptions } : q;
      });

      const currentQuestionIds = new Set(questions.map(q => q.id));
      const archivedQuestions = Array.from(prevQuestionsById.values()).filter(
        pq => !currentQuestionIds.has(pq.id)
      );

      const sanitizedQuestions = sanitizeForFirestore(questionsWithArchive) as typeof questions;
      const sanitizedArchivedQuestions = sanitizeForFirestore(archivedQuestions) as typeof questions;
      const payload = {
        projectId,
        createdBy: user.uid,
        title: title.trim(),
        description: description.trim() || null,
        questions: sanitizedQuestions,
        archivedQuestions: sanitizedArchivedQuestions.length > 0 ? sanitizedArchivedQuestions : null,
        isPublic,
        allowAnonymous,
        allowPortalLogin,
        completelyAnonymous,
        generateCollection,
        collectionTitle: generateCollection ? (collectionTitle.trim() || title.trim()) : null,
        accettaBonifico,
        accettaContanti,
        iban: accettaBonifico ? iban : null,
        beneficiario: accettaBonifico ? beneficiario : null,
        closeAt: closeAt ?? null,
        status,
        updatedAt: serverTimestamp(),
      };

      let formId = savedFormId;
      if (formId) {
        await updateDoc(doc(firestore, 'forms', formId), payload);
      } else {
        const ref = await addDoc(collection(firestore, 'forms'), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        formId = ref.id;
        setSavedFormId(formId);
      }

      toast({
        title: status === 'active' ? 'Modulo pubblicato!' : 'Modulo salvato',
        description: status === 'active' ? 'Il link è ora condivisibile.' : 'Salvato come bozza.',
      });
      onSaved?.(formId!);
    } catch (e) {
      console.error(e);
      toast({ title: 'Errore nel salvataggio', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  const formUrl = savedFormId
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/f/${savedFormId}`
    : null;

  const copyLink = () => {
    if (!formUrl) return;
    navigator.clipboard.writeText(formUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* ── Header toolbar ── */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-primary" />
          <h2 className="font-semibold text-base">
            {existingForm ? 'Modifica Modulo' : 'Nuovo Modulo'}
          </h2>
          {savedFormId && (
            <Badge variant={existingForm?.status === 'active' ? 'default' : 'secondary'}>
              {existingForm?.status === 'active' ? 'Attivo' : 'Bozza'}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Pulsante AI */}
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 h-8 border-amber-300 text-amber-700 hover:bg-amber-50 hover:border-amber-400"
            onClick={() => setAiDialogOpen(true)}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Genera con AI
          </Button>
          {savedFormId && (
            <Button variant="outline" size="sm" className="gap-1.5 h-8" onClick={copyLink}>
              {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copiato!' : 'Copia link'}
            </Button>
          )}
          <Button variant="outline" size="sm" className="gap-1.5 h-8" onClick={() => handleSave('draft')} disabled={isSaving}>
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salva bozza
          </Button>
          <Button size="sm" className="gap-1.5 h-8" onClick={() => handleSave('active')} disabled={isSaving}>
            <Eye className="h-3.5 w-3.5" />
            Pubblica
          </Button>
        </div>
      </div>

      {/* ── Link pubblico (se già salvato e attivo) ── */}
      {formUrl && existingForm?.status === 'active' && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20">
          <Link2 className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs text-primary font-medium truncate flex-1">{formUrl}</span>
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={copyLink}>
            {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
          </Button>
        </div>
      )}

      {/* ── Tabs ── */}
      <div className="flex gap-2 border-b pb-0">
        {(['domande', 'impostazioni'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors capitalize -mb-px ${
              activeTab === tab
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab === 'domande' ? 'Domande' : 'Impostazioni'}
          </button>
        ))}
      </div>

      {/* ══ TAB: DOMANDE ══ */}
      {activeTab === 'domande' && (
        <div className="space-y-4">
          {/* Titolo e descrizione del form */}
          <Card>
            <CardContent className="pt-4 space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Titolo del modulo *</Label>
                <Input
                  id="form-title"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Es: Prenotazione pranzo sociale 2025"
                  className="text-base font-medium"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Descrizione (opzionale)</Label>
                <Textarea
                  id="form-description"
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Breve spiegazione del modulo..."
                  rows={2}
                  className="text-sm resize-none"
                />
              </div>
            </CardContent>
          </Card>

          {/* Lista domande */}
          <div className="space-y-3">
            {questions.map((q, i) => (
              <QuestionEditor
                key={q.id}
                question={q}
                index={i}
                total={questions.length}
                onChange={nq => updateQuestion(i, nq)}
                onDelete={() => deleteQuestion(i)}
                onMoveUp={() => moveUp(i)}
                onMoveDown={() => moveDown(i)}
              />
            ))}
          </div>

          <Button
            variant="outline"
            className="w-full border-dashed gap-2 h-10"
            onClick={addQuestion}
          >
            <Plus className="h-4 w-4" />
            Aggiungi domanda
          </Button>
        </div>
      )}

      {/* ══ TAB: IMPOSTAZIONI ══ */}
      {activeTab === 'impostazioni' && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <Settings className="h-4 w-4 text-primary" />
                Accesso e compilazione
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Modulo pubblico</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Accessibile tramite link condiviso
                  </p>
                </div>
                <Switch
                  id="form-public"
                  checked={isPublic}
                  onCheckedChange={setIsPublic}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Consenti compilazione anonima</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    I compilatori non devono avere un account
                  </p>
                </div>
                <Switch
                  id="form-anon"
                  checked={allowAnonymous}
                  onCheckedChange={setAllowAnonymous}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Accesso al portale post-invio</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Dopo l&apos;invio viene proposto il login al portale AC Chiari.
                    Disattiva durante fasi di test o per moduli solo anonimi.
                  </p>
                </div>
                <Switch
                  id="form-portal-login"
                  checked={allowPortalLogin}
                  disabled={completelyAnonymous}
                  onCheckedChange={setAllowPortalLogin}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Compilazione completamente anonima</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Salta il secondo passaggio di identificazione (nome, cognome, email, telefono) dopo l&apos;invio del modulo.
                  </p>
                </div>
                <Switch
                  id="form-completely-anon"
                  checked={completelyAnonymous}
                  onCheckedChange={setCompletelyAnonymous}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-500" />
                Raccolta automatica
              </CardTitle>
              <CardDescription className="text-xs">
                Dopo l'invio, le risposte verranno raccolte in una tabella riepilogativa
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Genera raccolta automatica</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Crea una tabella con riepilogo risposte e totali
                  </p>
                </div>
                <Switch
                  id="form-collection"
                  checked={generateCollection}
                  onCheckedChange={setGenerateCollection}
                />
              </div>

              {generateCollection && (
                <>
                  <Separator />
                  <div className="space-y-1.5">
                    <Label className="text-xs">Titolo della raccolta</Label>
                    <Input
                      id="form-collection-title"
                      value={collectionTitle}
                      onChange={e => setCollectionTitle(e.target.value)}
                      placeholder={title || 'Es: Riepilogo prenotazioni pranzo'}
                      className="h-8 text-sm"
                    />
                  </div>

                  {/* Spiegazione del flusso */}
                  <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 space-y-2">
                    <p className="text-xs font-semibold text-amber-800">Come funziona:</p>
                    <ul className="text-xs text-amber-700 space-y-1 list-disc list-inside">
                      <li>Dopo l'invio del modulo, il compilatore vedrà un riepilogo</li>
                      <li>Verrà chiesto se è iscritto al portale</li>
                      <li>
                        <strong>Sì → </strong>
                        Potrà accedere al suo account: la riga sarà collegata al profilo
                      </li>
                      <li>
                        <strong>No → </strong>
                        Inserirà nome + email come identificativo anonimo
                      </li>
                      <li>Il creatore vede tutte le righe nella dashboard risposte</li>
                    </ul>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* ── Card Pagamento ── */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <Banknote className="h-4 w-4 text-green-600" />
                Metodi di pagamento accettati
              </CardTitle>
              <CardDescription className="text-xs">
                Usati per la raccolta automatica in Iscrizioni
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Accetta bonifico</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">Pagamento tramite bonifico bancario</p>
                </div>
                <Switch id="form-bonifico" checked={accettaBonifico} onCheckedChange={setAccettaBonifico} />
              </div>
              {accettaBonifico && (
                <div className="space-y-3 pl-3 border-l-2 border-muted">
                  <div className="space-y-1.5">
                    <Label className="text-xs">IBAN</Label>
                    <Input
                      id="form-iban"
                      value={iban}
                      onChange={e => setIban(e.target.value.toUpperCase())}
                      placeholder="IT00X0000000000000000000000"
                      className="h-8 text-sm font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Beneficiario</Label>
                    <Input
                      id="form-beneficiario"
                      value={beneficiario}
                      onChange={e => setBeneficiario(e.target.value)}
                      placeholder="Es. Parrocchia di San Pancrazio"
                      className="h-8 text-sm"
                    />
                  </div>
                </div>
              )}
              <Separator />
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Accetta contanti</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">Pagamento in contanti al momento</p>
                </div>
                <Switch id="form-contanti" checked={accettaContanti} onCheckedChange={setAccettaContanti} />
              </div>
            </CardContent>
          </Card>

          {/* ── Card Scadenza ── */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <Calendar className="h-4 w-4 text-blue-600" />
                Scadenza accettazione risposte
              </CardTitle>
              <CardDescription className="text-xs">
                Il modulo verrà chiuso automaticamente dopo questa data. Sarà possibile riaprirlo manualmente.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Data ultima per le risposte</Label>
                <DatePicker date={closeAt} setDate={setCloseAt} />
              </div>
              {closeAt && (
                <p className="text-xs text-muted-foreground">
                  Il modulo si chiuderà automaticamente il {closeAt.toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' })}.
                </p>
              )}
              {closeAt && (
                <button
                  type="button"
                  className="text-xs text-destructive hover:underline"
                  onClick={() => setCloseAt(undefined)}
                >
                  Rimuovi scadenza
                </button>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── Dialog AI generator ── */}
      <AiFormGeneratorDialog
        open={aiDialogOpen}
        onOpenChange={setAiDialogOpen}
        onApprove={handleAiApprove}
      />
    </div>
  );
}

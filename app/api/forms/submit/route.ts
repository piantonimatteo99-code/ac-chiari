import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, initAdminApp } from '@/lib/firebase-admin';
import type { AnswerValue, FormSchema } from '@/src/types/form-types';

function computeTotal(form: FormSchema, answers: Record<string, AnswerValue>): number {
  let total = 0;
  for (const q of form.questions) {
    if (!q.options) continue;
    if (q.type === 'price_item') {
      const ans = answers[q.id];
      if (!ans) continue;
      if (q.allowQuantity) {
        const quantities = ans as Record<string, number>;
        for (const opt of q.options) {
          const price = typeof opt.price === 'number' ? opt.price : 0;
          if (price > 0 && quantities[opt.id]) {
            total += price * (quantities[opt.id] ?? 0);
          }
        }
      } else {
        const selectedIds = Array.isArray(ans) ? ans : [ans as string];
        for (const optId of selectedIds) {
          const opt = q.options.find(o => o.id === optId);
          const price = typeof opt?.price === 'number' ? opt.price : 0;
          if (price > 0) total += price;
        }
      }
    }
  }
  return total;
}

function buildSummaryLines(form: FormSchema, answers: Record<string, AnswerValue>) {
  return form.questions
    .map(q => {
      const ans = answers[q.id];
      if (ans == null) return null;
      if (q.type === 'quantity_picker' && q.options) {
        const quantities = ans as Record<string, number>;
        const lines = q.options
          .filter(o => (quantities[o.id] ?? 0) > 0)
          .map(o => `${o.label} × ${quantities[o.id]}`);
        return lines.length > 0 ? { label: q.label, value: lines.join(', ') } : null;
      }
      if (q.type === 'price_item' && q.options) {
        if (q.allowQuantity) {
          const quantities = ans as Record<string, number>;
          const lines = q.options
            .filter(o => (quantities[o.id] ?? 0) > 0)
            .map(o => {
              const sub = (o.price ?? 0) * (quantities[o.id] ?? 0);
              return `${o.label} × ${quantities[o.id]}${sub > 0 ? ` (€ ${sub.toFixed(2)})` : ''}`;
            });
          return lines.length > 0 ? { label: q.label, value: lines.join(', ') } : null;
        }
        const ids = Array.isArray(ans) ? ans : [ans as string];
        const val = ids.map(id => q.options?.find(o => o.id === id)?.label ?? id).join(', ');
        return val ? { label: q.label, value: val } : null;
      }
      if (['single_choice', 'select', 'multiple_choice'].includes(q.type)) {
        const ids = Array.isArray(ans) ? ans : [ans as string];
        const val = ids.map(id => q.options?.find(o => o.id === id)?.label ?? id).join(', ');
        return val ? { label: q.label, value: val } : null;
      }
      return ans !== '' && ans !== 0 ? { label: q.label, value: String(ans) } : null;
    })
    .filter(Boolean) as { label: string; value: string }[];
}

export async function POST(req: NextRequest) {
  try {
    initAdminApp();

    const body = await req.json();
    const { formId, answers } = body as {
      formId?: string;
      answers?: Record<string, AnswerValue>;
    };

    if (!formId || !answers || typeof answers !== 'object') {
      return NextResponse.json({ error: 'Dati del modulo mancanti' }, { status: 400 });
    }

    const formSnap = await adminDb.collection('forms').doc(formId).get();
    if (!formSnap.exists) {
      return NextResponse.json({ error: 'Modulo non trovato' }, { status: 404 });
    }

    const form = { id: formSnap.id, ...formSnap.data() } as FormSchema;
    if (form.status !== 'active') {
      return NextResponse.json({ error: 'Modulo non attivo' }, { status: 403 });
    }

    if (form.closeAt) {
      const closeDate = form.closeAt.toDate ? form.closeAt.toDate() : new Date(form.closeAt);
      if (closeDate < new Date()) {
        await adminDb.collection('forms').doc(formId).update({
          status: 'closed',
          updatedAt: FieldValue.serverTimestamp(),
        });
        return NextResponse.json({ error: 'Modulo scaduto' }, { status: 403 });
      }
    }

    // Validazione campi obbligatori
    for (const q of form.questions) {
      if (!q.required) continue;
      const ans = answers[q.id];
      const isEmpty = ans == null || ans === '' || (Array.isArray(ans) && ans.length === 0);
      if (isEmpty) {
        return NextResponse.json(
          { error: `Il campo "${q.label}" è obbligatorio.` },
          { status: 400 }
        );
      }
    }

    // Estrazione automatica nome, cognome, email, telefono dalle domande del modulo
    let extractedNome = '';
    let extractedCognome = '';
    let extractedEmail = '';
    let extractedPhone = '';

    for (const q of form.questions) {
      const val = answers[q.id];
      if (!val || typeof val !== 'string') continue;
      const trimmed = val.trim();
      if (!trimmed) continue;
      const lbl = (q.label || '').toLowerCase().trim();

      if (
        lbl === 'nome e cognome' ||
        lbl === 'cognome e nome' ||
        lbl.includes('nome e cognome') ||
        lbl.includes('nominativo')
      ) {
        if (!extractedNome) extractedNome = trimmed;
      } else if (lbl === 'nome' || lbl.startsWith('nome ') || lbl.endsWith(' nome') || lbl === 'il tuo nome') {
        if (!extractedNome) extractedNome = trimmed;
      } else if (lbl === 'cognome' || lbl.startsWith('cognome ') || lbl.endsWith(' cognome') || lbl === 'il tuo cognome') {
        if (!extractedCognome) extractedCognome = trimmed;
      } else if (q.type === 'email' || lbl.includes('email') || lbl.includes('e-mail')) {
        if (!extractedEmail) extractedEmail = trimmed;
      } else if (q.type === 'phone' || lbl.includes('telefono') || lbl.includes('cellulare') || lbl.includes('tel')) {
        if (!extractedPhone) extractedPhone = trimmed;
      }
    }

    const preSubmitDisplayName =
      extractedNome && extractedCognome
        ? `${extractedNome} ${extractedCognome}`
        : extractedNome || extractedCognome || null;

    const total = computeTotal(form, answers);
    const summaryLines = buildSummaryLines(form, answers);
    const summaryText = summaryLines.map(l => `${l.label}: ${l.value}`).join('\n') || null;
    const identSecret = randomUUID();
    const isCompletelyAnonymous = Boolean(form.completelyAnonymous);

    const responseRef = await adminDb.collection('form_responses').add({
      formId: form.id,
      projectId: form.projectId,
      userId: null,
      displayName: preSubmitDisplayName || null,
      email: extractedEmail || null,
      phone: extractedPhone || null,
      isAnonymous: !preSubmitDisplayName,
      answers,
      total: total > 0 ? total : null,
      summaryText,
      identSecret,
      submittedAt: FieldValue.serverTimestamp(),
    });

    let collectionRowId: string | null = null;
    let raccoltaId: string | null = null;

    if (form.generateCollection) {
      const existingSnap = await adminDb
        .collection('raccolte')
        .where('fromFormId', '==', form.id)
        .limit(1)
        .get();

      if (existingSnap.empty) {
        const raccoltaRef = await adminDb.collection('raccolte').add({
          nome: form.collectionTitle || form.title,
          tipo: 'standard',
          gruppiId: [],
          accettaBonifico: form.accettaBonifico ?? true,
          accettaContanti: form.accettaContanti ?? false,
          iban: form.iban ?? null,
          beneficiario: form.beneficiario ?? null,
          faseConferma: { attiva: false, importo: '0', dataFine: null, conclusa: false },
          faseCaparra: { attiva: false, importo: '0', dataFine: null, conclusa: false },
          faseSaldo: {
            attiva: true,
            importo: '0',
            dataFine: null,
            conclusa: false,
            tariffaFratelliAttiva: false,
            importoTariffaFratelli: '',
          },
          archived: false,
          confermatiIds: [],
          caparraPaidIds: [],
          saldoPaidIds: [],
          tesseratiIds: [],
          formCustomAmounts: {},
          createdAt: FieldValue.serverTimestamp(),
          fromFormId: form.id,
          projectId: form.projectId,
        });
        raccoltaId = raccoltaRef.id;

        if (form.projectId) {
          const projRef = adminDb.collection('progetti').doc(form.projectId);
          const projSnap = await projRef.get();
          if (projSnap.exists && !projSnap.data()?.raccoltaId) {
            await projRef.update({ raccoltaId: raccoltaRef.id });
          }
        }
      } else {
        raccoltaId = existingSnap.docs[0].id;
      }

      const rowRef = await adminDb.collection('form_collection_rows').add({
        formId: form.id,
        responseId: responseRef.id,
        raccoltaId: raccoltaId ?? null,
        userId: null,
        displayName:
          preSubmitDisplayName ||
          (isCompletelyAnonymous ? 'Anonimo' : 'In attesa di identificazione'),
        email: extractedEmail || null,
        phone: extractedPhone || null,
        summaryLines,
        total: total > 0 ? total : null,
        isAnonymous: !preSubmitDisplayName,
        createdAt: FieldValue.serverTimestamp(),
      });
      collectionRowId = rowRef.id;

      if (raccoltaId && preSubmitDisplayName) {
        await adminDb
          .collection('raccolte')
          .doc(raccoltaId)
          .update({
            [`externalSubmissions.${responseRef.id}`]: {
              displayName: preSubmitDisplayName,
              email: extractedEmail || null,
              phone: extractedPhone || null,
              total: total > 0 ? total : 0,
              responseId: responseRef.id,
              submittedAt: FieldValue.serverTimestamp(),
            },
          });
      }
    }

    // Per split pre-compilazione di Nome e Cognome nello step 2
    let firstName = extractedNome;
    let lastName = extractedCognome;
    if (firstName && !lastName && firstName.includes(' ')) {
      const parts = firstName.split(/\s+/);
      firstName = parts[0] ?? '';
      lastName = parts.slice(1).join(' ');
    }

    return NextResponse.json({
      responseId: responseRef.id,
      collectionRowId,
      raccoltaId,
      identSecret,
      total,
      extractedIdent: {
        firstName: firstName || '',
        lastName: lastName || '',
        name: preSubmitDisplayName || '',
        email: extractedEmail || '',
        phone: extractedPhone || '',
      },
      skipIdentification: !form.generateCollection || isCompletelyAnonymous,
    });
  } catch (error: any) {
    console.error('[api/forms/submit] Errore:', error);
    return NextResponse.json(
      { error: error?.message || "Errore nell'invio del modulo." },
      { status: 500 }
    );
  }
}

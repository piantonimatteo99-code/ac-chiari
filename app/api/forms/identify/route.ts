import { NextRequest, NextResponse } from 'next/server';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, initAdminApp } from '@/lib/firebase-admin';

export async function POST(req: NextRequest) {
  try {
    initAdminApp();

    const body = await req.json();
    const {
      mode,
      formId,
      responseId,
      collectionRowId,
      raccoltaId: passedRaccoltaId,
      identSecret,
      displayName,
      email,
      phone,
      idToken,
    } = body as {
      mode?: 'external' | 'login';
      formId?: string;
      responseId?: string;
      collectionRowId?: string | null;
      raccoltaId?: string | null;
      identSecret?: string;
      displayName?: string;
      email?: string;
      phone?: string;
      idToken?: string;
    };

    if (!formId || !responseId || (mode !== 'external' && mode !== 'login')) {
      return NextResponse.json({ error: 'Parametri mancanti' }, { status: 400 });
    }

    const respRef = adminDb.collection('form_responses').doc(responseId);
    const respSnap = await respRef.get();
    if (!respSnap.exists) {
      return NextResponse.json({ error: 'Risposta non trovata' }, { status: 404 });
    }

    const respData = respSnap.data()!;
    if (respData.formId !== formId) {
      return NextResponse.json({ error: 'Modulo non corrispondente' }, { status: 403 });
    }

    if (respData.identSecret && respData.identSecret !== identSecret) {
      return NextResponse.json({ error: 'Non autorizzato' }, { status: 403 });
    }

    const formSnap = await adminDb.collection('forms').doc(formId).get();
    if (!formSnap.exists) {
      return NextResponse.json({ error: 'Modulo non trovato' }, { status: 404 });
    }
    const formData = formSnap.data()!;

    // Risolvi raccoltaId anche se non passato dal client
    let raccoltaId = passedRaccoltaId ?? null;
    if (!raccoltaId && formData.generateCollection) {
      const existingSnap = await adminDb
        .collection('raccolte')
        .where('fromFormId', '==', formId)
        .limit(1)
        .get();
      if (!existingSnap.empty) {
        raccoltaId = existingSnap.docs[0].id;
      }
    }

    const total = typeof respData.total === 'number' ? respData.total : 0;

    if (mode === 'login') {
      if (!idToken) {
        return NextResponse.json({ error: 'Token di autenticazione mancante' }, { status: 401 });
      }

      let decoded: admin.auth.DecodedIdToken;
      try {
        decoded = await admin.auth().verifyIdToken(idToken);
      } catch {
        return NextResponse.json({ error: 'Token non valido o scaduto' }, { status: 401 });
      }

      const uid = decoded.uid;
      const userSnap = await adminDb.collection('users').doc(uid).get();
      const userData = userSnap.exists ? userSnap.data() : undefined;
      const userGroupId = userData?.groupId as string | undefined;
      const fullNameFromUser = userData
        ? `${userData.nome ?? ''} ${userData.cognome ?? ''}`.trim()
        : '';
      const resolvedDisplayName =
        fullNameFromUser ||
        (userData?.displayName as string | undefined) ||
        decoded.name ||
        decoded.email ||
        'Utente registrato';
      const resolvedEmail = (userData?.email as string | undefined) || decoded.email || null;

      const identData = {
        userId: uid,
        displayName: resolvedDisplayName,
        email: resolvedEmail,
        phone: (userData?.telefono as string | undefined) ?? respData.phone ?? null,
        isAnonymous: false,
      };

      await respRef.update(identData);

      if (collectionRowId) {
        await adminDb
          .collection('form_collection_rows')
          .doc(collectionRowId)
          .update({
            ...identData,
            ...(raccoltaId ? { raccoltaId } : {}),
          });
      }

      if (formData.generateCollection && raccoltaId) {
        const raccoltaUpdate: Record<string, any> = {
          confermatiIds: FieldValue.arrayUnion(uid),
        };
        if (userGroupId) raccoltaUpdate.gruppiId = FieldValue.arrayUnion(userGroupId);
        if (total > 0) raccoltaUpdate[`formCustomAmounts.${uid}`] = total;
        await adminDb.collection('raccolte').doc(raccoltaId).update(raccoltaUpdate);
      }

      return NextResponse.json({ success: true });
    }

    // mode === 'external'
    const cleanName = (displayName ?? '').trim();
    const cleanEmail = (email ?? '').trim() || null;
    const cleanPhone = (phone ?? '').trim() || null;

    if (!cleanName) {
      return NextResponse.json({ error: 'Inserisci nome e cognome.' }, { status: 400 });
    }
    if (!cleanEmail && !cleanPhone) {
      return NextResponse.json(
        { error: 'Inserisci almeno un recapito (email o telefono).' },
        { status: 400 }
      );
    }

    const identData = {
      userId: null,
      displayName: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      isAnonymous: false,
    };

    await respRef.update(identData);

    if (collectionRowId) {
      await adminDb
        .collection('form_collection_rows')
        .doc(collectionRowId)
        .update({
          ...identData,
          ...(raccoltaId ? { raccoltaId } : {}),
        });
    }

    if (formData.generateCollection && raccoltaId) {
      await adminDb
        .collection('raccolte')
        .doc(raccoltaId)
        .update({
          [`externalSubmissions.${responseId}`]: {
            displayName: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            total,
            responseId,
            submittedAt: FieldValue.serverTimestamp(),
          },
        });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[api/forms/identify] Errore:', error);
    return NextResponse.json(
      { error: error?.message || 'Errore nel salvataggio. Riprova.' },
      { status: 500 }
    );
  }
}

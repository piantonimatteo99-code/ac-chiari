import { NextRequest, NextResponse } from 'next/server';
import { adminDb, initAdminApp } from '@/lib/firebase-admin';
import * as admin from 'firebase-admin';

export const dynamic = 'force-dynamic';

/**
 * POST /api/notifications/clear
 *
 * Elimina TUTTE le notifiche personali (`userId === callerUid`) dell'utente autenticato
 * dalla collezione `notifiche`, in batch da 400 documenti.
 *
 * Risolve due limiti della cancellazione lato client:
 *  1. Il client carica solo le ultime 20 notifiche (`limit(20)`), quindi non vede né elimina quelle più vecchie.
 *  2. Le Firestore rules limitano `delete` ai soli admin: usando l'Admin SDK ogni utente
 *     può svuotare le proprie notifiche in sicurezza.
 */
export async function POST(req: NextRequest) {
  try {
    initAdminApp();

    const authHeader = req.headers.get('authorization');
    const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!idToken) {
      return NextResponse.json({ error: 'Non autenticato' }, { status: 401 });
    }

    let callerUid: string;
    try {
      const decoded = await admin.auth().verifyIdToken(idToken);
      callerUid = decoded.uid;
    } catch {
      return NextResponse.json({ error: 'Token non valido o scaduto' }, { status: 401 });
    }

    const BATCH_SIZE = 400;
    let deleted = 0;

    while (true) {
      const snap = await adminDb
        .collection('notifiche')
        .where('userId', '==', callerUid)
        .limit(BATCH_SIZE)
        .get();

      if (snap.empty) break;

      const batch = adminDb.batch();
      snap.docs.forEach(docSnap => batch.delete(docSnap.ref));
      await batch.commit();
      deleted += snap.size;

      if (snap.size < BATCH_SIZE) break;
    }

    return NextResponse.json({ success: true, deleted });
  } catch (error: any) {
    console.error('[notifications/clear] Error:', error);
    return NextResponse.json({ error: error.message || 'Errore interno' }, { status: 500 });
  }
}

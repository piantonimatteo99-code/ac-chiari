import { NextRequest, NextResponse } from 'next/server';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initAdminApp } from '@/lib/firebase-admin';
import { syncFutureEventsForUser, getAccessToken } from '@/lib/google-calendar-utils';

/**
 * GET /api/calendar/sync-settings?userId=xxx
 * Returns the list of groupIds the user has opted into syncing.
 */
export async function GET(request: NextRequest) {
  const userId = new URL(request.url).searchParams.get('userId');
  if (!userId) return NextResponse.json({ syncGroupIds: [] }, { status: 400 });

  try {
    initAdminApp();
    const db = getFirestore();
    const doc = await db.collection('users').doc(userId).collection('private').doc('google-calendar').get();
    const syncGroupIds: string[] = doc.exists ? (doc.data()?.syncGroupIds ?? []) : [];
    return NextResponse.json({ syncGroupIds });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * PUT /api/calendar/sync-settings
 * Body: { userId, syncGroupIds: string[] }
 * Saves the user's group sync preferences.
 * Also mirrors to calendarSubscriptions/{userId} for efficient broadcast querying.
 */
export async function PUT(request: NextRequest) {
  try {
    const { userId, syncGroupIds } = await request.json();
    if (!userId || !Array.isArray(syncGroupIds)) {
      return NextResponse.json({ error: 'userId e syncGroupIds sono obbligatori' }, { status: 400 });
    }

    initAdminApp();
    const db = getFirestore();

    // Read the current syncGroupIds BEFORE updating (to detect newly added groups)
    const oldPrivateDoc = await db
      .collection('users').doc(userId)
      .collection('private').doc('google-calendar').get();
    const oldSyncGroupIds: string[] = oldPrivateDoc.exists
      ? (oldPrivateDoc.data()?.syncGroupIds ?? [])
      : [];

    // Save on the user's private google-calendar doc
    await db.collection('users').doc(userId).collection('private').doc('google-calendar').set(
      { syncGroupIds },
      { merge: true }
    );

    // Mirror to top-level collection for efficient broadcast queries
    const calDoc = await db.collection('users').doc(userId).collection('private').doc('google-calendar').get();
    const connected = calDoc.exists && calDoc.data()?.connected === true;
    await db.collection('calendarSubscriptions').doc(userId).set(
      { uid: userId, connected, syncGroupIds },
      { merge: true }
    );

    // For every newly added group, push future events to the user's Google Calendar
    // This runs fire-and-forget so the API response is immediate
    if (connected) {
      const newlyAdded = (syncGroupIds as string[]).filter(gid => !oldSyncGroupIds.includes(gid));
      if (newlyAdded.length > 0) {
        syncFutureEventsForUser(userId, newlyAdded).catch(err =>
          console.warn(`[sync-settings] Partial initial sync failed for ${userId}:`, err)
        );
      }

      // For every removed group, delete its future events from Google Calendar
      const removed = oldSyncGroupIds.filter(gid => !(syncGroupIds as string[]).includes(gid));
      if (removed.length > 0) {
        removeEventsForGroups(userId, removed).catch(err =>
          console.warn(`[sync-settings] Failed to remove desynced events for ${userId}:`, err)
        );
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * Deletes from the user's Google Calendar all FUTURE events
 * belonging to the given (now desynced) groupIds.
 *
 * Safety rules:
 *  - Only events with extendedProperties.private.source === 'ac-chiari' are deleted.
 *  - Past events are never touched (timeMin = now).
 *  - If an event title/date matches a group being removed but NOT via extendedProperties
 *    (e.g. it was added before the property was introduced), we cross-check against
 *    Firestore to avoid deleting personal events with coincidental titles.
 */
async function removeEventsForGroups(userId: string, removedGroupIds: string[]): Promise<void> {
  if (!removedGroupIds.length) return;

  initAdminApp();
  const db = getFirestore();
  const accessToken = await getAccessToken(userId);

  const now = new Date();
  const timeMax = new Date(now.getFullYear() + 2, 11, 31);

  // Fetch events that may have been pushed by AC Chiari for the removed groups
  const eventsSnap = await db.collection('eventi')
    .where('startDate', '>=', Timestamp.fromDate(now))
    .get();

  // Build a set of (title, startDate Rome) keys for events from the removed groups
  const toRomeDateStr = (d: Date) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(d);

  type EventKey = string;
  const keysToDelete = new Set<EventKey>();

  for (const snap of eventsSnap.docs) {
    const data = snap.data();
    const groupIds: string[] = data.groupIds ?? [];
    if (!groupIds.some(gid => removedGroupIds.includes(gid))) continue;
    const startDate: Date = data.startDate?.toDate ? data.startDate.toDate() : new Date(data.startDate);
    const title = (data.title ?? '').trim().toLowerCase();
    const allDay = !!data.allDay;
    const key = allDay
      ? `${title}|allday|${toRomeDateStr(startDate)}`
      : `${title}|${Math.round(startDate.getTime() / (2 * 60 * 1000))}`;
    keysToDelete.add(key);
  }

  if (keysToDelete.size === 0) return;

  // List user's future GCal events
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.searchParams.set('timeMin', now.toISOString());
  url.searchParams.set('timeMax', timeMax.toISOString());
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('maxResults', '1000');
  url.searchParams.set('orderBy', 'startTime');

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`[removeEventsForGroups] GCal list error for ${userId}: ${errText}`);
  }

  const data = await res.json();
  const items: Record<string, any>[] = data.items ?? [];

  for (const item of items) {
    // Safety: only delete events explicitly tagged as ac-chiari
    const extSource = item.extendedProperties?.private?.source;
    if (extSource !== 'ac-chiari') continue;

    const title = ((item.summary as string) ?? '').trim().toLowerCase();
    const start = item.start as Record<string, string> | undefined;
    const allDay = !!start?.date;
    const key = allDay
      ? `${title}|allday|${start?.date ?? ''}`
      : `${title}|${Math.round(new Date(start?.dateTime ?? 0).getTime() / (2 * 60 * 1000))}`;

    if (!keysToDelete.has(key)) continue;

    // Delete the event from Google Calendar
    const delRes = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${item.id}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
      console.warn(`[removeEventsForGroups] Failed to delete GCal event ${item.id} for ${userId}: ${delRes.status}`);
    }
  }
}

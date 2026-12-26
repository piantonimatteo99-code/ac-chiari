import {
  collection,
  addDoc,
  getDocs,
  doc,
  updateDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  Timestamp,
  Unsubscribe,
  writeBatch,
  deleteField,
} from 'firebase/firestore';
import { initializeFirebase } from '@/src/firebase';

const { firestore: db } = initializeFirebase();

export type FeedbackType = 'Miglioramento' | 'Problema';
export type FeedbackStatus = 'Nuovo' | 'In corso' | 'Risolto' | 'Rifiutato';
export type FeedbackPriority = 'Da valutare' | 'Bassa' | 'Media' | 'Alta';
export type FeedbackRole = 'user' | 'admin';

export interface Feedback {
  id?: string;
  userId: string;
  userEmail: string;
  userName?: string;
  type: FeedbackType;
  description: string;
  url: string;
  imageUrl?: string;
  driveFileId?: string;
  status: FeedbackStatus;
  priority: FeedbackPriority;
  createdAt: Timestamp | Date | any;
  // Ticket / chat fields
  hasAdminReplied?: boolean;
  unreadByUser?: boolean;
  unreadByAdmin?: boolean;
  lastMessageAt?: Timestamp | Date | any;
  lastMessageBy?: FeedbackRole;
  lastMessageText?: string;
  closedBy?: FeedbackRole;
  closedAt?: Timestamp | Date | any;
  // Independent visibility / archival per party
  archivedByAdmin?: boolean;
  deletedByUser?: boolean;
}

export interface FeedbackMessage {
  id?: string;
  senderId: string;
  senderName: string;
  senderRole: FeedbackRole;
  text: string;
  createdAt: Timestamp | Date | any;
}

const COLLECTION_NAME = 'feedbacks';
const MESSAGES_SUBCOLLECTION = 'messages';

function normalizeFeedback(id: string, data: Record<string, any>): Feedback {
  return {
    ...data,
    id,
    createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : data.createdAt || new Date(),
    lastMessageAt: data.lastMessageAt?.toDate ? data.lastMessageAt.toDate() : data.lastMessageAt,
    closedAt: data.closedAt?.toDate ? data.closedAt.toDate() : data.closedAt,
  } as Feedback;
}

export const addFeedback = async (
  userId: string,
  userEmail: string,
  userName: string | undefined,
  type: FeedbackType,
  description: string,
  url: string,
  imageUrl?: string,
  driveFileId?: string
): Promise<string> => {
  try {
    const feedbackData: Omit<Feedback, 'id'> = {
      userId,
      userEmail,
      userName: userName || '',
      type,
      description,
      url,
      ...(imageUrl ? { imageUrl } : {}),
      ...(driveFileId ? { driveFileId } : {}),
      status: 'Nuovo',
      priority: 'Da valutare',
      createdAt: Timestamp.now(),
      hasAdminReplied: false,
      unreadByUser: false,
      unreadByAdmin: true,
      archivedByAdmin: false,
      deletedByUser: false,
    };
    const docRef = await addDoc(collection(db, COLLECTION_NAME), feedbackData);
    return docRef.id;
  } catch (error) {
    console.error('Error adding feedback: ', error);
    throw error;
  }
};

export const getFeedbacks = async (): Promise<Feedback[]> => {
  try {
    const q = query(collection(db, COLLECTION_NAME), orderBy('createdAt', 'desc'));
    const querySnapshot = await getDocs(q);

    return querySnapshot.docs.map((d) => normalizeFeedback(d.id, d.data()));
  } catch (error) {
    console.error('Error getting feedbacks: ', error);
    throw error;
  }
};

export const subscribeUserFeedbacks = (
  userId: string,
  onChange: (items: Feedback[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('userId', '==', userId)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => normalizeFeedback(d.id, d.data()))
        .filter((f) => !f.deletedByUser)
        .sort((a, b) => {
          const aTime = a.createdAt instanceof Date ? a.createdAt.getTime() : 0;
          const bTime = b.createdAt instanceof Date ? b.createdAt.getTime() : 0;
          return bTime - aTime;
        });
      onChange(items);
    },
    (err) => {
      console.error('Error subscribing user feedbacks:', err);
      onError?.(err);
    }
  );
};

export const subscribeAllFeedbacks = (
  onChange: (items: Feedback[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const q = query(collection(db, COLLECTION_NAME), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => normalizeFeedback(d.id, d.data()));
      onChange(items);
    },
    (err) => {
      console.error('Error subscribing all feedbacks:', err);
      onError?.(err);
    }
  );
};

export const subscribeFeedbackMessages = (
  feedbackId: string,
  onChange: (messages: FeedbackMessage[]) => void,
  onError?: (err: Error) => void
): Unsubscribe => {
  const q = query(
    collection(db, COLLECTION_NAME, feedbackId, MESSAGES_SUBCOLLECTION),
    orderBy('createdAt', 'asc')
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const msgs = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          ...data,
          id: d.id,
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : data.createdAt || new Date(),
        } as FeedbackMessage;
      });
      onChange(msgs);
    },
    (err) => {
      console.error('Error subscribing feedback messages:', err);
      onError?.(err);
    }
  );
};

export const sendFeedbackMessage = async (
  feedbackId: string,
  params: {
    senderId: string;
    senderName: string;
    senderRole: FeedbackRole;
    text: string;
    currentStatus?: FeedbackStatus;
  }
): Promise<void> => {
  const trimmed = params.text.trim();
  if (!trimmed) return;

  const now = Timestamp.now();
  const batch = writeBatch(db);

  const msgRef = doc(collection(db, COLLECTION_NAME, feedbackId, MESSAGES_SUBCOLLECTION));
  batch.set(msgRef, {
    senderId: params.senderId,
    senderName: params.senderName,
    senderRole: params.senderRole,
    text: trimmed,
    createdAt: now,
  });

  const feedbackRef = doc(db, COLLECTION_NAME, feedbackId);
  const updatePayload: Record<string, any> = {
    lastMessageAt: now,
    lastMessageBy: params.senderRole,
    lastMessageText: trimmed.slice(0, 120),
  };

  if (params.senderRole === 'admin') {
    updatePayload.hasAdminReplied = true;
    updatePayload.unreadByUser = true;
    updatePayload.unreadByAdmin = false;
    if (params.currentStatus === 'Nuovo') {
      updatePayload.status = 'In corso';
    }
  } else {
    updatePayload.unreadByAdmin = true;
    updatePayload.unreadByUser = false;
  }

  batch.update(feedbackRef, updatePayload);
  await batch.commit();
};

export const markFeedbackRead = async (feedbackId: string, role: FeedbackRole): Promise<void> => {
  const feedbackRef = doc(db, COLLECTION_NAME, feedbackId);
  await updateDoc(feedbackRef, role === 'user' ? { unreadByUser: false } : { unreadByAdmin: false });
};

export const closeFeedback = async (
  feedbackId: string,
  closedBy: FeedbackRole,
  status: 'Risolto' | 'Rifiutato' = 'Risolto'
): Promise<void> => {
  const feedbackRef = doc(db, COLLECTION_NAME, feedbackId);
  await updateDoc(feedbackRef, {
    status,
    closedBy,
    closedAt: Timestamp.now(),
    ...(closedBy === 'user' ? { unreadByAdmin: true } : { unreadByUser: true }),
  });
};

export const archiveFeedbackByAdmin = async (
  feedback: Feedback,
  archived: boolean = true
): Promise<void> => {
  if (!feedback.id) return;
  const feedbackRef = doc(db, COLLECTION_NAME, feedback.id);
  await updateDoc(feedbackRef, {
    archivedByAdmin: archived,
    ...(archived ? { unreadByAdmin: false } : {}),
  });

  if (archived && feedback.deletedByUser && feedback.driveFileId) {
    await cleanupDriveScreenshot(feedback.id, feedback.driveFileId);
  }
};

export const deleteFeedbackByUser = async (feedback: Feedback): Promise<void> => {
  if (!feedback.id) return;
  const feedbackRef = doc(db, COLLECTION_NAME, feedback.id);
  await updateDoc(feedbackRef, {
    deletedByUser: true,
    unreadByUser: false,
  });

  if (feedback.archivedByAdmin && feedback.driveFileId) {
    await cleanupDriveScreenshot(feedback.id, feedback.driveFileId);
  }
};

async function cleanupDriveScreenshot(feedbackId: string, driveFileId: string): Promise<void> {
  try {
    await fetch('/api/drive/delete-segnalazione', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId: driveFileId }),
    });
    await updateDoc(doc(db, COLLECTION_NAME, feedbackId), {
      imageUrl: deleteField(),
      driveFileId: deleteField(),
    });
  } catch (err) {
    console.warn('Impossibile eliminare immagine da Drive:', err);
  }
}

export const updateFeedbackData = async (
  feedbackId: string,
  dataToUpdate: Partial<Omit<Feedback, 'id' | 'createdAt'>>
): Promise<void> => {
  try {
    const feedbackRef = doc(db, COLLECTION_NAME, feedbackId);
    await updateDoc(feedbackRef, dataToUpdate);
  } catch (error) {
    console.error('Error updating feedback: ', error);
    throw error;
  }
};

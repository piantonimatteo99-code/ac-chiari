'use client';

import React, { DependencyList, createContext, useContext, ReactNode, useMemo, useState, useEffect, useCallback } from 'react';
import { FirebaseApp } from 'firebase/app';
import { Firestore, doc, onSnapshot } from 'firebase/firestore';
import { Auth, User, onAuthStateChanged } from 'firebase/auth';
import { FirebaseStorage } from 'firebase/storage';
import { Functions } from 'firebase/functions';

const IMPERSONATION_STORAGE_KEY = 'ac_impersonated_user';

export interface ImpersonatedUserInfo {
  uid: string;
  email: string | null;
  displayName: string | null;
}

interface FirebaseProviderProps {
  children: ReactNode;
  firebaseApp: FirebaseApp;
  firestore: Firestore;
  auth: Auth;
  storage: FirebaseStorage;
  functions: Functions;
}

// Internal state for user authentication
interface UserAuthState {
  user: User | null;
  isUserLoading: boolean;
  userError: Error | null;
}

// Combined state for the Firebase context
export interface FirebaseContextState {
  areServicesAvailable: boolean; // True if core services (app, firestore, auth instance) are provided
  firebaseApp: FirebaseApp | null;
  firestore: Firestore | null;
  auth: Auth | null; // The Auth service instance
  storage: FirebaseStorage | null;
  functions: Functions | null;
  // User authentication state (effective user — impersonated if active, otherwise realUser)
  user: User | null;
  isUserLoading: boolean; // True during initial auth check
  userError: Error | null; // Error from auth listener
  // Admin impersonation state
  realUser: User | null;
  isRealAdmin: boolean;
  isImpersonating: boolean;
  impersonatedUser: ImpersonatedUserInfo | null;
  startImpersonation: (target: ImpersonatedUserInfo) => void;
  stopImpersonation: () => void;
}

// Return type for useFirebase()
export interface FirebaseServicesAndUser {
  firebaseApp: FirebaseApp;
  firestore: Firestore;
  auth: Auth;
  storage: FirebaseStorage;
  functions: Functions;
  user: User | null;
  isUserLoading: boolean;
  userError: Error | null;
}

// Return type for useUser() - specific to user auth state
export interface UserHookResult { // Renamed from UserAuthHookResult for consistency if desired, or keep as UserAuthHookResult
  user: User | null;
  isUserLoading: boolean;
  userError: Error | null;
}

// React Context
export const FirebaseContext = createContext<FirebaseContextState | undefined>(undefined);

/**
 * FirebaseProvider manages and provides Firebase services and user authentication state.
 */
export const FirebaseProvider: React.FC<FirebaseProviderProps> = ({
  children,
  firebaseApp,
  firestore,
  auth,
  storage,
  functions,
}) => {
  const [userAuthState, setUserAuthState] = useState<UserAuthState>({
    user: null,
    isUserLoading: true, // Start loading until first auth event
    userError: null,
  });

  const [isRealAdmin, setIsRealAdmin] = useState(false);
  const [isRealRoleLoading, setIsRealRoleLoading] = useState(true);
  const [impersonatedUser, setImpersonatedUser] = useState<ImpersonatedUserInfo | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = sessionStorage.getItem(IMPERSONATION_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as ImpersonatedUserInfo) : null;
    } catch {
      return null;
    }
  });

  // Effect to subscribe to Firebase auth state changes
  useEffect(() => {
    if (!auth) { // If no Auth service instance, cannot determine user state
      setUserAuthState({ user: null, isUserLoading: false, userError: new Error("Auth service not provided.") });
      return;
    }

    setUserAuthState({ user: null, isUserLoading: true, userError: null }); // Reset on auth instance change

    const unsubscribe = onAuthStateChanged(
      auth,
      (firebaseUser) => { // Auth state determined
        setUserAuthState({ user: firebaseUser, isUserLoading: false, userError: null });
        if (!firebaseUser) {
          setIsRealAdmin(false);
          setIsRealRoleLoading(false);
          setImpersonatedUser(null);
          if (typeof window !== 'undefined') {
            sessionStorage.removeItem(IMPERSONATION_STORAGE_KEY);
          }
        }
      },
      (error) => { // Auth listener error
        console.error("FirebaseProvider: onAuthStateChanged error:", error);
        setUserAuthState({ user: null, isUserLoading: false, userError: error });
      }
    );
    return () => unsubscribe(); // Cleanup
  }, [auth]); // Depends on the auth instance

  // Verify real user's admin role from Firestore
  useEffect(() => {
    const realUser = userAuthState.user;
    if (!realUser || !firestore) {
      setIsRealAdmin(false);
      setIsRealRoleLoading(false);
      return;
    }

    setIsRealRoleLoading(true);
    const userRef = doc(firestore, 'users', realUser.uid);
    const unsubscribe = onSnapshot(
      userRef,
      (snap) => {
        const data = snap.data();
        const adminFlag = Array.isArray(data?.roles) && data.roles.includes('admin');
        setIsRealAdmin(adminFlag);
        setIsRealRoleLoading(false);
        if (!adminFlag) {
          setImpersonatedUser(null);
          if (typeof window !== 'undefined') {
            sessionStorage.removeItem(IMPERSONATION_STORAGE_KEY);
          }
        }
      },
      () => {
        setIsRealAdmin(false);
        setIsRealRoleLoading(false);
      }
    );
    return () => unsubscribe();
  }, [userAuthState.user, firestore]);

  const stopImpersonation = useCallback(() => {
    setImpersonatedUser(null);
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem(IMPERSONATION_STORAGE_KEY);
    }
  }, []);

  const startImpersonation = useCallback(
    (target: ImpersonatedUserInfo) => {
      if (!isRealAdmin || !userAuthState.user) return;
      if (target.uid === userAuthState.user.uid) {
        stopImpersonation();
        return;
      }
      setImpersonatedUser(target);
      if (typeof window !== 'undefined') {
        sessionStorage.setItem(IMPERSONATION_STORAGE_KEY, JSON.stringify(target));
      }
    },
    [isRealAdmin, userAuthState.user, stopImpersonation]
  );

  const isImpersonating = Boolean(
    isRealAdmin && impersonatedUser && userAuthState.user && impersonatedUser.uid !== userAuthState.user.uid
  );

  const effectiveUser = useMemo((): User | null => {
    const realUser = userAuthState.user;
    if (!realUser) return null;
    if (!isImpersonating || !impersonatedUser) return realUser;

    return new Proxy(realUser, {
      get(target, prop) {
        if (prop === 'uid') return impersonatedUser.uid;
        if (prop === 'email') return impersonatedUser.email ?? target.email;
        if (prop === 'displayName') return impersonatedUser.displayName ?? target.displayName;
        if (prop === 'emailVerified') return true;
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  }, [userAuthState.user, isImpersonating, impersonatedUser]);

  // If we have a persisted impersonation target, wait for the real admin role check before rendering
  const effectiveIsUserLoading =
    userAuthState.isUserLoading || (Boolean(impersonatedUser) && Boolean(userAuthState.user) && isRealRoleLoading);

  // Memoize the context value
  const contextValue = useMemo((): FirebaseContextState => {
    const servicesAvailable = !!(firebaseApp && firestore && auth && storage && functions);
    return {
      areServicesAvailable: servicesAvailable,
      firebaseApp: servicesAvailable ? firebaseApp : null,
      firestore: servicesAvailable ? firestore : null,
      auth: servicesAvailable ? auth : null,
      storage: servicesAvailable ? storage : null,
      functions: servicesAvailable ? functions : null,
      user: effectiveUser,
      isUserLoading: effectiveIsUserLoading,
      userError: userAuthState.userError,
      realUser: userAuthState.user,
      isRealAdmin,
      isImpersonating,
      impersonatedUser: isImpersonating ? impersonatedUser : null,
      startImpersonation,
      stopImpersonation,
    };
  }, [
    firebaseApp,
    firestore,
    auth,
    storage,
    functions,
    effectiveUser,
    effectiveIsUserLoading,
    userAuthState.userError,
    userAuthState.user,
    isRealAdmin,
    isImpersonating,
    impersonatedUser,
    startImpersonation,
    stopImpersonation,
  ]);

  return (
    <FirebaseContext.Provider value={contextValue}>
      {children}
    </FirebaseContext.Provider>
  );
};

/**
 * Hook to access core Firebase services and user authentication state.
 * Throws error if core services are not available or used outside provider.
 */
export const useFirebase = (): FirebaseServicesAndUser => {
  const context = useContext(FirebaseContext);

  if (context === undefined) {
    throw new Error('useFirebase must be used within a FirebaseProvider.');
  }

  if (!context.areServicesAvailable || !context.firebaseApp || !context.firestore || !context.auth || !context.storage || !context.functions) {
    throw new Error('Firebase core services not available. Check FirebaseProvider props.');
  }

  return {
    firebaseApp: context.firebaseApp,
    firestore: context.firestore,
    auth: context.auth,
    storage: context.storage,
    functions: context.functions,
    user: context.user,
isUserLoading: context.isUserLoading,
    userError: context.userError,
  };
};

/** Hook to access Firebase Auth instance. */
export const useAuth = (): Auth => {
  const { auth } = useFirebase();
  if (!auth) throw new Error("Auth service is not available.");
  return auth;
};

/** Hook to access Firestore instance. */
export const useFirestore = (): Firestore => {
  const { firestore } = useFirebase();
  if (!firestore) throw new Error("Firestore service is not available.");
  return firestore;
};

/** Hook to access Firebase Storage instance. */
export const useStorage = (): FirebaseStorage => {
    const { storage } = useFirebase();
    if (!storage) throw new Error("Storage service is not available.");
    return storage;
}

/** Hook to access Firebase App instance. */
export const useFirebaseApp = (): FirebaseApp => {
  const { firebaseApp } = useFirebase();
  if (!firebaseApp) throw new Error("FirebaseApp is not available.");
  return firebaseApp;
};

type MemoFirebase <T> = T & {__memo?: boolean};

export function useMemoFirebase<T>(factory: () => T, deps: DependencyList): T | (MemoFirebase<T>) {
  const memoized = useMemo(factory, deps);
  
  if(typeof memoized !== 'object' || memoized === null) return memoized;
  (memoized as MemoFirebase<T>).__memo = true;
  
  return memoized;
}

/**
 * Hook specifically for accessing the authenticated user's state.
 * This provides the User object, loading status, and any auth errors.
 * @returns {UserHookResult} Object with user, isUserLoading, userError.
 */
export const useUser = (): UserHookResult => { // Renamed from useAuthUser
  const context = useContext(FirebaseContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a FirebaseProvider.');
  }
  const { user, isUserLoading, userError } = context; 
  return { user, isUserLoading, userError };
};

/**
 * Hook for admin user impersonation ("Visualizza come utente").
 * Only active when the real authenticated user has the 'admin' role.
 */
export const useImpersonation = () => {
  const context = useContext(FirebaseContext);
  if (context === undefined) {
    throw new Error('useImpersonation must be used within a FirebaseProvider.');
  }
  return {
    isImpersonating: context.isImpersonating,
    realUser: context.realUser,
    isRealAdmin: context.isRealAdmin,
    impersonatedUser: context.impersonatedUser,
    startImpersonation: context.startImpersonation,
    stopImpersonation: context.stopImpersonation,
  };
};

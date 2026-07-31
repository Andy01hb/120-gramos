import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, updateProfile as firebaseUpdateProfile } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { getUser, updateUser } from '../lib/firestore';
import type { AppUser, UserRole } from '../types';

interface AuthContextValue {
  user: AppUser | null;
  loading: boolean;
  previewMode: boolean;
  isAdmin: boolean;
  isEmployee: boolean;
  isStaff: boolean;
  setPreviewMode: (val: boolean) => void;
  logout: () => Promise<void>;
  updateName: (name: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  previewMode: false,
  isAdmin: false,
  isEmployee: false,
  isStaff: false,
  setPreviewMode: () => {},
  logout: async () => {},
  updateName: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      try {
        if (firebaseUser) {
          const appUser = await getUser(firebaseUser.uid);
          if (appUser) {
            if (!cancelled) setUser(appUser);
          } else {
            if (!cancelled) setUser({
              uid: firebaseUser.uid,
              name: firebaseUser.displayName ?? firebaseUser.email?.split('@')[0] ?? 'Usuario',
              email: firebaseUser.email ?? '',
              role: 'customer',
              pushToken: null,
              createdAt: new Date(),
            });
          }
        } else {
          if (!cancelled) { setUser(null); setPreviewMode(false); }
        }
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // El claim de rol vive en el ID token hasta una hora. Si el documento del
  // usuario dice un rol distinto al del token, el token está viejo: lo forzamos.
  useEffect(() => {
    if (!user?.uid) return;

    const unsubscribe = onSnapshot(doc(db, 'users', user.uid), async (snap) => {
      try {
        const docRole = (snap.data()?.role as UserRole) ?? 'customer';
        const current = auth.currentUser;
        if (!current) return;

        // Este es justo el camino del token revocado que este efecto existe
        // para manejar: getIdTokenResult() rechaza si el token ya no es
        // válido. Sin este try/catch, ese rechazo quedaba como una promesa
        // sin manejar dentro del callback async de onSnapshot.
        const token = await current.getIdTokenResult();
        const claimRole = (token.claims.role as UserRole) ?? 'customer';

        if (docRole !== claimRole) {
          await current.getIdToken(true); // refresco forzado
        }
        setUser(prev => (prev && prev.role !== docRole ? { ...prev, role: docRole } : prev));
      } catch {
        // Token revocado o refresco fallido: no hay nada accionable aquí más
        // que no tumbar el proceso. El próximo evento de auth (o un refresco
        // manual) reintentará.
      }
    });

    return unsubscribe;
  }, [user?.uid]);

  const isAdmin = user?.role === 'admin';
  const isEmployee = user?.role === 'employee';
  const isStaff = isAdmin || isEmployee;

  const logout = async () => {
    setPreviewMode(false);
    await signOut(auth);
  };

  const updateName = async (name: string) => {
    if (!user || !auth.currentUser) return;
    await updateUser(user.uid, { name });
    await firebaseUpdateProfile(auth.currentUser, { displayName: name });
    setUser(prev => prev ? { ...prev, name } : null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, previewMode, isAdmin, isEmployee, isStaff, setPreviewMode, logout, updateName }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db } from './db/dexie';
import { supabase } from './lib/supabase';
import type { Family, Profile } from './types/domain';
import { LoginPage } from './pages/LoginPage';
import { FamiliesPage } from './pages/FamiliesPage';
import { FamilyDetailPage } from './pages/FamilyDetailPage';
import { AgeFilterPage } from './pages/AgeFilterPage';
import { DelegatesPage } from './pages/DelegatesPage';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [selectedFamily, setSelectedFamily] = useState<Family | null>(null);
  const [view, setView] = useState<'families' | 'ages' | 'delegates'>('families');
  const [loading, setLoading] = useState(true);

  const loadSessionAndProfile = useCallback(async (currentSession: Session | null) => {
    setSession(currentSession);
    if (!currentSession) {
      setProfile(null);
      setLoading(false);
      return;
    }

    const cached = await db.profiles.get(currentSession.user.id);
    if (cached) {
      setProfile(cached);
    }

    if (navigator.onLine) {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, is_active')
        .eq('id', currentSession.user.id)
        .single();

      if (!error && data) {
        const prof = data as Profile;
        await db.profiles.put(prof);
        setProfile(prof);
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => loadSessionAndProfile(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setTimeout(() => {
        void loadSessionAndProfile(nextSession);
      }, 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadSessionAndProfile]);

  if (loading) {
    return (
      <div dir="rtl" className="min-h-screen flex items-center justify-center bg-slate-100">
        جاري التحميل...
      </div>
    );
  }

  if (!session) {
    return (
      <LoginPage
        onSuccess={() =>
          void supabase.auth.getSession().then(({ data }) => loadSessionAndProfile(data.session))
        }
      />
    );
  }

  if (!profile || !profile.is_active) {
    return (
      <div dir="rtl" className="min-h-screen flex flex-col items-center justify-center p-4 bg-slate-100 gap-4">
        <p className="text-lg font-bold text-red-700">حسابك غير مفعل أو بانتظار اعتماد المندوب.</p>
        <button
          type="button"
          onClick={() => void supabase.auth.signOut()}
          className="min-h-[48px] px-5 rounded-xl bg-slate-800 text-white font-semibold"
        >
          تسجيل الخروج
        </button>
      </div>
    );
  }

  if (selectedFamily) {
    return <FamilyDetailPage family={selectedFamily} onBack={() => setSelectedFamily(null)} />;
  }

  const isAdmin = profile.role === 'admin';
  const canEdit = isAdmin || profile.role === 'assistant';

  if (view === 'ages') {
    return <AgeFilterPage onBack={() => setView('families')} />;
  }

  if (view === 'delegates' && isAdmin) {
    return <DelegatesPage currentUser={profile} onBack={() => setView('families')} />;
  }

  return (
    <FamiliesPage
      canEdit={canEdit}
      isAdmin={isAdmin}
      onSelectFamily={setSelectedFamily}
      onOpenAgeFilter={() => setView('ages')}
      onOpenDelegates={() => setView('delegates')}
      onLogout={() => void supabase.auth.signOut()}
    />
  );
}

export default App;

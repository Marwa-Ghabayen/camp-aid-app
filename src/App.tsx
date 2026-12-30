import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db } from './db/dexie';
import { supabase } from './lib/supabase';
import { useAutoSync } from './lib/hooks';
import type { Family, Profile } from './types/domain';
import { LoginPage } from './pages/LoginPage';
import { FamiliesPage } from './pages/FamiliesPage';
import { FamilyDetailPage } from './pages/FamilyDetailPage';
import { AgeFilterPage } from './pages/AgeFilterPage';
import { DelegatesPage } from './pages/DelegatesPage';
import { AidPage } from './pages/AidPage';
import { DistributionPage } from './pages/DistributionPage';
import { MorePage } from './pages/MorePage';
import { AppShell, type ShellTab } from './components/AppShell';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [selectedFamily, setSelectedFamily] = useState<Family | null>(null);
  const [tab, setTab] = useState<ShellTab>('families');
  const [showDelegates, setShowDelegates] = useState(false);
  const [batchId, setBatchId] = useState<string | null>(null);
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

  useAutoSync(Boolean(session && profile?.is_active));

  if (loading) {
    return (
      <div dir="rtl" className="min-h-screen flex items-center justify-center text-slate-600 font-semibold">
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
      <div dir="rtl" className="min-h-screen flex flex-col items-center justify-center p-4 gap-4">
        <p className="text-lg font-bold text-red-700 text-center">حسابك غير مفعل أو بانتظار اعتماد المندوب.</p>
        <button
          type="button"
          onClick={() => void supabase.auth.signOut({ scope: 'local' })}
          className="btn bg-slate-800 text-white"
        >
          تسجيل الخروج
        </button>
      </div>
    );
  }

  const isAdmin = profile.role === 'admin';
  const canEdit = isAdmin || profile.role === 'assistant';

  if (selectedFamily) {
    return (
      <FamilyDetailPage
        family={selectedFamily}
        canEdit={canEdit}
        isAdmin={isAdmin}
        userId={profile.id}
        onBack={() => setSelectedFamily(null)}
      />
    );
  }

  if (batchId) {
    return (
      <DistributionPage
        itemId={batchId}
        canEdit={canEdit}
        userId={profile.id}
        onBack={() => setBatchId(null)}
      />
    );
  }

  if (showDelegates && isAdmin) {
    return <DelegatesPage currentUser={profile} onBack={() => setShowDelegates(false)} />;
  }

  return (
    <AppShell tab={tab} onTab={setTab} userName={profile.full_name}>
      {tab === 'families' && (
        <FamiliesPage
          canEdit={canEdit}
          isAdmin={isAdmin}
          onSelectFamily={setSelectedFamily}
          onOpenMore={() => setTab('more')}
        />
      )}
      {tab === 'aid' && <AidPage canEdit={canEdit} onOpenBatch={setBatchId} />}
      {tab === 'ages' && <AgeFilterPage />}
      {tab === 'more' && (
        <MorePage
          profile={profile}
          isAdmin={isAdmin}
          onOpenDelegates={() => setShowDelegates(true)}
          onLogout={() => void supabase.auth.signOut({ scope: 'local' })}
        />
      )}
    </AppShell>
  );
}

export default App;

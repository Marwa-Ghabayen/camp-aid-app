import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { syncAll } from './repository';

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Number of changes saved on this device that are not on the server yet. */
export function usePendingCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const sub = liveQuery(() => db.syncQueue.count()).subscribe({ next: setCount });
    return () => sub.unsubscribe();
  }, []);
  return count;
}

/** Keeps the device and the server in step on every screen: at start, on reconnect, every minute. */
export function useAutoSync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    void syncAll();
    const onOnline = () => void syncAll();
    const timer = window.setInterval(() => {
      if (navigator.onLine) void syncAll();
    }, 60000);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled]);
}

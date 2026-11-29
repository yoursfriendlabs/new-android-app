import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { StatusBar } from 'expo-status-bar';
import type { PropsWithChildren } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ConfirmProvider } from '@/src/shared/feedback/ConfirmProvider';
import { ToastProvider } from '@/src/shared/feedback/ToastProvider';
import { initializeDatabase } from '@/src/data/database';
import { flushQueuedMutations } from '@/src/data/sync';
import { setUnauthorizedHandler } from '@/src/api/client';
import { useAuthStore } from '@/src/stores/auth-store';
import { useHabitStore } from '@/src/stores/habit-store';
import { useReceiptStore } from '@/src/stores/receipt-store';
import { useSyncStore } from '@/src/stores/sync-store';
import { useLanguageStore } from '@/src/stores/language-store';
import { useDateFormatStore } from '@/src/stores/date-format-store';
import { usePalette, useThemeMode, useThemeStore } from '@/src/stores/theme-store';
import { ReminderWatch } from '@/src/features/notes/components/ReminderWatch';
import { PekkaFab } from '@/src/features/pekka/components/PekkaFab';
import { PekkaScheduleWatch } from '@/src/features/pekka/components/PekkaScheduleWatch';
import { useOnboardingStore } from '@/src/features/onboarding/lib/onboarding';
import { nativeRemindersAvailable } from '@/src/features/habits/lib/native-reminders';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

function BootstrapRuntime() {
  useEffect(() => {
    let isMounted = true;
    void useLanguageStore.getState().hydrate();
    void useDateFormatStore.getState().hydrate();
    void useThemeStore.getState().hydrate();
    void useOnboardingStore.getState().hydrate();
    if (nativeRemindersAvailable()) {
      void import('@/src/features/habits/lib/interval-reminders')
        .then((mod) => {
          try {
            mod.configureReminderNotifications();
          } catch {
            // Native module missing until a development build.
          }
        })
        .catch(() => undefined);
    }

    initializeDatabase()
      .catch((error) => {
        console.warn('[bootstrap] database init failed', error);
      })
      .then(() => useHabitStore.getState().hydrate())
      .then(() => useAuthStore.getState().bootstrap())
      .then(() => useSyncStore.getState().refreshPendingCount())
      .then(async () => {
        if (useAuthStore.getState().status === 'signed-in') {
          await useAuthStore.getState().hydrateRemoteData();
        }
      })
      .catch((error) => {
        console.warn('[bootstrap] startup failed', error);
        if (useAuthStore.getState().status === 'booting') {
          useAuthStore.setState({ status: 'signed-out' });
        }
      })
      .finally(() => {
        if (isMounted) {
          void syncQueuedAndRefresh();
        }
      });

    const unsubscribe = NetInfo.addEventListener((state) => {
      const isOnline = Boolean(state.isConnected && state.isInternetReachable !== false);
      useSyncStore.getState().setOnline(isOnline);
      if (isOnline) {
        void syncQueuedAndRefresh();
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => useAuthStore.getState().signOut());
    return () => {
      setUnauthorizedHandler(null);
    };
  }, []);

  return null;
}

function SessionStateBridge() {
  const queryClient = useQueryClient();
  const status = useAuthStore((state) => state.status);
  const businessId = useAuthStore((state) => state.session?.businessId);
  const previousBusinessId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (status !== 'signed-out') {
      return;
    }

    queryClient.clear();
    useReceiptStore.getState().clearReceipt();
    void useSyncStore.getState().refreshPendingCount();
  }, [queryClient, status]);

  useEffect(() => {
    if (status !== 'signed-in' || !businessId) {
      previousBusinessId.current = businessId;
      return;
    }

    if (previousBusinessId.current && previousBusinessId.current !== businessId) {
      queryClient.clear();
    }
    previousBusinessId.current = businessId;
  }, [businessId, queryClient, status]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && useAuthStore.getState().status === 'signed-in') {
        void queryClient.invalidateQueries();
      }
    });
    return () => subscription.remove();
  }, [queryClient]);

  return null;
}

/** Offline bills that just reached the server change lists, stock and balances everywhere. */
async function syncQueuedAndRefresh() {
  const synced = await flushQueuedMutations();
  if (synced > 0) await queryClient.invalidateQueries();
}

export function AppProviders({ children }: PropsWithChildren) {
  const colors = usePalette();
  const mode = useThemeMode();

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaProvider>
        {/*
          Tracks the keyboard for every screen and sheet (Android edge-to-edge
          needs it). Both translucent flags must match what BottomSheet passes
          its Modal: they tell the provider which window edges to measure the
          keyboard against. Without them every reported height is short by the
          status and navigation bars, and nothing that moves for the keyboard
          lands where it should.
        */}
        <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
        <QueryClientProvider client={queryClient}>
          <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
          <BootstrapRuntime />
          <SessionStateBridge />
          <ToastProvider>
            {/* Inside the toast provider: reminders surface as toasts. */}
            <ReminderWatch />
            <PekkaScheduleWatch />
            <ConfirmProvider>
              {children}
              <PekkaFab />
            </ConfirmProvider>
          </ToastProvider>
        </QueryClientProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

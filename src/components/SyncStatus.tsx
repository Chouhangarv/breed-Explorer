import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatRelativeTime } from '../helper/derive';
import { selectSync } from '../redux/selectors';
import { syncBreeds } from '../redux/slices';
import { useAppDispatch, useAppSelector } from '../redux/store';
import { radius, type as t, useTheme } from '../theme';
import { Icon } from './Icon';

/** Re-renders every minute so "2 min ago" stays true. */
function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Offline notice and partial-failure error, shown above cached data. */
export function SyncBanner({ breedCount }: { breedCount: number }) {
  const p = useTheme();
  const dispatch = useAppDispatch();
  const sync = useAppSelector(selectSync);
  const now = useNow();

  if (!sync.isOnline) {
    const when = sync.lastSyncedAt ? ` saved ${formatRelativeTime(sync.lastSyncedAt, now)}` : '';
    return (
      <View
        style={[styles.banner, { backgroundColor: p.infoBg }]}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite">
        <Icon name="cloudOff" color={p.infoText} size={20} />
        <View style={styles.bannerText}>
          <Text style={[t.bodyStrong, { color: p.infoText }]}>You're offline</Text>
          <Text style={[t.meta, { color: p.infoSubtext }]}>
            {breedCount > 0
              ? `Showing ${breedCount} breeds${when}. We'll sync when you're back online.`
              : 'Connect once to download the breed list.'}
          </Text>
        </View>
      </View>
    );
  }

  if (sync.error && sync.status !== 'syncing') {
    return (
      <View
        style={[styles.banner, { backgroundColor: p.errorBg }]}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite">
        <Icon name="alert" color={p.errorText} size={20} />
        <View style={styles.bannerText}>
          <Text style={[t.bodyStrong, { color: p.errorText }]}>Some data couldn't be updated</Text>
          <Text style={[t.meta, { color: p.errorText }]}>
            {breedCount > 0 ? `${sync.error}. Showing saved data.` : sync.error}
          </Text>
        </View>
        <Pressable
          onPress={() => dispatch(syncBreeds({ force: true }))}
          accessibilityRole="button"
          hitSlop={8}
          style={[styles.retry, { backgroundColor: p.accent }]}>
          <Text style={[t.pill, { color: p.onAccent }]}>Retry</Text>
        </Pressable>
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    borderRadius: radius.lg,
    padding: 14,
  },
  bannerText: { flex: 1, gap: 2 },
  retry: {
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
    alignSelf: 'center',
  },
});

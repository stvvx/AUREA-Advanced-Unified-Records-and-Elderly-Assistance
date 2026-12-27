import React, { useCallback, useEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { RefreshControl, ScrollView, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { API_BASE_URL } from '../services/loloApi';

const PAGE_SIZE = 100;
const C = {
  light: { bg: '#F6F8F2', card: '#FFFFFF', ink: '#132018', soft: '#3E5246', faint: '#71857A', primary: '#1F5C3E', line: '#DCE7D8' },
  dark: { bg: '#101713', card: '#19231D', ink: '#F2F6F1', soft: '#C0CEC3', faint: '#93A59A', primary: '#8BD3A6', line: '#33483A' },
};

type AppNotification = {
  id: string;
  title: string;
  body: string;
  link?: string | null;
  kind?: string;
  read_at?: string | null;
  created_at?: string;
};

function visibleNotificationLines(body: string): string[] {
  return body.split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line
      && !/^Reference:/i.test(line)
      && !/^Buksan ang AUREA para makita ang buong details\.?$/i.test(line));
}

export default function NotificationsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { colorScheme } = useSettings();
  const colors = C[colorScheme];
  const [items, setItems] = useState<AppNotification[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [error, setError] = useState('');

  const fetchPage = useCallback(async (reset: boolean) => {
    if (!user?.token || loading) return;
    setLoading(true);
    setError('');
    const start = reset ? 0 : offset;
    try {
      const response = await fetch(`${API_BASE_URL}/api/notifications?limit=${PAGE_SIZE}&offset=${start}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      if (!response.ok) throw new Error('Request failed');
      const data = await response.json();
      const next = (data.notifications || []) as AppNotification[];
      setItems(current => reset ? next : [...current, ...next]);
      setOffset(start + next.length);
      setHasMore(next.length === PAGE_SIZE);
    } catch {
      setError('Notifications are temporarily unavailable. Try again.');
    } finally {
      setLoading(false);
    }
  }, [user?.token, loading, offset]);

  useEffect(() => {
    void fetchPage(true);
  }, [user?.token]);

  const openNotification = (notification: AppNotification) => {
    if (notification.id && !notification.read_at && user?.token) {
      const readAt = new Date().toISOString();
      setItems(current => current.map(item => item.id === notification.id ? { ...item, read_at: readAt } : item));
      void fetch(`${API_BASE_URL}/api/notifications`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: notification.id }),
      }).catch(() => {});
    }
    const link = notification.link?.startsWith('/') ? notification.link : '/service-history';
    router.push(link as any);
  };

  const readAll = async () => {
    if (!user?.token || markingAllRead || !items.some(item => !item.read_at)) return;
    setMarkingAllRead(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/notifications`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ read_all: true }),
      });
      if (!response.ok) throw new Error('Could not mark notifications as read.');
      const readAt = new Date().toISOString();
      setItems(current => current.map(item => item.read_at ? item : { ...item, read_at: readAt }));
    } catch {
      setError('Could not mark all notifications as read. Try again.');
    } finally {
      setMarkingAllRead(false);
    }
  };

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: colors.bg }]}>
      <StatusBar barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={s.container}>
        <View style={s.header}>
          <TouchableOpacity style={[s.back, { borderColor: colors.line }]} onPress={() => router.back()} accessibilityLabel="Go back">
            <Ionicons name="arrow-back" size={21} color={colors.ink} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[s.eyebrow, { color: colors.primary }]}>AUREA</Text>
            <Text style={[s.title, { color: colors.ink }]}>Notifications</Text>
          </View>
          {!!items.length && <Text style={[s.count, { color: colors.faint }]}>{items.length}{hasMore ? '+' : ''}</Text>}
        </View>

        {!user?.token ? (
          <View style={[s.empty, { backgroundColor: colors.card, borderColor: colors.line }]}>
            <Text style={[s.message, { color: colors.soft }]}>Log in to see your notifications.</Text>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={s.list}
            refreshControl={<RefreshControl refreshing={loading && offset === 0} onRefresh={() => void fetchPage(true)} tintColor={colors.primary} />}
          >
            {items.some(item => !item.read_at) && (
              <TouchableOpacity
                accessibilityRole="button"
                disabled={markingAllRead}
                onPress={() => void readAll()}
                style={[s.readAll, { borderColor: colors.line, opacity: markingAllRead ? 0.6 : 1 }]}
              >
                <Ionicons name="checkmark-done-outline" size={17} color={colors.primary} />
                <Text style={[s.readAllText, { color: colors.primary }]}>{markingAllRead ? 'Marking…' : 'Read all'}</Text>
              </TouchableOpacity>
            )}
            {items.map(item => (
              <TouchableOpacity key={item.id} style={[s.card, { backgroundColor: colors.card, borderColor: colors.line }]} onPress={() => openNotification(item)} activeOpacity={0.78}>
                <Ionicons name={item.read_at ? 'notifications-outline' : 'notifications'} size={21} color={colors.primary} style={s.icon} />
                <View style={s.copy}>
                  <View style={s.titleRow}>
                    <Text style={[s.cardTitle, { color: colors.ink }]}>{item.title}</Text>
                    {!item.read_at && <View style={[s.unreadDot, { backgroundColor: colors.primary }]} />}
                  </View>
                  <View style={s.details}>
                    {visibleNotificationLines(item.body).map((line, index) => {
                      const status = line.match(/^Status:\s*(.+)$/i);
                      const schedule = line.match(/^Schedule:\s*(.+)$/i);
                      if (status) {
                        return (
                          <View key={`${index}-${line}`} style={s.statusRow}>
                            <Text style={[s.detailLabel, { color: colors.faint }]}>Status</Text>
                            <View style={[s.statusBadge, { backgroundColor: colorScheme === 'dark' ? '#243B2C' : '#E8F4EB' }]}>
                              <Text style={[s.statusText, { color: colors.primary }]}>{status[1]}</Text>
                            </View>
                          </View>
                        );
                      }
                      if (schedule) {
                        return (
                          <View key={`${index}-${line}`} style={s.scheduleRow}>
                            <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                            <View style={s.scheduleCopy}>
                              <Text style={[s.detailLabel, { color: colors.faint }]}>Schedule</Text>
                              <Text style={[s.body, { color: colors.soft }]}>{schedule[1]}</Text>
                            </View>
                          </View>
                        );
                      }
                      return <Text key={`${index}-${line}`} style={[s.body, { color: colors.soft }]}>{line}</Text>;
                    })}
                  </View>
                  {!!item.created_at && <Text style={[s.date, { color: colors.faint }]}>{new Date(item.created_at).toLocaleString()}</Text>}
                </View>
              </TouchableOpacity>
            ))}

            {!items.length && !loading && !error && (
              <View style={[s.empty, { backgroundColor: colors.card, borderColor: colors.line }]}>
                <Ionicons name="notifications-off-outline" size={28} color={colors.faint} />
                <Text style={[s.message, { color: colors.soft }]}>No notifications yet.</Text>
              </View>
            )}
            {!!error && <Text accessibilityRole="alert" style={[s.message, { color: '#9C3729', textAlign: 'center' }]}>{error}</Text>}
            {!!error && <TouchableOpacity style={[s.loadMore, { borderColor: colors.line }]} onPress={() => void fetchPage(items.length === 0)}>
              <Text style={[s.loadMoreText, { color: colors.primary }]}>Try again</Text>
            </TouchableOpacity>}
            {hasMore && !error && <TouchableOpacity style={[s.loadMore, { borderColor: colors.line }]} disabled={loading} onPress={() => void fetchPage(false)}>
              <Text style={[s.loadMoreText, { color: colors.primary }]}>{loading ? 'Loading...' : 'Load earlier notifications'}</Text>
            </TouchableOpacity>}
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1 },
  container: { flex: 1, paddingHorizontal: 20, paddingTop: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 20 },
  back: { width: 42, height: 42, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5 },
  title: { fontSize: 27, fontWeight: '700', marginTop: 2 },
  count: { fontSize: 14, fontWeight: '600' },
  list: { paddingBottom: 32, gap: 10 },
  readAll: { alignSelf: 'flex-end', minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, marginBottom: 2 },
  readAllText: { fontSize: 14, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 14, padding: 15, flexDirection: 'row', alignItems: 'flex-start' },
  icon: { marginRight: 12, marginTop: 2 },
  copy: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '700' },
  unreadDot: { width: 8, height: 8, borderRadius: 4, marginTop: 7 },
  details: { gap: 8, marginTop: 7 },
  body: { fontSize: 14, lineHeight: 20 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  detailLabel: { fontSize: 12, fontWeight: '600' },
  statusBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  statusText: { fontSize: 12, fontWeight: '700' },
  scheduleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  scheduleCopy: { flex: 1, gap: 2 },
  date: { fontSize: 12, marginTop: 9 },
  empty: { borderWidth: 1, borderRadius: 14, padding: 28, alignItems: 'center', gap: 10 },
  message: { fontSize: 15, lineHeight: 22 },
  loadMore: { minHeight: 46, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  loadMoreText: { fontSize: 15, fontWeight: '700' },
});

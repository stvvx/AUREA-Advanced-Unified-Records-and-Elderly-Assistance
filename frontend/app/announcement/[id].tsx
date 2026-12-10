import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from '../../components/AppText';
import { API_BASE_URL } from '../../services/loloApi';

type Announcement = {
  id: string;
  title: string;
  body: string;
  image_url?: string | null;
  created_at?: string;
};

type AnnouncementLoadState = {
  id: string;
  announcement: Announcement | null;
  error: string;
};

export default function AnnouncementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [loadState, setLoadState] = useState<AnnouncementLoadState>({
    id: '',
    announcement: null,
    error: '',
  });

  useEffect(() => {
    let active = true;
    if (!id) return () => { active = false; };
    fetch(`${API_BASE_URL}/api/announcements/${encodeURIComponent(id)}`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.message || 'This announcement is no longer available.');
        }
        return data.announcement as Announcement;
      })
      .then((data) => {
        if (active) setLoadState({ id, announcement: data, error: '' });
      })
      .catch((requestError: unknown) => {
        if (active) {
          setLoadState({
            id,
            announcement: null,
            error: requestError instanceof Error
              ? requestError.message
              : 'Could not load this announcement.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [id]);

  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  };

  const hasId = typeof id === 'string' && id.length > 0;
  const currentState = loadState.id === id
    ? loadState
    : { id: id || '', announcement: null, error: '' };
  const loading = hasId && loadState.id !== id;
  const error = hasId
    ? currentState.error
    : 'This announcement link is incomplete.';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={goBack}
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={21} color="#1F5C3E" />
        </Pressable>
        <Text style={styles.headerTitle}>Announcement</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {!hasId ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : loading ? (
          <ActivityIndicator color="#1F5C3E" size="large" />
        ) : currentState.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {currentState.error}
          </Text>
        ) : currentState.announcement ? (
          <View style={styles.card}>
            {currentState.announcement.image_url ? (
              <Image
                source={{ uri: currentState.announcement.image_url }}
                style={styles.image}
                resizeMode="cover"
              />
            ) : null}
            <Text style={styles.eyebrow}>FROM LOLO AUREA</Text>
            <Text style={styles.title}>{currentState.announcement.title}</Text>
            <Text style={styles.body}>{currentState.announcement.body}</Text>
            {currentState.announcement.created_at ? (
              <Text style={styles.date}>
                {new Date(currentState.announcement.created_at).toLocaleDateString()}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F6F8F2',
  },
  header: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E4EAE0',
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: '#DDF3E4',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1F3528',
  },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    padding: 16,
    paddingBottom: 32,
  },
  card: {
    overflow: 'hidden',
    padding: 20,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E4EAE0',
  },
  image: {
    width: '100%',
    height: 220,
    marginBottom: 20,
    borderRadius: 14,
    backgroundColor: '#EEF4EF',
  },
  eyebrow: {
    marginBottom: 8,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: '#1F5C3E',
  },
  title: {
    marginBottom: 14,
    fontSize: 26,
    lineHeight: 34,
    fontWeight: '800',
    color: '#132018',
  },
  body: {
    fontSize: 17,
    lineHeight: 27,
    color: '#34483B',
  },
  date: {
    marginTop: 20,
    fontSize: 13,
    color: '#718176',
  },
  error: {
    padding: 16,
    fontSize: 16,
    lineHeight: 24,
    color: '#9C2F24',
    backgroundColor: '#FDECEA',
    borderRadius: 14,
  },
});

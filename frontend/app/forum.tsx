import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';
import { maskBadWords } from '../lib/textModeration';
import { useSettings } from '../context/SettingsContext';
import { useTranslation } from '../lib/localization';

const AVATAR_COLORS = ['#1F5C3E', '#7E5417', '#2F6F8F', '#8A4B6B', '#5B6B2E'];
const MAX_POST = 500;

const initialOf = (name?: string) => (name || 'A').trim().charAt(0).toUpperCase();
const colorOf = (name?: string) => AVATAR_COLORS[(name || 'A').charCodeAt(0) % AVATAR_COLORS.length];
const memberName = (relation: any, fallback = 'AUREA member') => {
  const profile = Array.isArray(relation) ? relation[0] : relation;
  return [profile?.first_name, profile?.middle_name, profile?.last_name]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ') || fallback;
};

const timeAgo = (iso: string | undefined, language: 'english' | 'filipino', t: (text: string) => string) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return iso;
  const mins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return t('Just now');
  if (mins < 60) return `${mins} ${t(mins === 1 ? 'minute ago' : 'minutes ago')}`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ${t(hrs === 1 ? 'hour ago' : 'hours ago')}`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} ${t(days === 1 ? 'day ago' : 'days ago')}`;
  return date.toLocaleDateString(language === 'filipino' ? 'fil-PH' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

function Avatar({ name, size = 42 }: { name?: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: colorOf(name) }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.42 }]}>{initialOf(name)}</Text>
    </View>
  );
}

export default function ForumScreen() {
  const { user } = useAuth();
  const { language, colorScheme } = useSettings();
  const dark = colorScheme === 'dark';
  const t = useTranslation();
  const router = useRouter();
  const [posts, setPosts] = useState<any[]>([]);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingLikeIds, setPendingLikeIds] = useState<Set<string>>(() => new Set());
  const [message, setMessage] = useState('');
  const [editingPost, setEditingPost] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [pendingCommentIds, setPendingCommentIds] = useState<Set<string>>(() => new Set());
  const pendingCommentIdsRef = useRef<Set<string>>(new Set());
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  const hasLoaded = useRef(false);

  const token = user?.token;
  const load = useCallback(async () => {
    if (!token) {
      setPosts([]);
      setMessage('Log in to view and join the Community Forum.');
      setLoading(false);
      return;
    }
    if (!hasLoaded.current) setLoading(true);
    setMessage('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/community/posts`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not load the community forum.');
      setPosts(Array.isArray(data.posts) ? data.posts : []);
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load the community forum.');
    } finally {
      hasLoaded.current = true;
      setLoading(false);
    }
  }, [token]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const publish = async () => {
    if (!user?.token || !body.trim()) {
      setMessage('Write something before posting.');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/community/posts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ body: maskBadWords(body.trim()) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not publish your post.');
      setBody(''); setMessage('Post published.');
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not publish your post.');
    } finally { setSaving(false); }
  };

  const changePost = async (postId: string, method: 'PATCH' | 'DELETE', body?: string) => {
    if (!user?.token) return;
    const response = await fetch(`${API_BASE_URL}/api/community/posts/${postId}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
      ...(body ? { body: JSON.stringify({ body: maskBadWords(body.trim()) }) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Could not update the post.');
    await load();
  };

  const toggleLike = async (postId: string) => {
    if (!user?.token || pendingLikeIds.has(postId)) return;
    const post = posts.find((item) => item.id === postId);
    if (!post) return;
    const wasLiked = Boolean(post.liked_by_me);
    const previousCount = Number(post.likes_count) || 0;
    const nextLiked = !wasLiked;
    setMessage('');
    setPendingLikeIds((current) => new Set(current).add(postId));
    setPosts((current) => current.map((item) => item.id === postId
      ? { ...item, liked_by_me: nextLiked, likes_count: Math.max(0, previousCount + (nextLiked ? 1 : -1)) }
      : item));
    try {
      const response = await fetch(`${API_BASE_URL}/api/community/posts/${postId}/like`, {
        method: 'POST', headers: { Authorization: `Bearer ${user.token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not update the reaction.');
      setPosts((current) => current.map((item) => item.id === postId
        ? { ...item, liked_by_me: data.liked, likes_count: data.likes_count } : item));
    } catch (error) {
      setPosts((current) => current.map((item) => item.id === postId
        ? { ...item, liked_by_me: wasLiked, likes_count: previousCount } : item));
      setMessage(error instanceof Error ? error.message : 'Could not update the reaction.');
    } finally {
      setPendingLikeIds((current) => {
        const next = new Set(current);
        next.delete(postId);
        return next;
      });
    }
  };

  const addComment = async (postId: string) => {
    const text = (commentDrafts[postId] || '').trim();
    if (!user?.token || !text || pendingCommentIdsRef.current.has(postId)) return;

    // Set the ref synchronously so two taps in the same render cannot both post.
    pendingCommentIdsRef.current.add(postId);
    setPendingCommentIds(new Set(pendingCommentIdsRef.current));
    setMessage('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/community/posts/${postId}/comments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ body: maskBadWords(text) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not add the comment.');

      setCommentDrafts((current) => current[postId]?.trim() === text
        ? { ...current, [postId]: '' }
        : current);
      setOpenComments((current) => ({ ...current, [postId]: true }));
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not add the comment.');
    } finally {
      pendingCommentIdsRef.current.delete(postId);
      setPendingCommentIds(new Set(pendingCommentIdsRef.current));
    }
  };

  const changeComment = async (commentId: string, method: 'PATCH' | 'DELETE', body?: string) => {
    if (!user?.token) return;
    const response = await fetch(`${API_BASE_URL}/api/community/comments/${commentId}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
      ...(body ? { body: JSON.stringify({ body: maskBadWords(body.trim()) }) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Could not update the comment.');
    setEditingComment(null);
    await load();
  };

  const myName = (user as any)?.first_name ?? (user as any)?.firstName ?? 'You';
  const canPost = !!body.trim() && !saving;

  return (
    <SafeAreaView style={[styles.safe, dark && darkStyles.safe]} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1F5C3E" colors={['#1F5C3E']} />}
        >
          <Pressable
            style={[styles.backButton, dark && darkStyles.backButton]}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('Back to previous page')}
          >
            <Ionicons name="arrow-back" size={22} color={dark ? '#9AD6AE' : '#1F5C3E'} />
            <Text style={styles.backButtonText}>Bumalik</Text>
          </Pressable>

          <View style={styles.hero}>
            <View style={styles.heroDecorLarge} />
            <View style={styles.heroDecorSmall} />
            <View style={styles.heroText}>
              <Text style={styles.eyebrow}>AUREA</Text>
              <Text style={styles.title}>
                {language === 'filipino' ? 'Komunidad' : 'Community'}
              </Text>
              <Text style={styles.subtitle}>
                {language === 'filipino' ? 'Mga usapan ng Pateros' : 'Discussions in Pateros'}
              </Text>
            </View>
            <View style={[styles.heroIcon, dark && darkStyles.heroIcon]}><Ionicons name="people" size={34} color={dark ? '#9AD6AE' : '#1F5C3E'} /></View>
          </View>

          {/* Composer */}
          <View style={[styles.composer, dark && darkStyles.surface]}>
            <View style={styles.composerTop}>
              <Avatar name={myName} size={40} />
              <TextInput
                style={[styles.composerInput, dark && darkStyles.composerInput]}
                placeholder="What would you like to share?"
                placeholderTextColor="#71857A"
                value={body}
                onChangeText={(t: string) => setBody(t.slice(0, MAX_POST))}
                multiline
              />
            </View>
            <View style={styles.composerFooter}>
              <Text style={styles.counter}>{body.length}/{MAX_POST}</Text>
              <Pressable
                style={({ pressed }) => [styles.postButton, !canPost && styles.postButtonDisabled, pressed && canPost && styles.pressed]}
                onPress={publish}
                disabled={!canPost}
                accessibilityRole="button"
                accessibilityLabel={t('Publish post')}
              >
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <><Ionicons name="paper-plane" size={16} color="#fff" /><Text style={styles.postButtonText}>Post</Text></>}
              </Pressable>
            </View>
          </View>

          {message ? (
            <View style={[styles.messageCard, dark && darkStyles.messageCard]}>
              <Ionicons name="information-circle" size={22} color="#7E5417" />
              <View style={{ flex: 1 }}>
                <Text style={styles.message}>{message}</Text>
                {!!token && (
                  <Pressable onPress={() => void load()} accessibilityRole="button" style={styles.retryButton}>
                    <Ionicons name="refresh" size={15} color="#1F5C3E" />
                    <Text style={styles.retryText}>Try again</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ) : null}

          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitle}>Recent discussions</Text>
            {!loading && posts.length > 0 && <View style={[styles.countPill, dark && darkStyles.softSurface]}><Text style={styles.countPillText}>{posts.length}</Text></View>}
          </View>

          {loading && !refreshing ? (
            <ActivityIndicator color="#1F5C3E" style={{ marginVertical: 30 }} />
          ) : posts.length === 0 ? (
            <View style={[styles.emptyCard, dark && darkStyles.surface]}>
              <View style={[styles.emptyIcon, dark && darkStyles.softSurface]}><Ionicons name="chatbubbles-outline" size={34} color={dark ? '#9AD6AE' : '#1F5C3E'} /></View>
              <Text style={styles.emptyTitle}>No discussions yet</Text>
              <Text style={styles.empty}>Be the first to start one.</Text>
            </View>
          ) : posts.map((post) => {
            const author = memberName(post.users);
            const isMine = post.user_id === user?.id;
            const comments = post.comments || [];
            const commentsOpen = !!openComments[post.id];
            return (
              <View style={[styles.post, dark && darkStyles.surface]} key={post.id}>
                {/* Author row */}
                <View style={styles.postHeader}>
                  <Avatar name={author} />
                  <View style={{ flex: 1 }}>
                    <View style={styles.nameRow}>
                      <Text style={styles.author}>{author}</Text>
                      {isMine && <View style={styles.youBadge}><Text style={styles.youBadgeText}>You</Text></View>}
                    </View>
                    <Text style={styles.meta}>{timeAgo(post.created_at, language, t)}</Text>
                  </View>
                  {isMine && editingPost !== post.id && (
                    <View style={styles.ownerActions}>
                      <Pressable onPress={() => { setEditingPost(post.id); setEditBody(post.body); }} style={styles.iconButton} accessibilityRole="button" accessibilityLabel={t('Edit post')}>
                      <Ionicons name="create-outline" size={20} color={dark ? '#9AD6AE' : '#1F5C3E'} />
                      </Pressable>
                      <Pressable
                        onPress={() => Alert.alert(t('Delete post'), t('Delete this post?'), [{ text: t('Cancel') }, { text: t('Delete'), style: 'destructive', onPress: () => changePost(post.id, 'DELETE').catch((error) => setMessage(error.message)) }])}
                        style={styles.iconButton} accessibilityRole="button" accessibilityLabel={t('Delete post')}
                      >
                        <Ionicons name="trash-outline" size={20} color="#B3432E" />
                      </Pressable>
                    </View>
                  )}
                </View>

                {/* Body */}
                {editingPost === post.id ? (
                  <View>
                    <TextInput style={[styles.input, styles.multiline]} value={editBody} onChangeText={setEditBody} multiline />
                    <View style={styles.editActions}>
                      <Pressable onPress={() => setEditingPost(null)} style={[styles.smallButton, styles.smallGhost]}><Text style={styles.smallGhostText}>Cancel</Text></Pressable>
                      <Pressable
                        onPress={async () => { try { await changePost(post.id, 'PATCH', editBody.trim()); setEditingPost(null); } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update the post.'); } }}
                        style={[styles.smallButton, styles.smallSolid]}
                      ><Text style={styles.smallSolidText}>Save</Text></Pressable>
                    </View>
                  </View>
                ) : (
                  <Text style={styles.postBody}>{post.body}</Text>
                )}

                {/* Action bar */}
                <View style={styles.actionBar}>
                  <Pressable onPress={() => void toggleLike(post.id)} style={[styles.pill, dark && darkStyles.pill, post.liked_by_me && styles.pillLiked]} disabled={pendingLikeIds.has(post.id)} accessibilityRole="button" accessibilityLabel={`${t(post.liked_by_me ? 'Unlike post' : 'Like post')}, ${post.likes_count || 0} ${t('likes')}`}>
                    <Ionicons name={post.liked_by_me ? 'heart' : 'heart-outline'} size={19} color={post.liked_by_me ? '#B3432E' : dark ? '#B7C9BC' : '#4F6558'} />
                    <Text style={[styles.pillText, post.liked_by_me && { color: '#B3432E' }]}>{post.likes_count || 0}</Text>
                  </Pressable>
                  <Pressable onPress={() => setOpenComments((c) => ({ ...c, [post.id]: !c[post.id] }))} style={[styles.pill, dark && darkStyles.pill, commentsOpen && (dark ? darkStyles.pillActive : styles.pillActive)]} accessibilityRole="button" accessibilityLabel={t('Toggle comments')}>
                    <Ionicons name={commentsOpen ? 'chatbubble' : 'chatbubble-outline'} size={18} color={commentsOpen ? (dark ? '#9AD6AE' : '#1F5C3E') : dark ? '#B7C9BC' : '#4F6558'} />
                    <Text style={[styles.pillText, commentsOpen && { color: '#1F5C3E' }]}>{comments.length}</Text>
                  </Pressable>
                </View>

                {/* Comments */}
                {commentsOpen && (
                  <View style={styles.commentsWrap}>
                    {comments.map((comment: any) => {
                      const cName = memberName(comment.users);
                      const cMine = comment.user_id === user?.id;
                      return (
                        <View style={styles.comment} key={comment.id}>
                          <Avatar name={cName} size={30} />
                          <View style={[styles.commentBubble, dark && darkStyles.commentBubble]}>
                            <Text style={styles.commentMeta}>{cName}{cMine ? ` · ${t('You')}` : ''}</Text>
                            {editingComment === comment.id
                              ? <TextInput style={styles.commentEditInput} value={editBody} onChangeText={setEditBody} multiline />
                              : <Text style={styles.commentBody}>{comment.body}</Text>}
                            {cMine && (editingComment === comment.id ? (
                              <View style={styles.commentActions}>
                                <Pressable onPress={() => changeComment(comment.id, 'PATCH', editBody.trim()).catch((error) => setMessage(error.message))} style={styles.commentAction}><Text style={styles.actionText}>Save</Text></Pressable>
                                <Pressable onPress={() => setEditingComment(null)} style={styles.commentAction}><Text style={styles.mutedText}>Cancel</Text></Pressable>
                              </View>
                            ) : (
                              <View style={styles.commentActions}>
                                <Pressable onPress={() => { setEditingComment(comment.id); setEditBody(comment.body); }} style={styles.commentAction}><Text style={styles.actionText}>Edit</Text></Pressable>
                                <Pressable onPress={() => Alert.alert(t('Delete comment'), t('Delete this comment?'), [{ text: t('Cancel') }, { text: t('Delete'), style: 'destructive', onPress: () => changeComment(comment.id, 'DELETE').catch((error) => setMessage(error.message)) }])} style={styles.commentAction}><Text style={styles.deleteText}>Delete</Text></Pressable>
                              </View>
                            ))}
                          </View>
                        </View>
                      );
                    })}
                    {comments.length === 0 && <Text style={styles.noComments}>No comments yet. Say something kind!</Text>}
                  </View>
                )}

                {/* Comment composer */}
                    <View style={[styles.commentComposer, dark && darkStyles.commentComposer]}>
                  <TextInput
                    style={styles.commentInput}
                    placeholder="Add a comment..."
                    placeholderTextColor="#71857A"
                    value={commentDrafts[post.id] || ''}
                    onChangeText={(text: string) => setCommentDrafts((current) => ({ ...current, [post.id]: text }))}
                  />
                  <Pressable
                    onPress={() => addComment(post.id)}
                    disabled={pendingCommentIds.has(post.id) || !(commentDrafts[post.id] || '').trim()}
                    style={[styles.sendButton, (!(commentDrafts[post.id] || '').trim() || pendingCommentIds.has(post.id)) && styles.sendButtonDisabled]}
                    accessibilityRole="button"
                    accessibilityLabel={t('Send comment')}
                    accessibilityState={{ disabled: pendingCommentIds.has(post.id) }}
                  >
                    {pendingCommentIds.has(post.id)
                      ? <ActivityIndicator size="small" color="#fff" />
                      : <Ionicons name="send" size={16} color="#fff" />}
                  </Pressable>
                </View>
              </View>
            );
          })}
        </ScrollView>
      </KeyboardAvoidingView>

    </SafeAreaView>
  );
}

const CARD_SHADOW = {
  shadowColor: '#1B3A2A',
  shadowOpacity: 0.07,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
} as const;

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F6F8F2' },
  container: { padding: 18, paddingBottom: 56, gap: 4 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },

  backButton: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingHorizontal: 14, marginBottom: 10, borderRadius: 16, backgroundColor: '#E8F3EC' },
  backButtonText: { color: '#1F5C3E', fontSize: 17, fontWeight: '700' },

  // Hero
  hero: { backgroundColor: '#1F5C3E', borderRadius: 24, padding: 24, marginBottom: 16, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 16 },
  heroDecorLarge: { position: 'absolute', right: -40, top: -50, width: 160, height: 160, borderRadius: 80, backgroundColor: 'rgba(255,255,255,0.07)' },
  heroDecorSmall: { position: 'absolute', right: 50, bottom: -40, width: 90, height: 90, borderRadius: 45, backgroundColor: 'rgba(232,184,96,0.16)' },
  heroText: { flex: 1 },
  heroIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#F6F8F2', alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: '#F2CE8B', fontSize: 13, fontWeight: '700', letterSpacing: 1.6 },
  title: { color: '#FFFFFF', fontSize: 32, fontWeight: '800', marginTop: 4 },
  subtitle: { color: 'rgba(255,255,255,0.9)', fontSize: 17, lineHeight: 24, marginTop: 6 },

  // Composer
  composer: { backgroundColor: '#fff', borderRadius: 20, padding: 18, marginBottom: 18, borderWidth: 1, borderColor: '#E3ECDF', ...CARD_SHADOW },
  composerTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  composerInput: { flex: 1, minHeight: 64, maxHeight: 140, paddingHorizontal: 14, paddingVertical: 12, color: '#132018', fontSize: 18, lineHeight: 26, backgroundColor: '#F6F8F2', borderRadius: 14, textAlignVertical: 'top' },
  composerFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  counter: { color: '#8A9C90', fontSize: 12 },
  postButton: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingHorizontal: 24, borderRadius: 26, backgroundColor: '#1F5C3E' },
  postButtonDisabled: { backgroundColor: '#A9BDB0' },
  postButtonText: { color: '#fff', fontSize: 17, fontWeight: '700' },

  // Message
  messageCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#FCF1DB', borderRadius: 14, borderLeftWidth: 4, borderLeftColor: '#D9A441', paddingHorizontal: 14, paddingVertical: 12, marginBottom: 16 },
  message: { color: '#7E5417', fontSize: 14, lineHeight: 20 },
  retryButton: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingTop: 8, minHeight: 32 },
  retryText: { color: '#1F5C3E', fontWeight: '700' },

  // Section
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  sectionTitle: { color: '#132018', fontSize: 22, fontWeight: '800' },
  countPill: { backgroundColor: '#E8F3EC', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 2 },
  countPillText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700' },

  // Empty
  emptyCard: { alignItems: 'center', backgroundColor: '#fff', borderRadius: 20, paddingVertical: 36, paddingHorizontal: 20, borderWidth: 1, borderColor: '#E3ECDF', borderStyle: 'dashed' },
  emptyIcon: { width: 68, height: 68, borderRadius: 34, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { color: '#132018', fontSize: 19, fontWeight: '700' },
  empty: { color: '#71857A', fontSize: 16, marginTop: 4 },

  // Avatar
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '700' },

  // Post
  post: { backgroundColor: '#fff', borderRadius: 20, padding: 18, marginBottom: 14, borderWidth: 1, borderColor: '#E9F0E6', ...CARD_SHADOW },
  postHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { color: '#132018', fontSize: 18, fontWeight: '700' },
  youBadge: { backgroundColor: '#E8F3EC', borderRadius: 8, paddingHorizontal: 7, paddingVertical: 1 },
  youBadgeText: { color: '#1F5C3E', fontSize: 11, fontWeight: '700' },
  meta: { color: '#71857A', fontSize: 14, marginTop: 2 },
  ownerActions: { flexDirection: 'row', gap: 2 },
  iconButton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  postBody: { color: '#24392D', fontSize: 18, lineHeight: 28, marginTop: 14 },

  input: { borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 12, padding: 12, marginTop: 12, color: '#132018', fontSize: 15, backgroundColor: '#FBFCFA' },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  editActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 },
  smallButton: { minHeight: 40, paddingHorizontal: 18, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  smallGhost: { borderWidth: 1, borderColor: '#DCE7D8' },
  smallGhostText: { color: '#3E5246', fontWeight: '700' },
  smallSolid: { backgroundColor: '#1F5C3E' },
  smallSolidText: { color: '#fff', fontWeight: '700' },

  // Actions
  actionBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#EEF3EB' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 16, borderRadius: 24, backgroundColor: '#F3F6F0' },
  pillLiked: { backgroundColor: '#FBEAE6' },
  pillActive: { backgroundColor: '#E8F3EC' },
  pillText: { color: '#4F6558', fontSize: 16, fontWeight: '700' },
  actionText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700' },
  mutedText: { color: '#71857A', fontSize: 12, fontWeight: '700' },
  deleteText: { color: '#B3432E', fontSize: 12, fontWeight: '700' },

  // Comments
  commentsWrap: { marginTop: 12, gap: 10 },
  comment: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  commentBubble: { flex: 1, backgroundColor: '#F6F8F2', borderRadius: 14, borderTopLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 9 },
  commentMeta: { color: '#1F5C3E', fontSize: 12, fontWeight: '700', marginBottom: 2 },
  commentBody: { color: '#3E5246', fontSize: 16, lineHeight: 24 },
  commentEditInput: { color: '#132018', fontSize: 14, borderBottomWidth: 1, borderBottomColor: '#DCE7D8', paddingVertical: 4 },
  commentActions: { flexDirection: 'row', gap: 16, marginTop: 4 },
  commentAction: { paddingVertical: 4 },
  noComments: { color: '#8A9C90', fontSize: 13, textAlign: 'center', paddingVertical: 6 },
  commentComposer: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, backgroundColor: '#F6F8F2', borderRadius: 24, paddingLeft: 16, paddingRight: 5 },
  commentInput: { flex: 1, minHeight: 52, color: '#132018', fontSize: 16 },
  sendButton: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#1F5C3E', alignItems: 'center', justifyContent: 'center' },
  sendButtonDisabled: { backgroundColor: '#A9BDB0' },

});

const darkStyles = StyleSheet.create({
  safe: { backgroundColor: '#101713' },
  surface: { backgroundColor: '#19231D', borderColor: '#33483A' },
  softSurface: { backgroundColor: '#243229' },
  backButton: { backgroundColor: '#243229' },
  heroIcon: { backgroundColor: '#19231D' },
  composerInput: { backgroundColor: '#243229' },
  messageCard: { backgroundColor: '#382F1C', borderLeftColor: '#C99B45' },
  countPill: { backgroundColor: '#243229' },
  emptyIcon: { backgroundColor: '#243229' },
  commentBubble: { backgroundColor: '#243229' },
  commentComposer: { backgroundColor: '#243229' },
  pill: { backgroundColor: '#243229' },
  pillActive: { backgroundColor: '#304633' },
});

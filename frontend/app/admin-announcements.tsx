import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Redirect } from 'expo-router';
import { useAuth } from '../context/AuthContext';

type Announcement = {
  id: string; title: string; body: string; image_url?: string | null; published?: boolean;
  created_at?: string; updated_at?: string; active_from?: string | null; active_until?: string | null;
  users?: { first_name?: string; last_name?: string } | null;
};
const COLORS = { primary: '#1F5C3E', ink: '#0F1F16', faint: '#7A8E83' };

function localDateValue(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateInputValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateBoundary(value: string, endOfDay: boolean) {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = endOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
  return date.toISOString();
}

function cropImageDataUrl(dataUrl: string, zoom: number, x: number, y: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => {
      const targetAspect = 16 / 9;
      let cropWidth = image.naturalWidth;
      let cropHeight = image.naturalHeight;
      if (cropWidth / cropHeight > targetAspect) cropWidth = cropHeight * targetAspect;
      else cropHeight = cropWidth / targetAspect;
      cropWidth /= zoom;
      cropHeight /= zoom;
      const left = (image.naturalWidth - cropWidth) * (x / 100);
      const top = (image.naturalHeight - cropHeight) * (y / 100);
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 675;
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('Could not prepare the announcement image.'));
      context.drawImage(image, left, top, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    image.onerror = () => reject(new Error('Could not read the selected image.'));
    image.src = dataUrl;
  });
}

function apiBase() {
  const env = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (env) return env;
  const host = (Constants.expoConfig?.hostUri || '').split(':')[0];
  return host ? `http://${host}:5000` : 'http://localhost:5000';
}

async function request(path: string, token?: string, options: RequestInit = {}) {
  const response = await fetch(`${apiBase()}${path}`, {
    ...options,
    headers: { ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'The request could not be completed.');
  return data;
}

export default function AdminAnnouncements() {
  const { user, loading: authLoading } = useAuth();
  const canManage = user?.role?.trim().toLowerCase() === 'osca admin';
  const token = user?.token;
  const [items, setItems] = useState<Announcement[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [createdFrom, setCreatedFrom] = useState('');
  const [createdUntil, setCreatedUntil] = useState('');
  const [dateSort, setDateSort] = useState<'newest' | 'oldest'>('newest');
  const [filterDatePickerFor, setFilterDatePickerFor] = useState<'from' | 'until' | null>(null);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imageZoom, setImageZoom] = useState(1);
  const [imageX, setImageX] = useState(50);
  const [imageY, setImageY] = useState(50);
  const [activeFrom, setActiveFrom] = useState('');
  const [activeUntil, setActiveUntil] = useState('');
  const [datePickerFor, setDatePickerFor] = useState<'from' | 'until' | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const deleteInFlight = React.useRef(false);

  const filteredItems = useMemo(() => {
    const term = searchQuery.trim().toLocaleLowerCase();
    return items.filter((item) => {
      const createdDate = localDateValue(item.created_at);
      if (createdFrom && (!createdDate || createdDate < createdFrom)) return false;
      if (createdUntil && (!createdDate || createdDate > createdUntil)) return false;
      if (!term) return true;
      const author = [item.users?.first_name, item.users?.last_name].filter(Boolean).join(' ');
      return [item.title, item.body, author].some((value) => String(value || '').toLocaleLowerCase().includes(term));
    }).sort((left, right) => {
      const leftTime = Date.parse(left.created_at || '') || 0;
      const rightTime = Date.parse(right.created_at || '') || 0;
      return dateSort === 'newest' ? rightTime - leftTime : leftTime - rightTime;
    });
  }, [items, searchQuery, createdFrom, createdUntil, dateSort]);

  const load = useCallback(async () => {
    if (!canManage || !token) return;
    try {
      const data = await request('/api/announcements?include_all=true', token);
      setItems(data.announcements || []);
    } catch (error) {
      Alert.alert('Could not load announcements', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setLoading(false);
    }
  }, [canManage, token]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const openEditor = (item?: Announcement) => {
    if (!canManage) return;
    setEditorOpen(true);
    setSaveError('');
    setEditing(item || null);
    setTitle(item?.title || '');
    setBody(item?.body || '');
    setImageUrl(item?.image_url || '');
    setImageZoom(1);
    setImageX(50);
    setImageY(50);
    setActiveFrom(localDateValue(item?.active_from));
    setActiveUntil(localDateValue(item?.active_until));
    setDatePickerFor(null);
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setEditing(null);
    setTitle('');
    setBody('');
    setImageUrl('');
    setImageZoom(1);
    setImageX(50);
    setImageY(50);
    setActiveFrom('');
    setActiveUntil('');
    setDatePickerFor(null);
    setSaveError('');
  };

  const togglePublished = async (item: Announcement) => {
    if (!canManage || !token) return;
    try {
      const data = await request(`/api/announcements/${item.id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ published: !item.published }),
      });
      setItems(current => current.map(entry => entry.id === item.id ? data.announcement : entry));
    } catch (error) {
      Alert.alert('Could not update announcement', error instanceof Error ? error.message : 'Try again.');
    }
  };

  const chooseImage = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Permission needed', 'Allow photo access to add an image to this announcement.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: Platform.OS !== 'web',
      aspect: [16, 9],
      quality: 0.7,
      base64: true,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset?.base64) {
      setImageUrl(`data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`);
      setImageZoom(1);
      setImageX(50);
      setImageY(50);
    }
  };

  const save = async () => {
    if (!canManage) return;
    if (!user?.token || !title.trim() || !body.trim()) {
      setSaveError('Sign in again and enter an announcement title and message.');
      return;
    }
    if (activeFrom && activeUntil && activeUntil < activeFrom) {
      setSaveError('The active until date cannot be before the active from date.');
      return;
    }
    setSaveError('');
    setSaving(true);
    try {
      const finalImageUrl = Platform.OS === 'web' && imageUrl
        ? await cropImageDataUrl(imageUrl, imageZoom, imageX, imageY)
        : imageUrl;
      const data = await request(editing ? `/api/announcements/${editing.id}` : '/api/announcements', user.token, {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          image_url: finalImageUrl || null,
          published: true,
          active_from: dateBoundary(activeFrom, false),
          active_until: dateBoundary(activeUntil, true),
        }),
      });
      if (finalImageUrl) setImageUrl(finalImageUrl);
      setItems((current) => editing
        ? current.map((item) => item.id === editing.id ? data.announcement : item)
        : [data.announcement, ...current]);
      setEditing(null);
      setEditorOpen(false);
      setTitle('');
      setBody('');
      setImageUrl('');
      setActiveFrom('');
      setActiveUntil('');
      setSaveError('');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the announcement. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!canManage || !deleteTarget || deleteInFlight.current) return;
    if (!user?.token) {
      setDeleteError('Please sign in again before deleting this announcement.');
      return;
    }
    deleteInFlight.current = true;
    setDeleting(true);
    setDeleteError('');
    try {
      await request(`/api/announcements/${encodeURIComponent(deleteTarget.id)}`, user.token, { method: 'DELETE' });
      setItems((current) => current.filter((entry) => entry.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete the announcement. Try again.');
    } finally {
      deleteInFlight.current = false;
      setDeleting(false);
    }
  };

  const renderDateField = (label: string, value: string, field: 'from' | 'until', onChange: (date: string) => void) => (
    <View style={s.dateField}>
      <Text style={s.dateLabel}>{label}</Text>
      {Platform.OS === 'web' ? React.createElement('input', {
        type: 'date',
        value,
        onChange: (event: { target: { value: string } }) => onChange(event.target.value),
        style: {
          boxSizing: 'border-box',
          width: '100%',
          minHeight: 46,
          padding: 12,
          border: '1px solid #E1EADF',
          borderRadius: 12,
          backgroundColor: '#FFF',
          color: COLORS.ink,
          fontSize: 14,
        },
        'aria-label': label,
      }) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}${value ? `, ${value}` : ''}. Select date`}
          onPress={() => setDatePickerFor(datePickerFor === field ? null : field)}
          style={s.dateButton}
        >
          <Text style={[s.dateButtonText, !value && s.datePlaceholder]}>{value || 'Select date'}</Text>
          <Ionicons name="calendar-outline" size={19} color={COLORS.primary} />
        </Pressable>
      )}
      {!!value && <Pressable accessibilityRole="button" onPress={() => onChange('')} style={s.clearDate}><Text style={s.clearDateText}>Clear date</Text></Pressable>}
    </View>
  );

  if (authLoading) return <View style={s.page}><CenteredLoading fullScreen message="Loading announcements…" color={COLORS.primary} /></View>;
  if (!user) return <Redirect href="/login" />;
  if (!canManage) return <Redirect href="/(tabs)" />;

  return (
    <View style={s.page}>
      <View style={s.header}>
        <View style={s.headerIcon}><Ionicons name="megaphone" size={21} color="#F6D17A" /></View>
        <View style={{ flex: 1 }}><Text style={s.eyebrow}>OSCA ADMIN</Text><Text style={s.title}>Announcements</Text><Text style={s.subtitle}>Share updates with AUREA residents</Text></View>
        <Pressable onPress={() => { setLoading(true); void load(); }} style={s.iconButton}><Ionicons name="refresh" size={20} color="#FFF" /></Pressable>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        <Pressable onPress={() => openEditor()} style={s.createButton}><Ionicons name="add" size={18} color="#FFF" /><Text style={s.createText}>New announcement</Text></Pressable>
        <Text style={s.helper}>You can publish multiple announcements. Disable or delete an announcement when it is no longer needed.</Text>
        <View style={s.filters}>
          <View style={s.searchField}>
            <Ionicons name="search" size={18} color={COLORS.faint} />
            <TextInput forceLight value={searchQuery} onChangeText={setSearchQuery} style={s.searchInput}
              placeholder="Search announcements" placeholderTextColor={COLORS.faint} accessibilityLabel="Search announcements" />
            {!!searchQuery && <Pressable onPress={() => setSearchQuery('')} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={COLORS.faint} />
            </Pressable>}
          </View>
          <View style={s.dateFilters}>
            {([
              { key: 'from' as const, label: 'Created from', value: createdFrom, onChange: setCreatedFrom },
              { key: 'until' as const, label: 'Created until', value: createdUntil, onChange: setCreatedUntil },
            ]).map((filter) => (
              <View key={filter.key} style={s.filterDateField}>
                <Text style={s.filterDateLabel}>{filter.label}</Text>
                {Platform.OS === 'web' ? React.createElement('input', {
                  type: 'date', value: filter.value,
                  onChange: (event: { target: { value: string } }) => filter.onChange(event.target.value),
                  'aria-label': filter.label,
                  style: { boxSizing: 'border-box', width: '100%', minHeight: 42, padding: 9, border: '1px solid #E1EADF', borderRadius: 10, backgroundColor: '#FFF', color: COLORS.ink, fontSize: 13 },
                }) : <Pressable style={s.filterDateButton} onPress={() => setFilterDatePickerFor(filter.key)} accessibilityRole="button" accessibilityLabel={`${filter.label}${filter.value ? ` ${filter.value}` : ''}`}>
                  <Text style={[s.filterDateValue, !filter.value && s.filterDatePlaceholder]}>{filter.value || 'Select date'}</Text>
                  <Ionicons name="calendar-outline" size={17} color={COLORS.primary} />
                </Pressable>}
              </View>
            ))}
            {(!!createdFrom || !!createdUntil) && <Pressable style={s.clearFilters} onPress={() => { setCreatedFrom(''); setCreatedUntil(''); }} accessibilityRole="button">
              <Text style={s.clearFiltersText}>Clear dates</Text>
            </Pressable>}
          </View>
          <View style={s.sortRow}>
            <Text style={s.sortLabel}>Sort by created date</Text>
            <View style={s.sortOptions}>
              {([{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }] as const).map((option) => (
                <Pressable key={option.value} onPress={() => setDateSort(option.value)} accessibilityRole="button" accessibilityState={{ selected: dateSort === option.value }} style={[s.sortOption, dateSort === option.value && s.sortOptionActive]}>
                  <Text style={[s.sortOptionText, dateSort === option.value && s.sortOptionTextActive]}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          {Platform.OS !== 'web' && filterDatePickerFor && (
            <View style={s.filterPicker}>
              <DateTimePicker
                value={(() => { const value = filterDatePickerFor === 'from' ? createdFrom : createdUntil; return value ? new Date(`${value}T12:00:00`) : new Date(); })()}
                mode="date" display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                onChange={(event, selectedDate) => {
                  if (event.type === 'dismissed') { setFilterDatePickerFor(null); return; }
                  if (selectedDate) (filterDatePickerFor === 'from' ? setCreatedFrom : setCreatedUntil)(dateInputValue(selectedDate));
                  if (Platform.OS !== 'ios') setFilterDatePickerFor(null);
                }}
              />
              {Platform.OS === 'ios' && <Pressable onPress={() => setFilterDatePickerFor(null)} style={s.dateDone}><Text style={s.dateDoneText}>Done</Text></Pressable>}
            </View>
          )}
        </View>
        {loading ? <CenteredLoading message="Loading announcements…" color={COLORS.primary} /> : items.length === 0 ? <Text style={s.empty}>No announcements yet.</Text> : filteredItems.length === 0 ? <Text style={s.empty}>No announcements match these filters.</Text> : filteredItems.map((item) => (
          <View key={item.id} style={s.card}>
            {item.image_url ? <Image source={{ uri: item.image_url }} style={s.cardImage} resizeMode="cover" /> : null}
            <View style={s.cardTop}>
              <View style={{ flex: 1 }}>
                <Text style={s.cardTitle}>{item.title}</Text>
                <Text style={s.date}>Created: {item.created_at ? new Date(item.created_at).toLocaleString() : 'Unknown'}</Text>
                {!!item.users && <Text style={s.date}>Created by OSCA: {[item.users.first_name, item.users.last_name].filter(Boolean).join(' ')}</Text>}
                {!!item.active_from && <Text style={s.date}>Active from: {new Date(item.active_from).toLocaleString()}</Text>}
                {!!item.active_until && <Text style={s.date}>Active until: {new Date(item.active_until).toLocaleString()}</Text>}
              </View>
              <View style={[s.published, !item.published && { backgroundColor: '#FDECEA' }]}><Text style={[s.publishedText, !item.published && { color: '#B3432E' }]}>{item.published ? 'Enabled' : 'Disabled'}</Text></View>
            </View>
            <Text style={s.body}>{item.body}</Text>
            <View style={s.actions}>
              <Pressable onPress={() => openEditor(item)} style={s.outline}><Text style={s.outlineText}>Edit</Text></Pressable>
              <Pressable onPress={() => void togglePublished(item)} style={s.outline}><Text style={s.outlineText}>{item.published ? 'Disable' : 'Enable'}</Text></Pressable>
              <Pressable onPress={() => { setDeleteError(''); setDeleteTarget(item); }} style={s.delete}><Text style={s.deleteText}>Delete</Text></Pressable>
            </View>
          </View>
        ))}
      </ScrollView>
      <Modal visible={!!deleteTarget} transparent animationType="fade" onRequestClose={() => { if (!deleteInFlight.current) setDeleteTarget(null); }}>
        <View style={s.backdrop}>
          <View style={s.modal}>
            <Text style={s.modalTitle}>Delete announcement?</Text>
            <Text style={s.body}>Delete &quot;{deleteTarget?.title}&quot;? Residents will no longer see this announcement.</Text>
            {deleteError ? <Text accessibilityRole="alert" style={s.deleteText}>{deleteError}</Text> : null}
            <View style={s.actions}>
              <Pressable accessibilityRole="button" disabled={deleting} onPress={() => setDeleteTarget(null)} style={s.outline}><Text style={s.outlineText}>Cancel</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={deleting ? 'Deleting announcement' : 'Confirm delete announcement'} disabled={deleting} onPress={remove} style={s.delete}>
                {deleting ? <ActivityIndicator color="#B42318" /> : <Text style={s.deleteText}>Delete</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={editorOpen} transparent animationType="fade" onRequestClose={closeEditor}>
        <View style={s.backdrop}>
          <View style={s.modal}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>{editing ? 'Edit announcement' : 'New announcement'}</Text>
              <Pressable onPress={closeEditor}><Ionicons name="close" size={22} color={COLORS.ink} /></Pressable>
            </View>
            <TextInput value={title} onChangeText={setTitle} placeholder="Announcement title" placeholderTextColor={COLORS.faint} style={s.input} />
            <TextInput value={body} onChangeText={setBody} placeholder="Write the announcement..." placeholderTextColor={COLORS.faint} style={[s.input, s.bodyInput]} multiline />
            {renderDateField('Active from', activeFrom, 'from', setActiveFrom)}
            {renderDateField('Active until', activeUntil, 'until', setActiveUntil)}
            {Platform.OS !== 'web' && datePickerFor && (
              <View style={s.datePicker}>
                <DateTimePicker
                  value={(() => {
                    const selected = datePickerFor === 'from' ? activeFrom : activeUntil;
                    return selected ? new Date(`${selected}T12:00:00`) : new Date();
                  })()}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  onChange={(event, selectedDate) => {
                    if (event.type === 'dismissed') {
                      setDatePickerFor(null);
                      return;
                    }
                    if (selectedDate) {
                      (datePickerFor === 'from' ? setActiveFrom : setActiveUntil)(dateInputValue(selectedDate));
                    }
                    if (Platform.OS !== 'ios') setDatePickerFor(null);
                  }}
                />
                {Platform.OS === 'ios' && <Pressable onPress={() => setDatePickerFor(null)} style={s.dateDone}><Text style={s.dateDoneText}>Done</Text></Pressable>}
              </View>
            )}
            <Pressable onPress={chooseImage} style={s.imageButton}><Ionicons name="image-outline" size={17} color={COLORS.primary} /><Text style={s.imageButtonText}>{imageUrl ? 'Change image' : 'Add image'}</Text></Pressable>
            {imageUrl && Platform.OS === 'web' ? (
              <View style={s.cropPanel}>
                <Text style={s.cropHint}>Adjust the 16:9 announcement image</Text>
                <View style={s.cropFrame}>
                  {React.createElement('img', {
                    src: imageUrl,
                    alt: 'Announcement image crop preview',
                    style: { width: '100%', height: '100%', objectFit: 'cover', objectPosition: `${imageX}% ${imageY}%`, transform: `scale(${imageZoom})` },
                  })}
                </View>
                <View style={s.cropControl}>
                  <Text style={s.cropHint}>Zoom</Text>
                  {React.createElement('input', { type: 'range', min: 1, max: 2.5, step: 0.05, value: imageZoom, onChange: (event: { target: { value: string } }) => setImageZoom(Number(event.target.value)), 'aria-label': 'Image zoom', style: { width: '100%' } })}
                </View>
                <View style={s.cropControl}>
                  <Text style={s.cropHint}>Horizontal position</Text>
                  {React.createElement('input', { type: 'range', min: 0, max: 100, value: imageX, onChange: (event: { target: { value: string } }) => setImageX(Number(event.target.value)), 'aria-label': 'Image horizontal position', style: { width: '100%' } })}
                </View>
                <View style={s.cropControl}>
                  <Text style={s.cropHint}>Vertical position</Text>
                  {React.createElement('input', { type: 'range', min: 0, max: 100, value: imageY, onChange: (event: { target: { value: string } }) => setImageY(Number(event.target.value)), 'aria-label': 'Image vertical position', style: { width: '100%' } })}
                </View>
              </View>
            ) : imageUrl ? <Image source={{ uri: imageUrl }} style={s.preview} resizeMode="cover" /> : null}
            {saveError ? <Text accessibilityRole="alert" style={s.saveError}>{saveError}</Text> : null}
            <Pressable onPress={save} disabled={saving} style={s.save}>{saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.saveText}>{editing ? 'Save changes' : 'Publish announcement'}</Text>}</Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F2F5EF' },
  header: { minHeight: 126, flexDirection: 'row', alignItems: 'center', gap: 14, margin: 18, padding: 20, borderRadius: 24, backgroundColor: '#0F3323' },
  iconButton: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.13)' },
  headerIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(242,200,121,0.16)' },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.1, color: '#A8D9B9' },
  title: { fontSize: 27, fontWeight: '800', color: '#FFF', marginTop: 3 },
  subtitle: { fontSize: 13, color: '#D5E6DA', marginTop: 3 },
  content: { padding: 22, gap: 12, width: '100%', maxWidth: 1480, alignSelf: 'center' },
  createButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, padding: 13, borderRadius: 13, backgroundColor: '#1F5C3E' },
  createText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  filters: { gap: 10, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#E1EADF', backgroundColor: '#FFF' },
  searchField: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, borderWidth: 1, borderColor: '#E1EADF', borderRadius: 11, backgroundColor: '#FFF' },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 9, color: COLORS.ink, fontSize: 14, backgroundColor: 'transparent' },
  dateFilters: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 },
  filterDateField: { flex: 1, minWidth: 145, gap: 5 },
  filterDateLabel: { color: '#41564A', fontSize: 11, fontWeight: '700' },
  filterDateButton: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingHorizontal: 10, borderWidth: 1, borderColor: '#E1EADF', borderRadius: 10, backgroundColor: '#FFF' },
  filterDateValue: { color: COLORS.ink, fontSize: 13 },
  filterDatePlaceholder: { color: COLORS.faint },
  clearFilters: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 8 },
  clearFiltersText: { color: COLORS.primary, fontSize: 12, fontWeight: '700' },
  sortRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 9, borderTopWidth: 1, borderTopColor: '#E8EEE6' },
  sortLabel: { color: '#41564A', fontSize: 12, fontWeight: '700' },
  sortOptions: { flexDirection: 'row', gap: 7 },
  sortOption: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 11, borderWidth: 1, borderColor: '#E1EADF', borderRadius: 999, backgroundColor: '#FFFFFF' },
  sortOptionActive: { borderColor: '#1F5C3E', backgroundColor: '#1F5C3E' },
  sortOptionText: { color: '#41564A', fontSize: 11, fontWeight: '700' },
  sortOptionTextActive: { color: '#FFFFFF' },
  filterPicker: { alignItems: 'center', padding: 8, borderWidth: 1, borderColor: '#E1EADF', borderRadius: 12 },
  card: { padding: 16, borderRadius: 16, backgroundColor: '#FFF', gap: 10, borderWidth: 1, borderColor: '#E1EADF' },
  cardImage: { width: '100%', height: 150, borderRadius: 12 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#0F1F16' },
  date: { fontSize: 11, color: '#7A8E83', marginTop: 4 },
  published: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10, backgroundColor: '#DDF1E4' },
  publishedText: { fontSize: 10, fontWeight: '700', color: '#1F5C3E' },
  body: { fontSize: 13, lineHeight: 20, color: '#41564A' },
  actions: { flexDirection: 'row', gap: 8 },
  outline: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: '#1F5C3E' },
  outlineText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700' },
  delete: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10, backgroundColor: '#FDECEA' },
  deleteText: { color: '#B3432E', fontSize: 12, fontWeight: '700' },
  empty: { padding: 30, textAlign: 'center', color: '#41564A' },
  helper: { paddingHorizontal: 10, paddingVertical: 6, textAlign: 'center', color: '#41564A', fontSize: 12 },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.4)' },
  modal: { width: '100%', maxWidth: 560, padding: 20, borderRadius: 20, backgroundColor: '#FFF', gap: 12 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#0F1F16' },
  input: { borderWidth: 1, borderColor: '#E1EADF', borderRadius: 12, padding: 12, color: '#0F1F16', fontSize: 13 },
  bodyInput: { minHeight: 120, textAlignVertical: 'top' },
  dateField: { gap: 6 },
  dateLabel: { fontSize: 13, fontWeight: '600', color: '#41564A' },
  dateButton: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: '#E1EADF', borderRadius: 12, paddingHorizontal: 12, backgroundColor: '#FFF' },
  dateButtonText: { color: '#0F1F16', fontSize: 14 },
  datePlaceholder: { color: '#7A8E83' },
  clearDate: { alignSelf: 'flex-start', paddingVertical: 2 },
  clearDateText: { color: '#1F5C3E', fontSize: 12, fontWeight: '600' },
  datePicker: { borderRadius: 12, borderWidth: 1, borderColor: '#E1EADF', alignItems: 'center', padding: 8 },
  dateDone: { alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 9, backgroundColor: '#1F5C3E' },
  dateDoneText: { color: '#FFF', fontWeight: '700' },
  saveError: { color: '#B42318', fontSize: 13, lineHeight: 19, padding: 10, borderRadius: 10, backgroundColor: '#FDECEA' },
  imageButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, padding: 11, borderRadius: 12, borderWidth: 1, borderColor: '#BFD6C5' },
  imageButtonText: { color: '#1F5C3E', fontSize: 13, fontWeight: '700' },
  preview: { width: '100%', height: 130, borderRadius: 12 },
  cropPanel: { gap: 9, padding: 12, borderWidth: 1, borderColor: '#E1EADF', borderRadius: 12, backgroundColor: '#F8FAF7' },
  cropHint: { color: '#41564A', fontSize: 12, fontWeight: '600' },
  cropFrame: { width: '100%', aspectRatio: 16 / 9, overflow: 'hidden', borderRadius: 10, backgroundColor: '#E8EEE6' },
  cropControl: { gap: 3 },
  save: { padding: 13, borderRadius: 12, alignItems: 'center', backgroundColor: '#1F5C3E' },
  saveText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
});

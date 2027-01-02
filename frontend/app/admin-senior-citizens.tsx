import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { useFocusEffect, useRouter } from 'expo-router';
import { API_BASE_URL } from '../services/loloApi';
import { useAuth } from '../context/AuthContext';
import { downloadSeniorTable, type ExportCell } from '../services/seniorTableExport';
import * as DocumentPicker from 'expo-document-picker';
import { SENIOR_CATEGORIES } from '../data/seniorCategories';

type Senior = Record<string, unknown>;
const ADMIN_CATEGORY_OPTIONS = [...SENIOR_CATEGORIES, 'Deceased'];
const fields = [
  ['id', 'Record ID'], ['accountStatus', 'Account status'], ['oscaIdNumber', 'OSCA ID'],
  ['lastName', 'Last name'], ['firstName', 'First name'], ['middleName', 'Middle name'],
  ['dob', 'Date of birth'], ['placeOfBirth', 'Place of birth'], ['age', 'Age'], ['gender', 'Gender'],
  ['civilStatus', 'Civil status'], ['contact', 'Contact number'],
  ['email', 'Email'], ['address', 'Residential address'],
  ['spouse', 'Spouse'], ['children', 'Children'],
  ['monthlyIncome', 'Monthly income'], ['sourceOfIncome', 'Source of income'],
  ['occupation', 'Occupation'], ['category', 'Category'], ['illness', 'Illness'],
  ['transferMembership', 'Transfer Membership'],
  ['avatarUrl', 'Photo / face enrollment'], ['birthCertificate', 'Birth certificate'],
  ['digitalSignature', 'Digital signature'], ['role', 'Role'], ['createdAt', 'Registered on'],
] as const;
const CIVIL_STATUSES = ['Single', 'Married', 'Widowed', 'Separated', 'Divorced'] as const;
const FIELD_LABELS: Record<string, string> = {
  first_name: 'First Name',
  middle_name: 'Middle Name',
  last_name: 'Last Name',
  dob: 'Birthday',
  address: 'Residential Address',
  address_specification: 'Place Note / Address Specification',
  civil_status: 'Civil Status',
  spouse: 'Spouse',
  category: 'Category',
};
type UpdateRequestItem = {
  id: number;
  seniorRecordId: number;
  userId: number;
  seniorName: string;
  seniorDob: string;
  userEmail: string;
  fieldName: string;
  oldValue: string;
  proposedValue: string;
  status: 'pending' | 'approved' | 'rejected' | string;
  reviewedBy?: number | null;
  reviewedAt?: string | null;
  createdAt: string;
};
type SeniorField = typeof fields[number];
const documents = new Set(['avatarUrl', 'birthCertificate', 'digitalSignature']);
const superAdminOnlyFields = new Set<SortKey>(['role', 'createdAt']);
type SortKey = typeof fields[number][0];

const barangays = [
  'Aguho', 'Magtanggol', 'Martires Del 96', 'Poblacion', 'San Pedro',
  'San Roque', 'Santa Ana', 'Santo Rosario-Kanluran', 'Santo Rosario-Silangan', 'Tabacalera',
];

const C = {
  bg: '#F2F5EF', surface: '#FFFFFF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD',
  brand: '#1F5C3E', brandMid: '#2B7A50', brandDark: '#0F3323', brandSoft: '#E1F1E7',
  amber: '#A8620B', amberSoft: '#FCEFD6', gold: '#F2C879',
  blue: '#2F5597', blueSoft: '#E3ECFA',
  danger: '#B3432E', dangerSoft: '#FBE7E2', zebra: '#F8FAF6', hover: '#EEF5F0', selected: '#E8F3EC',
};

const avatarTones: readonly (readonly [string, string])[] = [
  ['#E1F1E7', '#1F5C3E'], ['#FCEFD6', '#A8620B'], ['#E3ECFA', '#2F5597'],
  ['#F3E6F5', '#7B3F8C'], ['#FBE7E2', '#B3432E'],
];

function initialsOf(record: Senior): string {
  const first = String(record.firstName ?? '').trim().charAt(0);
  const last = String(record.lastName ?? '').trim().charAt(0);
  return (first + last).toUpperCase() || '?';
}

function toneOf(record: Senior): readonly [string, string] {
  const seed = Number(record.id);
  const index = Number.isFinite(seed) ? Math.abs(seed) : initialsOf(record).charCodeAt(0);
  return avatarTones[index % avatarTones.length];
}

function Avatar({ record, size = 34 }: { record: Senior; size?: number }) {
  const [bg, fg] = toneOf(record);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: fg, fontFamily: 'InterBody', fontSize: size * 0.38, fontWeight: '800' }}>{initialsOf(record)}</Text>
    </View>
  );
}

function barangayOf(record: Senior): string | null {
  const normalize = (value: unknown) => String(value ?? '').toLowerCase()
    .replace(/\bsta\.?\s+/g, 'santa ').replace(/\bsto\.?\s+/g, 'santo ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
  const address = ` ${normalize(record.barangay || record.address)} `;
  return barangays.find(name => address.includes(` ${normalize(name)} `))
    ?? (typeof record.barangay === 'string' && record.barangay.trim() ? record.barangay.trim() : null);
}

function cellValue(record: Senior, key: SortKey): unknown {
  if (key === 'age') return ageOf(record.dob);
  if (key === 'transferMembership') {
    const transferred = Boolean(record.transferMembership);
    return `${transferred ? 'True' : 'False'}${transferred && record.transferDestination ? ` · ${transferCity(record.transferDestination)}` : ''}`;
  }
  return record[key];
}

function transferCity(value: unknown): string {
  const address = String(value ?? '').trim();
  if (!address) return '';
  const parts = address.split(',').map(part => part.trim()).filter(Boolean)
    .filter(part => !/^philippines$/i.test(part) && !/^metro manila$/i.test(part));
  const city = [...parts].reverse().find(part => /\b(city|municipality)\b/i.test(part) || /^pateros$/i.test(part));
  return city || parts[parts.length - 1] || address;
}

function sortValue(record: Senior, key: SortKey): string | number | null {
  const value = cellValue(record, key);
  if (value === null || value === undefined || value === '') return null;
  if (documents.has(key)) return value ? 1 : 0;
  if (key === 'id' || key === 'age' || key === 'monthlyIncome') {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  if (key === 'dob' || key === 'createdAt') {
    const timestamp = Date.parse(key === 'dob' ? birthday(value) : String(value));
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (key === 'children' && Array.isArray(value)) return value.map(child => String(child?.name ?? '')).join(', ');
  return String(value).trim();
}

function ageOf(value: unknown): number | null {
  const text = String(value ?? '');
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const slash = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!iso && !slash) return null;
  const [year, month, day] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : [Number(slash![3]), Number(slash![1]), Number(slash![2])];
  const birth = new Date(year, month - 1, day);
  if (birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day) return null;
  const today = new Date();
  return today.getFullYear() - year - Number(today.getMonth() < month - 1
    || (today.getMonth() === month - 1 && today.getDate() < day));
}

function birthday(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Not provided';
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/);
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!iso && !slash) return raw;
  const [year, month, day] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : [Number(slash![3]), Number(slash![1]), Number(slash![2])];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return raw;
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.map(display).join('\n') : '—';
  if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${display(item)}`).join(', ');
  return String(value);
}

type StatTone = 'brand' | 'amber' | 'blue';
const statTones: Record<StatTone, { bg: string; fg: string }> = {
  brand: { bg: C.brandSoft, fg: C.brand },
  amber: { bg: C.amberSoft, fg: C.amber },
  blue: { bg: C.blueSoft, fg: C.blue },
};

function StatCard({ label, value, icon, tone = 'brand', progress, compact }: {
  label: string; value: string | number; icon: React.ComponentProps<typeof Ionicons>['name'];
  tone?: StatTone; progress?: number; compact?: boolean;
}) {
  const palette = statTones[tone];
  return (
    <View style={[s.stat, compact && s.statCompact]}>
      <View style={s.statTop}>
        <View style={[s.statIcon, { backgroundColor: palette.bg }]}>
          <Ionicons name={icon} size={18} color={palette.fg} />
        </View>
        <Text style={s.statLabel} numberOfLines={1}>{label}</Text>
      </View>
      <Text style={s.statValue}>{value}</Text>
      {progress !== undefined && (
        <View style={s.progressTrack} accessibilityLabel={`${label}: ${progress}%`}>
          <View style={[s.progressFill, { width: `${Math.max(0, Math.min(100, progress))}%`, backgroundColor: palette.fg }]} />
        </View>
      )}
    </View>
  );
}

function Pill({ text, tone }: { text: string; tone: 'good' | 'warn' | 'neutral' }) {
  const bg = tone === 'good' ? C.brandSoft : tone === 'warn' ? C.amberSoft : C.zebra;
  const fg = tone === 'good' ? C.brand : tone === 'warn' ? C.amber : C.muted;
  return (
    <View style={[s.pill, { backgroundColor: bg }]}>
      <View style={[s.pillDot, { backgroundColor: fg }]} />
      <Text style={[s.pillText, { color: fg }]}>{text}</Text>
    </View>
  );
}

function StateCard({ icon, tone = 'brand', loading, title, text, children }: {
  icon?: React.ComponentProps<typeof Ionicons>['name']; tone?: StatTone | 'danger';
  loading?: boolean; title?: string; text?: string; children?: React.ReactNode;
}) {
  const palette = tone === 'danger' ? { bg: C.dangerSoft, fg: C.danger } : statTones[tone];
  return (
    <View style={s.stateCard}>
      {loading ? <ActivityIndicator color={C.brand} size="large" /> : icon ? (
        <View style={[s.stateIcon, { backgroundColor: palette.bg }]}><Ionicons name={icon} size={30} color={palette.fg} /></View>
      ) : null}
      {!!title && <Text style={s.stateTitle}>{title}</Text>}
      {!!text && <Text style={s.stateText}>{text}</Text>}
      {children}
    </View>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove filter ${label}`} style={({ pressed }) => [s.chip, pressed && s.pressed]}>
      <Text style={s.chipText} numberOfLines={1}>{label}</Text>
      <Ionicons name="close" size={13} color={C.brand} />
    </Pressable>
  );
}

const columnWidths: Record<SortKey, number> = {
  id: 110, accountStatus: 150, oscaIdNumber: 170, lastName: 160, firstName: 160, middleName: 160,
  dob: 180, placeOfBirth: 220, age: 85, gender: 120, civilStatus: 140, contact: 170, email: 260,
  address: 320, spouse: 200, children: 300, monthlyIncome: 170, sourceOfIncome: 190, transferMembership: 190,
  occupation: 200, category: 190, illness: 240, avatarUrl: 185, birthCertificate: 180,
  digitalSignature: 170, role: 140, createdAt: 210,
};
const DEFAULT_NATIVE_ROW_HEIGHT = 88;
const DENSE_NATIVE_ROW_HEIGHT = 64;
const MAX_NATIVE_ROW_HEIGHT = 128;
const FROZEN_SHADOW = '4px 0 8px rgba(15,51,35,0.10)';
const tableText = (record: Senior, key: SortKey) => display(cellValue(record, key));

const baseHtmlCell: React.CSSProperties = { borderBottom: `1px solid ${C.line}`, textAlign: 'left', verticalAlign: 'middle', lineHeight: '21px', overflowWrap: 'anywhere' };
const joinShadow = (...parts: (string | false | undefined | null)[]) => parts.filter(Boolean).join(', ') || undefined;

function SeniorTable({ records, columns, sort, ascending, onSort, renderCell }: {
  columns: readonly SeniorField[];
  records: Senior[]; sort: SortKey; ascending: boolean; onSort: (key: SortKey) => void;
  renderCell: (record: Senior, key: SortKey, label: string) => React.ReactNode;
}) {
  const nameColumns = columns.filter(([key]) => ['lastName', 'firstName', 'middleName'].includes(key));
  const { width, height } = useWindowDimensions();
  const compact = width < 700;
  const detailColumns = columns.filter(([key]) => !['lastName', 'firstName', 'middleName'].includes(key))
    .map(([key, label]) => [key, label, compact && key === 'id' ? 180 : columnWidths[key]] as const);
  const detailWidth = detailColumns.reduce((sum, [, , columnWidth]) => sum + columnWidth, 0);
  const nameWidth = width < 1100 ? 120 : 160;
  const showAvatar = nameWidth >= 160;
  const frozenWidth = compact ? 190 : nameWidth * 3;
  const tableHeight = Math.max(360, Math.min(820, height * 0.72));
  const [dense, setDense] = useState(false);
  const baseRowHeight = dense ? DENSE_NATIVE_ROW_HEIGHT : DEFAULT_NATIVE_ROW_HEIGHT;
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const rowElements = useRef<Record<string, HTMLTableRowElement | null>>({});
  const webViewport = useRef<HTMLDivElement | null>(null);
  const nativeScroll = useRef<React.ElementRef<typeof ScrollView> | null>(null);
  const nativeDetailScroll = useRef<React.ElementRef<typeof ScrollView> | null>(null);
  const selectedIndex = records.findIndex((record) => String(record.id) === selectedRow);
  const [selectedColumnIndex, setSelectedColumnIndex] = useState(0);
  const chooseDensity = (next: boolean) => {
    if (next === dense) return;
    setDense(next);
    setRowHeights({});
  };
  const cellStyle: React.CSSProperties = { ...baseHtmlCell, padding: dense ? '6px 14px' : '12px 16px' };
  const moveToRow = (direction: -1 | 1) => {
    if (!records.length) return;
    const targetIndex = Math.max(0, Math.min(records.length - 1, selectedIndex < 0 ? (direction > 0 ? 0 : records.length - 1) : selectedIndex + direction));
    const target = records[targetIndex];
    const targetId = String(target.id);
    setSelectedRow(targetId);
    if (Platform.OS === 'web') {
      rowElements.current[targetId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    } else {
      const offset = records.slice(0, targetIndex).reduce((sum, record) => sum + (rowHeights[String(record.id)] || baseRowHeight), 56);
      nativeScroll.current?.scrollTo({ y: offset, animated: true });
    }
  };
  const rowNavigator = (
    <View style={t.navigatorGroup}>
      <Ionicons name="reorder-four-outline" size={16} color={C.muted} />
      <Text style={t.rowNavigatorLabel}>{selectedIndex >= 0 ? `Row ${selectedIndex + 1} of ${records.length}` : `${records.length} rows`}</Text>
      <View style={t.rowNavigatorActions}>
        <Pressable onPress={() => moveToRow(-1)} disabled={!records.length || selectedIndex <= 0}
          accessibilityRole="button" accessibilityLabel="Move to previous senior row"
          style={({ pressed }) => [t.rowArrow, (pressed || !records.length || selectedIndex <= 0) && t.rowArrowDisabled]}>
          <Ionicons name="chevron-up" size={18} color={selectedIndex <= 0 ? C.muted : C.brand} />
        </Pressable>
        <Pressable onPress={() => moveToRow(1)} disabled={!records.length || selectedIndex >= records.length - 1}
          accessibilityRole="button" accessibilityLabel="Move to next senior row"
          style={({ pressed }) => [t.rowArrow, (pressed || !records.length || selectedIndex >= records.length - 1) && t.rowArrowDisabled]}>
          <Ionicons name="chevron-down" size={18} color={selectedIndex >= records.length - 1 ? C.muted : C.brand} />
        </Pressable>
      </View>
    </View>
  );
  const moveToColumn = (direction: -1 | 1) => {
    const targetIndex = Math.max(0, Math.min(detailColumns.length - 1, selectedColumnIndex + direction));
    setSelectedColumnIndex(targetIndex);
    const offset = detailColumns.slice(0, targetIndex).reduce((sum, [, , columnWidth]) => sum + columnWidth, 0);
    if (Platform.OS === 'web') webViewport.current?.scrollTo({ left: offset, behavior: 'smooth' });
    else nativeDetailScroll.current?.scrollTo({ x: offset, animated: true });
  };
  const columnNavigator = (
    <View style={t.navigatorGroup}>
      <Ionicons name="swap-horizontal-outline" size={16} color={C.muted} />
      <Text style={t.rowNavigatorLabel}>Column {selectedColumnIndex + 1} of {detailColumns.length}</Text>
      <View style={t.rowNavigatorActions}>
        <Pressable onPress={() => moveToColumn(-1)} disabled={selectedColumnIndex <= 0}
          accessibilityRole="button" accessibilityLabel="Move to previous table column"
          style={({ pressed }) => [t.rowArrow, (pressed || selectedColumnIndex <= 0) && t.rowArrowDisabled]}>
          <Ionicons name="chevron-back" size={18} color={selectedColumnIndex <= 0 ? C.muted : C.brand} />
        </Pressable>
        <Pressable onPress={() => moveToColumn(1)} disabled={selectedColumnIndex >= detailColumns.length - 1}
          accessibilityRole="button" accessibilityLabel="Move to next table column"
          style={({ pressed }) => [t.rowArrow, (pressed || selectedColumnIndex >= detailColumns.length - 1) && t.rowArrowDisabled]}>
          <Ionicons name="chevron-forward" size={18} color={selectedColumnIndex >= detailColumns.length - 1 ? C.muted : C.brand} />
        </Pressable>
      </View>
    </View>
  );
  const densityToggle = (
    <View style={t.densityToggle} accessibilityRole="radiogroup" accessibilityLabel="Row density">
      {([['Comfortable', false], ['Compact', true]] as const).map(([label, value]) => (
        <Pressable key={label} onPress={() => chooseDensity(value)} accessibilityRole="radio" accessibilityState={{ selected: dense === value }}
          style={({ pressed }) => [t.densityOption, dense === value && t.densityOptionActive, pressed && t.rowArrowDisabled]}>
          <Text style={[t.densityText, dense === value && t.densityTextActive]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
  const tableNavigator = <View style={t.tableNavigator}>{densityToggle}{rowNavigator}{columnNavigator}</View>;
  const footer = (
    <View style={t.footer}>
      <View style={t.footerDot} />
      <Text style={t.footerText}>
        {records.length} {records.length === 1 ? 'row' : 'rows'} · {columns.length} columns. Names stay pinned while you scroll sideways.
      </Text>
    </View>
  );
  const measureRow = (id: string, textHeight: number) => {
    const measured = Math.min(MAX_NATIVE_ROW_HEIGHT, Math.max(baseRowHeight, Math.ceil(textHeight) + (dense ? 18 : 28)));
    setRowHeights(current => measured > (current[id] || baseRowHeight) ? { ...current, [id]: measured } : current);
  };
  const header = (key: SortKey, label: string) => (
    <Pressable onPress={() => onSort(key)} accessibilityRole="button" accessibilityLabel={`Sort by ${label}, ${sort === key && ascending ? 'descending' : 'ascending'}`} style={t.headingButton}>
      <Text style={[t.heading, sort === key && t.headingActive]} numberOfLines={1}>{label}</Text>
      <Ionicons name={sort === key ? ascending ? 'arrow-up' : 'arrow-down' : 'swap-vertical'} size={13} color={sort === key ? C.gold : '#7FA38E'} />
    </Pressable>
  );
  const nativeHeadCell = (key: SortKey, label: string, cellWidth: number, paddingHorizontal = 16) => (
    <View key={key} style={[t.nativeHeadCell, { width: cellWidth, paddingHorizontal }, sort === key && t.nativeHeadCellActive]}>{header(key, label)}</View>
  );
  const identity = (record: Senior) => (
    <View style={t.identityRow} onLayout={Platform.OS === 'web' ? undefined : event => measureRow(String(record.id), event.nativeEvent.layout.height)}>
      <Avatar record={record} size={dense ? 30 : 36} />
      <View style={t.identity}>
        {nameColumns.map(([key, label]) => key === 'middleName' && !record[key] ? null : (
          <Pressable key={key} onPress={() => setSelectedRow(String(record.id))} onFocus={() => setSelectedRow(String(record.id))}
            accessibilityRole="button" accessibilityLabel={`${label}: ${tableText(record, key)}`} accessibilityState={{ selected: selectedRow === String(record.id) }}
            style={t.compactNameCell}>
            <Text style={key === 'lastName' ? t.name : key === 'middleName' ? t.small : t.value}>{tableText(record, key)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
  const cell = (record: Senior, key: SortKey) => (
    <View onLayout={Platform.OS === 'web' ? undefined : event => measureRow(String(record.id), event.nativeEvent.layout.height)}>
      {renderCell(record, key, fields.find(([field]) => field === key)?.[1] || key)}
    </View>
  );

  if (Platform.OS === 'web') {
    const activeLine = (key: SortKey) => sort === key && `inset 0 -3px 0 ${C.gold}`;
    return (
      <View style={{ gap: 8 }}>
        {tableNavigator}
        <div role="region" aria-label="Senior citizen registry. Names stay fixed while scrolling through rows and columns." tabIndex={0}
          ref={webViewport} style={{ height: tableHeight, overflow: 'auto', scrollbarWidth: 'thin', scrollbarColor: '#BDD2C3 transparent', border: `1px solid ${C.line}`, borderRadius: 20, background: C.surface, isolation: 'isolate', boxShadow: '0 1px 2px rgba(19,32,26,0.06), 0 8px 24px rgba(19,32,26,0.06)' } as React.CSSProperties}>
          <table style={{ width: frozenWidth + detailWidth, tableLayout: 'fixed', borderCollapse: 'separate', borderSpacing: 0, fontFamily: 'InterBody, system-ui, sans-serif', fontSize: 13, color: C.ink }}>
          <caption style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>Senior citizen registry</caption>
          <colgroup>
            {compact ? <col style={{ width: frozenWidth }} /> : nameColumns.map(([key]) => <col key={key} style={{ width: nameWidth }} />)}
            {detailColumns.map(([key, , columnWidth]) => <col key={key} style={{ width: columnWidth }} />)}
          </colgroup>
          <thead><tr>
            {compact ? <th scope="col" style={{ ...cellStyle, position: 'sticky', left: 0, top: 0, zIndex: 4, height: 52, background: C.brandDark, color: '#FFF', borderBottom: 'none', boxShadow: joinShadow(activeLine('lastName'), FROZEN_SHADOW) }}>{header('lastName', 'Senior citizen')}</th>
              : nameColumns.map(([key, label], index) => <th key={key} scope="col" aria-sort={sort === key ? ascending ? 'ascending' : 'descending' : 'none'}
                style={{ ...cellStyle, borderBottom: 'none', height: 52, position: 'sticky', top: 0, left: index * nameWidth, zIndex: 4, background: C.brandDark, boxShadow: joinShadow(activeLine(key), index === 2 && FROZEN_SHADOW) }}>{header(key, label)}</th>)}
            {detailColumns.map(([key, label]) => <th key={key} scope="col" aria-sort={sort === key ? ascending ? 'ascending' : 'descending' : 'none'}
              style={{ ...cellStyle, borderBottom: 'none', height: 52, position: 'sticky', top: 0, zIndex: 3, background: C.brandDark, boxShadow: joinShadow(activeLine(key)) }}>{header(key, label)}</th>)}
          </tr></thead>
          <tbody>{records.map((record, index) => {
            const id = String(record.id);
            const selected = selectedRow === id;
            const hovered = hoveredRow === id;
            const background = selected ? C.selected : hovered ? C.hover : index % 2 ? C.zebra : C.surface;
            const focusBorder = selected ? `inset 0 2px 0 ${C.brandMid}, inset 0 -2px 0 ${C.brandMid}` : '';
            const [avatarBg, avatarFg] = toneOf(record);
            return <tr key={id} ref={(node) => { rowElements.current[id] = node; }} onMouseEnter={() => setHoveredRow(id)} onMouseLeave={() => setHoveredRow(current => current === id ? null : current)}>
              {compact ? <td style={{ ...cellStyle, position: 'sticky', left: 0, zIndex: 2, background, boxShadow: joinShadow(focusBorder, selected && `inset 3px 0 0 ${C.brandMid}`, FROZEN_SHADOW) }}>{identity(record)}</td>
                : nameColumns.map(([key, label], nameIndex) => <td key={key} title={documents.has(key) ? undefined : tableText(record, key)} tabIndex={0}
                  aria-label={`${label}: ${tableText(record, key)}${selectedRow === id ? ', selected' : ''}`}
                  onClick={() => setSelectedRow(id)} onFocus={() => setSelectedRow(id)}
                  onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedRow(id); } }}
                  style={{ ...cellStyle, position: 'sticky', left: nameIndex * nameWidth, zIndex: 2,
                    background, cursor: 'pointer', fontWeight: key === 'lastName' ? 700 : 500, transition: 'background 120ms ease',
                    boxShadow: joinShadow(focusBorder, selected && nameIndex === 0 && `inset 3px 0 0 ${C.brandMid}`, nameIndex === 2 && FROZEN_SHADOW) }}>
                  {key === 'lastName' && showAvatar ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ width: dense ? 26 : 30, height: dense ? 26 : 30, flexShrink: 0, borderRadius: 15, background: avatarBg, color: avatarFg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800 }}>{initialsOf(record)}</span>
                      <span>{tableText(record, key)}</span>
                    </div>
                  ) : tableText(record, key)}
                </td>)}
              {detailColumns.map(([key]) => <td key={key} title={documents.has(key) ? undefined : tableText(record, key)} style={{ ...cellStyle, background, transition: 'background 120ms ease', boxShadow: joinShadow(focusBorder, selected && key === detailColumns[detailColumns.length - 1][0] && `inset -2px 0 0 ${C.brandMid}`) }}>
                <div style={{ maxHeight: dense ? 42 : 66, overflowY: 'auto', scrollbarWidth: 'thin' } as React.CSSProperties}>
                  {renderCell(record, key, fields.find(([field]) => field === key)?.[1] || key)}
                </div>
              </td>)}
            </tr>;
          })}</tbody>
          </table>
        </div>
        {footer}
      </View>
    );
  }
  // A single vertical scroller keeps the frozen and moving cells aligned on native.
  return <View style={{ gap: 8 }}>
    {tableNavigator}
    <View style={[t.nativeTable, { height: tableHeight }]}>
    <ScrollView ref={nativeScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={t.nativeTableRow}>
        <View style={[t.frozenPane, { width: frozenWidth }]}>
          <View style={[t.nativeHeader, { width: frozenWidth }]}>
            {compact ? nativeHeadCell('lastName', 'Senior citizen', frozenWidth, 14) : nameColumns.map(([key, label]) => nativeHeadCell(key, label, nameWidth, 14))}
          </View>
            {records.map((record, index) => <View key={String(record.id)} style={[t.nativeRow, { height: rowHeights[String(record.id)] || baseRowHeight, backgroundColor: index % 2 ? C.zebra : C.surface }, selectedRow === String(record.id) && t.selectedRow]}>
            {compact ? <View style={t.nativeCell}>{identity(record)}</View> : nameColumns.map(([key, label]) => <Pressable key={key}
              onPress={() => setSelectedRow(String(record.id))} accessibilityRole="button" accessibilityLabel={`${label}: ${tableText(record, key)}`}
              accessibilityState={{ selected: selectedRow === String(record.id) }}
              style={[t.nativeCell, t.nameCell, { width: nameWidth }]}>{cell(record, key)}</Pressable>)}
          </View>)}
        </View>
        <ScrollView ref={nativeDetailScroll} horizontal nestedScrollEnabled style={{ flex: 1 }} contentContainerStyle={{ width: detailWidth }} keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
          <View style={{ width: detailWidth }}>
            <View style={t.nativeHeader}>{detailColumns.map(([key, label, columnWidth]) => nativeHeadCell(key, label, columnWidth))}</View>
          {records.map((record, index) => <View key={String(record.id)} style={[t.nativeRow, { height: rowHeights[String(record.id)] || baseRowHeight, backgroundColor: index % 2 ? C.zebra : C.surface }, selectedRow === String(record.id) && t.selectedRow]}>
              {detailColumns.map(([key, , columnWidth]) => <View key={key} style={[t.nativeCell, { width: columnWidth }]}>{cell(record, key)}</View>)}
            </View>)}
          </View>
        </ScrollView>
      </View>
    </ScrollView>
    </View>
    {footer}
  </View>;
}

function SeniorCards({ records, columns, renderCell }: {
  columns: readonly SeniorField[];
  records: Senior[];
  renderCell: (record: Senior, key: SortKey, label: string) => React.ReactNode;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailColumns = columns.filter(([key]) => !['firstName', 'middleName', 'lastName'].includes(key));

  return (
    <View style={s.seniorCardList}>
      {records.map(record => {
        const id = String(record.id);
        const expanded = expandedId === id;
        const name = [record.firstName, record.middleName, record.lastName].filter(Boolean).join(' ') || 'Name not provided';
        const age = ageOf(record.dob);
        return (
          <View key={id} style={s.seniorCard}>
            <Pressable onPress={() => setExpandedId(expanded ? null : id)} accessibilityRole="button"
              accessibilityState={{ expanded }} accessibilityLabel={`${expanded ? 'Collapse' : 'Expand'} record for ${name}`}
              style={({ pressed }) => [s.seniorCardHeader, pressed && s.pressed]}>
              <Avatar record={record} size={48} />
              <View style={s.seniorCardIdentity}>
                <Text style={s.seniorCardName}>{name}</Text>
                <Text style={s.seniorCardId}>{String(record.oscaIdNumber || `Record #${record.id}`)}</Text>
                <View style={s.seniorCardBadges}>
                  {!!record.category && <View style={s.seniorCardBadge}><Text style={s.seniorCardBadgeText}>{String(record.category)}</Text></View>}
                  {age !== null && <View style={s.seniorCardBadge}><Text style={s.seniorCardBadgeText}>{age} years old</Text></View>}
                  {renderCell(record, 'accountStatus', 'Account status')}
                </View>
              </View>
              <View style={s.seniorCardRight}>
                <Text style={s.seniorCardRecord}>Record {String(record.id)}</Text>
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={C.muted} />
              </View>
            </Pressable>
            {expanded && (
              <View style={s.seniorCardDetails}>
                {detailColumns.map(([key, label]) => (
                  <View key={key} style={s.seniorCardField}>
                    <Text style={s.seniorCardFieldLabel}>{label}</Text>
                    <View style={s.seniorCardFieldValue}>{renderCell(record, key, label)}</View>
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
      <View style={s.seniorCardFooter}>
        <View style={t.footerDot} />
        <Text style={t.footerText}>{records.length} {records.length === 1 ? 'record' : 'records'} · Open a card to view record details.</Text>
      </View>
    </View>
  );
}

export default function AdminSeniorCitizens() {
  const { width: screenWidth } = useWindowDimensions();
  const compact = screenWidth < 600;
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const role = String(user?.role ?? '').trim().toLowerCase();
  const allowed = ['osca admin', 'super admin'].includes(role);
  const visibleFields = useMemo<readonly SeniorField[]>(
    () => fields.filter(([key]) => role === 'super admin' || !superAdminOnlyFields.has(key)),
    [role],
  );
  const visibleNameColumns = visibleFields.filter(([key]) => ['lastName', 'firstName', 'middleName'].includes(key));
  const [records, setRecords] = useState<Senior[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedBarangay, setSelectedBarangay] = useState('All barangays');
  const [barangayMenuOpen, setBarangayMenuOpen] = useState(false);
  const [preview, setPreview] = useState<{ uri: string; title: string; pdf: boolean } | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('lastName');
  const [ascending, setAscending] = useState(true);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ title: string; message: string; success: boolean } | null>(null);
  const [importPreview, setImportPreview] = useState<{
    filename: string;
    records: Array<{
      rowNumber: number;
      lastName: string;
      firstName: string;
      middleName: string;
      dob: string;
      address: string;
      civilStatus: string;
      spouse: string;
      status: 'valid' | 'duplicate' | 'invalid';
      issues: string[];
    }>;
    summary: { total: number; valid: number; duplicate: number; invalid: number };
  } | null>(null);
  const [confirmingImport, setConfirmingImport] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    lastName: '',
    firstName: '',
    middleName: '',
    oscaIdNumber: '',
    dob: '',
    barangay: '',
    houseNo: '',
    street: '',
    subdivision: '',
    addressSpecification: '',
    civilStatus: '',
    spouse: '',
  });
  const [addBarangayOpen, setAddBarangayOpen] = useState(false);
  const [addError, setAddError] = useState('');
  const [savingAdd, setSavingAdd] = useState(false);
  const [actionBanner, setActionBanner] = useState('');
  const [updateRequests, setUpdateRequests] = useState<UpdateRequestItem[]>([]);
  const [updateRequestsOpen, setUpdateRequestsOpen] = useState(false);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [requestFilter, setRequestFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [reviewingRequestId, setReviewingRequestId] = useState<number | null>(null);
  const [bulkBusyRecordId, setBulkBusyRecordId] = useState<number | null>(null);
  const [expandedRecordIds, setExpandedRecordIds] = useState<Record<number, boolean>>({});
  const [bulkConfirm, setBulkConfirm] = useState<{
    seniorRecordId: number;
    seniorName: string;
    pendingCount: number;
    action: 'approve-all' | 'reject-all';
  } | null>(null);
  const [requestError, setRequestError] = useState('');
  const [addressEditor, setAddressEditor] = useState<Senior | null>(null);
  const [addressDraft, setAddressDraft] = useState('');
  const [addressSaveError, setAddressSaveError] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const [categoryEditor, setCategoryEditor] = useState<Senior | null>(null);
  const [categoryDraft, setCategoryDraft] = useState('');
  const [categorySaveError, setCategorySaveError] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [oscaIdEditor, setOscaIdEditor] = useState<Senior | null>(null);
  const [oscaIdDraft, setOscaIdDraft] = useState('');
  const [oscaIdSaveError, setOscaIdSaveError] = useState('');
  const [savingOscaId, setSavingOscaId] = useState(false);
  const sessionToken = user?.token;
  const chooseSort = (key: SortKey) => {
    if (key === sortKey) setAscending(current => !current);
    else { setSortKey(key); setAscending(true); }
  };
  const loadUpdateRequests = useCallback(async () => {
    if (!sessionToken) return;
    setLoadingRequests(true);
    setRequestError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/update-requests`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not load update requests.');
      setUpdateRequests(Array.isArray(data.requests) ? data.requests : []);
    } catch (cause) {
      setRequestError(cause instanceof Error ? cause.message : 'Could not load update requests.');
    } finally {
      setLoadingRequests(false);
    }
  }, [sessionToken]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (!sessionToken) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not load senior citizens.');
      setRecords(data.records ?? []);
      void loadUpdateRequests();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load senior citizens.');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, loadUpdateRequests]);
  useFocusEffect(useCallback(() => { if (!authLoading && allowed) void load(); }, [authLoading, allowed, load]));
  const seniors = useMemo(() => [...records].sort((a, b) => {
    for (const key of ['lastName', 'firstName', 'middleName']) {
      const comparison = String(a[key] ?? '').trim().localeCompare(String(b[key] ?? '').trim(), 'en', { sensitivity: 'base' });
      if (comparison) return comparison;
    }
    return 0;
  }), [records]);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return seniors.filter((record) => {
      const barangay = barangayOf(record);
      const matchesBarangay = selectedBarangay === 'All barangays'
        || (selectedBarangay === 'Unspecified barangay' ? !barangay : barangay === selectedBarangay);
      return matchesBarangay && (!term || visibleFields.some(([key]) => !documents.has(key)
        && display(cellValue(record, key)).toLowerCase().includes(term)));
    }).sort((a, b) => {
        const left = sortValue(a, sortKey);
        const right = sortValue(b, sortKey);
        // Keep missing values at the bottom in either direction.
        if (left === null) return right === null ? 0 : 1;
        if (right === null) return -1;
        const comparison = typeof left === 'number' && typeof right === 'number' ? left - right
          : String(left).localeCompare(String(right), 'en', { sensitivity: 'base', numeric: true });
        return ascending ? comparison : -comparison;
      });
  }, [seniors, query, sortKey, ascending, selectedBarangay, visibleFields]);

  const stats = useMemo(() => ({
    enrolledFaces: seniors.filter(r => !!r.avatarUrl).length,
    signed: seniors.filter(r => typeof r.digitalSignature === 'string' && r.digitalSignature.trim()).length,
  }), [seniors]);
  const percent = (count: number) => seniors.length ? Math.round((count / seniors.length) * 100) : 0;
  const hasFilters = !!query.trim() || selectedBarangay !== 'All barangays';
  const clearFilters = () => { setQuery(''); setSelectedBarangay('All barangays'); setBarangayMenuOpen(false); };

  const openDocument = (value: unknown, title: string) => {
    const url = String(value ?? '');
    if (!/^https?:\/\//i.test(url) && !url.startsWith('data:image/') && !url.startsWith('/')) {
      setError('This document does not have a supported file link.');
      return;
    }
    setPreviewError('');
    setPreview({ uri: url.startsWith('/') ? `${API_BASE_URL}${url}` : url, title, pdf: /\.pdf(?:[?#]|$)/i.test(url) });
  };

  const openBirthCertificate = async (record: Senior) => {
    if (!user?.token) { setError('Please sign in again before viewing documents.'); return; }
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/${encodeURIComponent(String(record.id))}/birth-certificate`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.url !== 'string') throw new Error(data.message || 'Could not open birth certificate.');
      openDocument(data.url, `Birth certificate — ${record.firstName ?? ''} ${record.lastName ?? ''}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open birth certificate.');
    }
  };

  const editAddress = (record: Senior) => {
    setAddressSaveError('');
    setAddressDraft(String(record.address ?? ''));
    setAddressEditor(record);
  };

  const editCategory = (record: Senior) => {
    const currentCategory = String(record.category ?? '');
    setCategoryDraft(ADMIN_CATEGORY_OPTIONS.includes(currentCategory) ? currentCategory : 'Not Specified');
    setCategorySaveError('');
    setCategoryEditor(record);
  };

  const editOscaId = (record: Senior) => {
    setOscaIdDraft(String(record.oscaIdNumber ?? ''));
    setOscaIdSaveError('');
    setOscaIdEditor(record);
  };

  const saveAddress = async () => {
    if (!user?.token || !addressEditor || savingAddress) return;
    const address = addressDraft.trim();
    if (!address) { setAddressSaveError('Residential address is required.'); return; }
    setSavingAddress(true);
    setAddressSaveError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/${encodeURIComponent(String(addressEditor.id))}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ address }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not update residential address.');
      setRecords(current => current.map(record => String(record.id) === String(addressEditor.id) ? { ...record, address } : record));
      setAddressEditor(null);
    } catch (cause) {
      setAddressSaveError(cause instanceof Error ? cause.message : 'Could not update residential address.');
    } finally {
      setSavingAddress(false);
    }
  };

  const saveCategory = async () => {
    if (!user?.token || !categoryEditor || savingCategory) return;
    if (!ADMIN_CATEGORY_OPTIONS.includes(categoryDraft)) {
      setCategorySaveError('Select a valid senior citizen category.');
      return;
    }
    setSavingCategory(true);
    setCategorySaveError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/${encodeURIComponent(String(categoryEditor.id))}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: categoryDraft }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not update senior citizen category.');
      setRecords(current => current.map(record => String(record.id) === String(categoryEditor.id) ? {
        ...record,
        category: categoryDraft,
        ...(categoryDraft === 'Deceased' && record.userId != null ? { accountStatus: 'Inactive' } : {}),
      } : record));
      setCategoryEditor(null);
      setActionBanner(data.message || 'Senior citizen category updated.');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not update senior citizen category.';
      setCategorySaveError(
        /failed to fetch|network request failed/i.test(message)
          ? `Cannot reach the AUREA backend at ${API_BASE_URL}. Check that it is running and reachable from this device, then try again.`
          : message,
      );
    } finally {
      setSavingCategory(false);
    }
  };

  const saveOscaId = async () => {
    if (!user?.token || !oscaIdEditor || savingOscaId) return;
    const oscaIdNumber = oscaIdDraft.trim().toUpperCase();
    if (oscaIdNumber.length > 100) { setOscaIdSaveError('OSCA ID must be 100 characters or fewer.'); return; }
    setSavingOscaId(true);
    setOscaIdSaveError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/${encodeURIComponent(String(oscaIdEditor.id))}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ oscaIdNumber }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not update OSCA ID.');
      setRecords(current => current.map(record => String(record.id) === String(oscaIdEditor.id) ? { ...record, oscaIdNumber } : record));
      setOscaIdEditor(null);
      setActionBanner(oscaIdNumber ? 'OSCA ID updated.' : 'OSCA ID cleared.');
    } catch (cause) {
      setOscaIdSaveError(cause instanceof Error ? cause.message : 'Could not update OSCA ID.');
    } finally {
      setSavingOscaId(false);
    }
  };

  const pendingRequestsCount = useMemo(
    () => updateRequests.filter(r => r.status === 'pending').length,
    [updateRequests],
  );
  const filteredUpdateRequests = useMemo(
    () => requestFilter === 'all' ? updateRequests : updateRequests.filter(r => r.status === requestFilter),
    [updateRequests, requestFilter],
  );

  const groupedUpdateRequests = useMemo(() => {
    const groups = new Map<number, {
      seniorRecordId: number;
      seniorName: string;
      seniorDob: string;
      userEmail: string;
      requests: UpdateRequestItem[];
      pendingCount: number;
      approvedCount: number;
      rejectedCount: number;
      latestCreatedAt: string;
      groupStatus: 'Pending' | 'Approved' | 'Rejected' | 'Reviewed';
    }>();
    for (const req of filteredUpdateRequests) {
      const existing = groups.get(req.seniorRecordId);
      if (!existing) {
        groups.set(req.seniorRecordId, {
          seniorRecordId: req.seniorRecordId,
          seniorName: req.seniorName,
          seniorDob: req.seniorDob,
          userEmail: req.userEmail,
          requests: [req],
          pendingCount: req.status === 'pending' ? 1 : 0,
          approvedCount: req.status === 'approved' ? 1 : 0,
          rejectedCount: req.status === 'rejected' ? 1 : 0,
          latestCreatedAt: req.createdAt,
          groupStatus: 'Pending',
        });
      } else {
        existing.requests.push(req);
        if (req.status === 'pending') existing.pendingCount += 1;
        else if (req.status === 'approved') existing.approvedCount += 1;
        else if (req.status === 'rejected') existing.rejectedCount += 1;
        if (req.createdAt > existing.latestCreatedAt) existing.latestCreatedAt = req.createdAt;
      }
    }
    return Array.from(groups.values()).map(group => {
      const groupStatus: 'Pending' | 'Approved' | 'Rejected' | 'Reviewed' =
        group.pendingCount > 0 ? 'Pending'
          : group.approvedCount > 0 && group.rejectedCount === 0 ? 'Approved'
            : group.rejectedCount > 0 && group.approvedCount === 0 ? 'Rejected'
              : 'Reviewed';
      return { ...group, groupStatus };
    });
  }, [filteredUpdateRequests]);

  const toggleExpandedRecord = (seniorRecordId: number) => {
    setExpandedRecordIds(prev => ({ ...prev, [seniorRecordId]: !prev[seniorRecordId] }));
  };

  const reviewUpdateRequest = async (requestId: number, action: 'approve' | 'reject') => {
    if (!sessionToken || reviewingRequestId !== null || bulkBusyRecordId !== null) return;
    setReviewingRequestId(requestId);
    setRequestError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/update-requests/${requestId}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || `Could not ${action} update request.`);
      setActionBanner(data.message || `Update request ${action}d.`);
      await loadUpdateRequests();
      if (action === 'approve') {
        await load();
      }
    } catch (cause) {
      setRequestError(cause instanceof Error ? cause.message : `Could not ${action} update request.`);
    } finally {
      setReviewingRequestId(null);
    }
  };

  const executeBulkReview = async () => {
    if (!sessionToken || !bulkConfirm || bulkBusyRecordId !== null || reviewingRequestId !== null) return;
    const { seniorRecordId, action } = bulkConfirm;
    setBulkBusyRecordId(seniorRecordId);
    setRequestError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/${seniorRecordId}/update-requests/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not process update requests.');
      setBulkConfirm(null);
      setActionBanner(data.message || 'Update requests processed.');
      await loadUpdateRequests();
      if (action === 'approve-all') {
        await load();
      }
    } catch (cause) {
      setRequestError(cause instanceof Error ? cause.message : 'Could not process update requests.');
      setBulkConfirm(null);
    } finally {
      setBulkBusyRecordId(null);
    }
  };

  const resetAddForm = () => {
    setAddForm({
      lastName: '',
      firstName: '',
      middleName: '',
      oscaIdNumber: '',
      dob: '',
      barangay: '',
      houseNo: '',
      street: '',
      subdivision: '',
      addressSpecification: '',
      civilStatus: '',
      spouse: '',
    });
    setAddBarangayOpen(false);
    setAddError('');
  };

  const buildAddAddress = () => {
    const parts = [
      addForm.houseNo.trim(),
      addForm.street.trim(),
      addForm.subdivision.trim(),
      addForm.barangay ? `Brgy. ${addForm.barangay}` : '',
      'Pateros',
    ].filter(Boolean);
    return parts.join(', ');
  };

  const submitAddSenior = async () => {
    if (!sessionToken || savingAdd) return;
    if (!addForm.lastName.trim()) { setAddError('Last Name is required.'); return; }
    if (!addForm.firstName.trim()) { setAddError('First Name is required.'); return; }
    if (!addForm.dob.trim()) { setAddError('Birthday is required.'); return; }
    if (!addForm.barangay) { setAddError('Please select a barangay.'); return; }
    if (!addForm.houseNo.trim()) { setAddError('Please enter a house number.'); return; }
    if (!addForm.street.trim()) { setAddError('Please enter a street.'); return; }

    setSavingAdd(true);
    setAddError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lastName: addForm.lastName.trim(),
          firstName: addForm.firstName.trim(),
          middleName: addForm.middleName.trim(),
          oscaIdNumber: addForm.oscaIdNumber.trim(),
          dob: addForm.dob.trim(),
          barangay: addForm.barangay,
          houseNo: addForm.houseNo.trim(),
          street: addForm.street.trim(),
          subdivision: addForm.subdivision.trim(),
          address: buildAddAddress(),
          addressSpecification: addForm.addressSpecification.trim(),
          civilStatus: addForm.civilStatus,
          spouse: ['Single', 'Widowed'].includes(addForm.civilStatus) ? '' : addForm.spouse.trim(),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not add senior citizen record.');
      setAddModalOpen(false);
      resetAddForm();
      setActionBanner(`Added ${addForm.firstName.trim()} ${addForm.lastName.trim()} to Senior Citizen Records.`);
      await load();
    } catch (cause) {
      setAddError(cause instanceof Error ? cause.message : 'Could not add senior citizen record.');
    } finally {
      setSavingAdd(false);
    }
  };

  const exportTable = async (format: 'pdf' | 'xlsx') => {
    if (exporting || !filtered.length) return;
    if (!user?.token) { setError('Please sign in again before exporting.'); return; }
    setExporting(format);
    setError('');
    const ordered = [...visibleNameColumns, ...visibleFields.filter(([key]) => !['lastName', 'firstName', 'middleName'].includes(key))];
    const rows = filtered.map(record => ordered.map(([key]): ExportCell => {
      const value = cellValue(record, key);
      if (key === 'digitalSignature') return { text: typeof value === 'string' && value.trim() ? 'Enrolled' : 'Not enrolled' };
      if (documents.has(key)) {
        let hyperlink: string | undefined;
        if (typeof value === 'string') {
          if (/^https?:\/\//i.test(value)) hyperlink = value;
          else if (value.startsWith('/')) hyperlink = `${API_BASE_URL}${value}`;
        }
        return { text: value ? key === 'avatarUrl' ? 'View photo' : 'View file' : 'Missing', hyperlink };
      }
      if (key === 'children' && Array.isArray(value)) return { text: value.length ? value.map(child => {
        const details = child && typeof child === 'object' ? child : { name: child };
        return `${details.name || 'Name not provided'}\nBirthday: ${birthday(details.dob)}`;
      }).join('\n\n') : '-' };
      if (key === 'monthlyIncome' && value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) {
        return { text: `PHP ${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`, value: Number(value), kind: 'currency' };
      }
      if (key === 'dob' && value) {
        const raw = String(value);
        const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        const iso = slash ? `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}` : raw.slice(0, 10);
        return { text: birthday(value), value: iso, kind: 'date' };
      }
      if (key === 'createdAt' && value && Number.isFinite(Date.parse(String(value)))) {
        return { text: new Date(String(value)).toLocaleString('en-US', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }), value: String(value), kind: 'datetime' };
      }
      if ((key === 'id' || key === 'age') && value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) return { text: String(value), value: Number(value) };
      return { text: display(value) };
    }));
    try {
      await downloadSeniorTable({ columns: ordered.map(([key, label]) => ({ key, label })), rows }, format, user.token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not export the table.');
    } finally { setExporting(null); }
  };

  const importRecords = async () => {
    if (importing || !sessionToken) return;
    try {
      const selection = await DocumentPicker.getDocumentAsync({
        type: [
          'text/csv',
          'application/csv',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          '.csv',
          '.xlsx',
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (selection.canceled || !selection.assets?.[0]) return;
      const asset = selection.assets[0];
      const lowerName = asset.name.toLowerCase();
      if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.xlsx')) {
        setImportResult({ title: 'Unsupported file', message: 'Choose a .csv or .xlsx file to import.', success: false });
        return;
      }
      setImporting(true);
      setError('');
      const form = new FormData();
      if (Platform.OS === 'web') {
        const fileResponse = await fetch(asset.uri);
        form.append('file', await fileResponse.blob(), asset.name);
      } else {
        form.append('file', {
          uri: asset.uri,
          name: asset.name,
          type: asset.mimeType || (lowerName.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
        } as unknown as Blob);
      }
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/import/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
        body: form,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Could not read the uploaded file.');
      setImportPreview({
        filename: asset.name,
        records: Array.isArray(result.records) ? result.records : [],
        summary: result.summary || { total: 0, valid: 0, duplicate: 0, invalid: 0 },
      });
    } catch (cause) {
      setImportResult({ title: 'Import failed', message: cause instanceof Error ? cause.message : 'Could not read the uploaded file.', success: false });
    } finally {
      setImporting(false);
    }
  };

  const confirmImportRecords = async () => {
    if (!sessionToken || !importPreview || confirmingImport) return;
    const validRows = importPreview.records.filter(r => r.status === 'valid');
    if (!validRows.length) return;
    setConfirmingImport(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/senior-records/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: validRows }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Could not import senior citizen records.');
      const skippedInPreview = importPreview.summary.duplicate + importPreview.summary.invalid;
      const importedCount = Number(result.imported || 0);
      const totalSkipped = skippedInPreview + Number(result.skipped || 0);
      setImportPreview(null);
      await load();
      setImportResult({
        title: importedCount > 0 ? 'Import complete' : 'No new records imported',
        message: `Successfully imported ${importedCount} senior citizen record(s).\nSkipped/invalid records: ${totalSkipped}.`,
        success: importedCount > 0,
      });
    } catch (cause) {
      setImportResult({ title: 'Import failed', message: cause instanceof Error ? cause.message : 'Could not import senior citizen records.', success: false });
    } finally {
      setConfirmingImport(false);
    }
  };

  const renderCell = (record: Senior, key: SortKey, label: string) => {
    const value = cellValue(record, key);
    const empty = value === null || value === undefined || value === '';

    if (key === 'accountStatus') {
      const registered = Boolean(record.hasAccount || record.userId || record.user_id);
      return <Pill text={registered ? 'Registered' : 'No Account'} tone={registered ? 'good' : 'warn'} />;
    }

    if (key === 'transferMembership') {
      const transferred = Boolean(record.transferMembership);
      const city = transferCity(record.transferDestination);
      return <View style={s.transferValue}>
        <Pill text={transferred ? 'True' : 'False'} tone={transferred ? 'good' : 'neutral'} />
        {transferred && !!city && <Text style={s.transferCity} numberOfLines={2}>New city: {city}</Text>}
      </View>;
    }

    if (key === 'address' && role === 'osca admin') {
      return <View style={s.addressCell}>
        <Text selectable numberOfLines={3} style={empty ? s.empty : s.value}>{display(value)}</Text>
        <Pressable onPress={() => editAddress(record)} accessibilityRole="button"
          accessibilityLabel={`Edit residential address for ${record.firstName ?? ''} ${record.lastName ?? ''}`}
          style={({ pressed }) => [s.addressEdit, pressed && s.pressed]}>
          <Ionicons name="create-outline" size={14} color={C.brand} />
          <Text style={s.addressEditText}>Edit address</Text>
        </Pressable>
      </View>;
    }

    if (key === 'digitalSignature') {
      const enrolled = typeof value === 'string' && value.trim();
      return <Pill text={enrolled ? 'Enrolled' : 'Not enrolled'} tone={enrolled ? 'good' : 'warn'} />;
    }
    if (key === 'children' && Array.isArray(value) && value.length > 0) {
      const children = value.map((child, childIndex) => {
          const details: Record<string, unknown> = child && typeof child === 'object' ? child : { name: child };
          return (
            <View key={String(details.id ?? childIndex)} style={s.child}>
              <Text selectable style={[s.value, s.childName]}>{String(details.name || 'Name not provided')}</Text>
              <Text selectable style={s.subValue}>Birthday: {birthday(details.dob)}</Text>
            </View>
          );
      });
      return Platform.OS === 'web' ? children : (
        <ScrollView nestedScrollEnabled style={{ maxHeight: 76 }}>
          {children}
        </ScrollView>
      );
    }
    if (key === 'birthCertificate') {
      if (!value && !record.hasBirthCertificate) return <Pill text="Missing" tone="warn" />;
      return (
        <Pressable onPress={() => value ? openDocument(value, `Birth certificate — ${record.firstName ?? ''} ${record.lastName ?? ''}`) : void openBirthCertificate(record)}
          accessibilityRole="button" accessibilityLabel={`View birth certificate for ${record.firstName ?? ''} ${record.lastName ?? ''}`}
          style={({ pressed }) => [s.docButton, pressed && s.pressed]}>
          <Ionicons name="document-text-outline" size={15} color={C.brand} />
          <Text style={s.docButtonText}>View certificate</Text>
        </Pressable>
      );
    }
    if (documents.has(key)) {
      if (!value) return <Pill text="Missing" tone="warn" />;
      return (
        <Pressable
          onPress={() => openDocument(value, `${key === 'avatarUrl' ? 'Photo' : label} — ${record.firstName ?? ''} ${record.lastName ?? ''}`)}
          accessibilityRole="button"
          accessibilityLabel={`View ${label} for ${record.firstName} ${record.lastName}`}
          style={({ pressed }) => [s.docButton, pressed && s.pressed]}
        >
          <Ionicons name={key === 'avatarUrl' ? 'image-outline' : 'document-text-outline'} size={15} color={C.brand} />
          <Text style={s.docButtonText}>{key === 'avatarUrl' ? 'View photo' : 'View file'}</Text>
        </Pressable>
      );
    }
    if (key === 'lastName') {
      return <Text selectable style={[s.value, s.strong]}>{display(value)}</Text>;
    }
    if (key === 'oscaIdNumber') {
      return <View style={s.addressCell}>
        <Text selectable style={empty ? s.empty : s.mono}>{empty ? '—' : String(value)}</Text>
        <Pressable onPress={() => editOscaId(record)} accessibilityRole="button"
          accessibilityLabel={`${empty ? 'Add' : 'Edit'} OSCA ID for ${record.firstName ?? ''} ${record.lastName ?? ''}`}
          style={({ pressed }) => [s.addressEdit, pressed && s.pressed]}>
          <Ionicons name="create-outline" size={14} color={C.brand} />
          <Text style={s.addressEditText}>{empty ? 'Add OSCA ID' : 'Edit OSCA ID'}</Text>
        </Pressable>
      </View>;
    }
    if (key === 'id' && !empty) {
      return <Text selectable style={s.mono}>{String(value)}</Text>;
    }
    if (key === 'age') {
      return empty ? <Text style={s.empty}>—</Text> : <View style={s.agePill}><Text selectable style={s.agePillText}>{String(value)}</Text></View>;
    }
    if (key === 'category') {
      return (
        <View style={s.addressCell}>
          {!empty && <Pill text={String(value)} tone="good" />}
          <Pressable onPress={() => editCategory(record)} accessibilityRole="button"
            accessibilityLabel={`${empty ? 'Set' : 'Edit'} category for ${record.firstName ?? ''} ${record.lastName ?? ''}`}
            style={({ pressed }) => [s.addressEdit, pressed && s.pressed]}>
            <Ionicons name="create-outline" size={14} color={C.brand} />
            <Text style={s.addressEditText}>{empty ? 'Set category' : 'Edit category'}</Text>
          </Pressable>
        </View>
      );
    }
    if (key === 'role' && !empty) return <Pill text={String(value)} tone="neutral" />;
    if (key === 'monthlyIncome' && !empty && Number.isFinite(Number(value))) {
      return <Text selectable style={[s.value, s.mono]}>₱{Number(value).toLocaleString('en-PH')}</Text>;
    }
    if (key === 'createdAt' && !empty) {
      const t = Date.parse(String(value));
      if (Number.isFinite(t)) return <Text selectable style={s.value}>{new Date(t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</Text>;
    }
    const text = key === 'dob' ? birthday(value) : display(value);
    return <Text selectable numberOfLines={Platform.OS !== 'web' && compact ? 3 : undefined} style={empty ? s.empty : s.value}>{text}</Text>;
  };

  const sortLabel = visibleFields.find(([key]) => key === sortKey)?.[1];
  const exportBusy = loading || !!exporting || importing || !filtered.length;

  return (
    <StaffSafeAreaView style={s.page}>
      <ScrollView style={s.pageScroll} contentContainerStyle={s.pageContent} nestedScrollEnabled keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <View style={[s.hero, compact && s.heroCompact]}>
        {!compact && <View style={s.heroBadge}><Ionicons name="people" size={22} color={C.gold} /></View>}
        <View style={{ flex: 1 }}>
          {!compact && <Text style={s.eyebrow}>OSCA · Admin</Text>}
          <Text style={[s.title, compact && s.compactTitle]}>Senior citizens</Text>
          {!compact && <Text style={s.subtitle}>OSCA registry · age 60 and above</Text>}
        </View>
        {allowed && (
          <Pressable onPress={() => void load()} disabled={loading} accessibilityRole="button" accessibilityLabel="Refresh senior citizens" style={({ pressed }) => [s.heroButton, (pressed || loading) && s.pressed]}>
            {loading ? <ActivityIndicator color="#FFF" /> : <Ionicons name="refresh" size={19} color="#FFF" />}
          </Pressable>
        )}
      </View>

      {authLoading ? (
        <StateCard loading text="Restoring your session…" />
      ) : !user ? (
        <StateCard icon="time-outline" tone="amber" title="Session expired" text="Your session is unavailable or has expired. Please sign in again.">
          <Pressable onPress={() => router.replace('/login')} accessibilityRole="button" style={({ pressed }) => [s.primaryButton, pressed && s.pressed]}>
            <Text style={s.primaryButtonText}>Sign in</Text>
          </Pressable>
        </StateCard>
      ) : !allowed ? (
        <StateCard icon="lock-closed-outline" tone="danger" title="Access restricted" text={`This account has the role “${user.role || 'user'}”. OSCA or super administrator access is required.`} />
      ) : <>
        <ScrollView horizontal={compact} style={s.statsScroll} contentContainerStyle={[s.statsRow, compact && s.compactStats]} showsHorizontalScrollIndicator={false} nestedScrollEnabled>
          <StatCard compact={compact} icon="people" label="Registered seniors" value={seniors.length} />
          <StatCard compact={compact} icon="funnel" tone="blue" label="Matching filters" value={filtered.length} />
          <StatCard compact={compact} icon="camera" label="Photos enrolled" value={`${stats.enrolledFaces}/${seniors.length}`} progress={percent(stats.enrolledFaces)} />
          <StatCard compact={compact} icon="create" tone="amber" label="Signatures enrolled" value={`${stats.signed}/${seniors.length}`} progress={percent(stats.signed)} />
        </ScrollView>

        <View style={s.toolbar}>
          <View style={[s.searchWrap, searchFocused && s.searchWrapFocused]}>
            <Ionicons name="search" size={19} color={searchFocused ? C.brand : C.muted} style={{ marginRight: 10 }} />
            <TextInput style={s.search} value={query} onChangeText={setQuery} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
              placeholder="Search name, OSCA ID, address, contact…" placeholderTextColor="#8A9A90" accessibilityLabel="Search senior citizens" autoCapitalize="none" autoCorrect={false} />
            {!!query && (
              <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8}>
                <Ionicons name="close-circle" size={20} color="#9FB0A5" />
              </Pressable>
            )}
          </View>
          <View style={[s.barangayFilter, compact && s.barangayFilterMobile]}>
            <Pressable style={({ pressed }) => [s.barangaySelect, barangayMenuOpen && s.barangaySelectOpen, pressed && s.pressed]} onPress={() => { setBarangayMenuOpen(open => !open); setSortMenuOpen(false); }} accessibilityRole="button" accessibilityLabel={`Select barangay. ${selectedBarangay}`} accessibilityState={{ expanded: barangayMenuOpen }}>
              <View style={s.selectIcon}><Ionicons name="location-outline" size={17} color={C.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.selectLabel}>BARANGAY</Text>
                <Text style={s.selectValue} numberOfLines={1}>{selectedBarangay}</Text>
              </View>
              <Ionicons name={barangayMenuOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.brand} />
            </Pressable>
            {barangayMenuOpen && <ScrollView style={s.barangayMenu} nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {['All barangays', ...barangays, 'Unspecified barangay'].map(name => {
                const active = selectedBarangay === name;
                return (
                  <Pressable key={name} style={({ pressed }) => [s.barangayOption, active && s.barangaySelected, pressed && s.pressed]} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => { setSelectedBarangay(name); setBarangayMenuOpen(false); }}>
                    <Text style={[s.value, active && s.strong]}>{name}</Text>
                    {active && <Ionicons name="checkmark" size={17} color={C.brand} />}
                  </Pressable>
                );
              })}
            </ScrollView>}
          </View>
        </View>

        <View style={s.sortRow}>
          <View style={s.sortFilter}>
            <Pressable style={({ pressed }) => [s.sortSelect, sortMenuOpen && s.barangaySelectOpen, pressed && s.pressed]} onPress={() => { setSortMenuOpen(open => !open); setBarangayMenuOpen(false); }} accessibilityRole="button" accessibilityState={{ expanded: sortMenuOpen }} accessibilityLabel="Choose sort field">
              <Ionicons name="swap-vertical" size={16} color={C.brand} />
              <Text style={s.sortText} numberOfLines={1}>Sort by {sortLabel?.toLowerCase()}</Text>
              <Ionicons name={sortMenuOpen ? 'chevron-up' : 'chevron-down'} size={14} color={C.muted} />
            </Pressable>
            {sortMenuOpen && <ScrollView style={s.barangayMenu} nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {visibleFields.map(([key, label]) => <Pressable key={key} style={({ pressed }) => [s.barangayOption, sortKey === key && s.barangaySelected, pressed && s.pressed]} onPress={() => { chooseSort(key); setSortMenuOpen(false); }} accessibilityRole="button">
                <Text style={[s.value, sortKey === key && s.strong]}>{label}</Text>
                {sortKey === key && <Ionicons name="checkmark" size={17} color={C.brand} />}
              </Pressable>)}
            </ScrollView>}
          </View>
          <Pressable style={({ pressed }) => [s.sortDirection, pressed && s.pressed]} onPress={() => setAscending(current => !current)} accessibilityRole="button" accessibilityLabel={ascending ? 'Sort descending' : 'Sort ascending'}>
            <Ionicons name={ascending ? 'arrow-up' : 'arrow-down'} size={16} color={C.brand} />
            <Text style={s.sortText}>{ascending ? 'Ascending' : 'Descending'}</Text>
          </Pressable>
          <View style={s.exportRow}>
            <Pressable onPress={() => { setUpdateRequestsOpen(true); void loadUpdateRequests(); }} disabled={loading} accessibilityRole="button" accessibilityLabel="View Update Requests" style={({ pressed }) => [s.exportButton, s.exportButtonSecondary, (pressed || loading) && s.pressed]}>
              <Ionicons name="git-pull-request-outline" size={15} color={C.brand} />
              <Text style={[s.exportButtonText, { color: C.brand }]}>Update Requests{pendingRequestsCount > 0 ? ` (${pendingRequestsCount})` : ''}</Text>
            </Pressable>
            <Pressable onPress={() => { resetAddForm(); setAddModalOpen(true); }} disabled={loading || importing} accessibilityRole="button" accessibilityLabel="Add Senior Citizen" style={({ pressed }) => [s.exportButton, (pressed || loading || importing) && s.pressed]}>
              <Ionicons name="person-add-outline" size={17} color="#FFF" />
              <Text style={s.exportButtonText}>Add Senior Citizen</Text>
            </Pressable>
            <Pressable onPress={() => void importRecords()} disabled={loading || !!exporting || importing} accessibilityRole="button" accessibilityLabel="Import senior citizen records" style={({ pressed }) => [s.exportButton, s.exportButtonSecondary, (pressed || loading || !!exporting || importing) && s.pressed]}>
              {importing ? <ActivityIndicator size="small" color={C.brand} /> : <Ionicons name="cloud-upload-outline" size={17} color={C.brand} />}
              <Text style={[s.exportButtonText, { color: C.brand }]}>{importing ? 'Reading file...' : 'Import'}</Text>
            </Pressable>
            <Pressable onPress={() => void exportTable('pdf')} disabled={exportBusy} accessibilityRole="button" accessibilityLabel="Download A4 PDF table" style={({ pressed }) => [s.exportButton, (pressed || exportBusy) && s.pressed]}>
              {exporting === 'pdf' ? <ActivityIndicator size="small" color="#FFF" /> : <Ionicons name="document-text-outline" size={17} color="#FFF" />}
              <Text style={s.exportButtonText}>{exporting === 'pdf' ? 'Preparing PDF...' : 'Download PDF'}</Text>
            </Pressable>
            <Pressable onPress={() => void exportTable('xlsx')} disabled={exportBusy} accessibilityRole="button" accessibilityLabel="Download Excel table" style={({ pressed }) => [s.exportButton, s.exportButtonSecondary, (pressed || exportBusy) && s.pressed]}>
              {exporting === 'xlsx' ? <ActivityIndicator size="small" color={C.brand} /> : <Ionicons name="grid-outline" size={17} color={C.brand} />}
              <Text style={[s.exportButtonText, { color: C.brand }]}>{exporting === 'xlsx' ? 'Preparing Excel...' : 'Download Excel'}</Text>
            </Pressable>
          </View>
        </View>

        <View style={s.metaRow}>
          <View style={s.metaLeft}>
            <Text style={s.count}>Showing <Text style={s.countStrong}>{filtered.length}</Text> of {seniors.length}</Text>
            {!!query.trim() && <FilterChip label={`“${query.trim()}”`} onRemove={() => setQuery('')} />}
            {selectedBarangay !== 'All barangays' && <FilterChip label={selectedBarangay} onRemove={() => setSelectedBarangay('All barangays')} />}
          </View>
          {hasFilters && (
            <Pressable onPress={clearFilters} accessibilityRole="button" style={({ pressed }) => [s.clearFilters, pressed && s.pressed]}>
              <Text style={s.clearFiltersText}>Clear filters</Text>
            </Pressable>
          )}
        </View>

        {!!actionBanner && (
          <View style={s.successBanner} accessibilityRole="alert">
            <Ionicons name="checkmark-circle" size={19} color={C.brand} />
            <Text style={s.successBannerText}>{actionBanner}</Text>
            <Pressable onPress={() => setActionBanner('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Dismiss notification">
              <Ionicons name="close" size={18} color={C.brand} />
            </Pressable>
          </View>
        )}

        {!!error && (
          <View style={s.errorBanner} accessibilityRole="alert">
            <Ionicons name="alert-circle" size={19} color={C.danger} />
            <Text style={s.errorText}>{error}</Text>
          </View>
        )}

        {loading ? <CenteredLoading message="Loading senior citizens…" color={C.brand} />
          : filtered.length === 0 ? (
            <StateCard icon={hasFilters ? 'search' : 'people-outline'} title={hasFilters ? 'No matches' : 'No senior citizens yet'}
              text={hasFilters ? 'Try a different search or clear the filters.' : 'Registered seniors aged 60 and above will appear here.'}>
              {hasFilters && <Pressable onPress={clearFilters} accessibilityRole="button" style={({ pressed }) => [s.primaryButton, pressed && s.pressed]}><Text style={s.primaryButtonText}>Clear filters</Text></Pressable>}
            </StateCard>
          ) : (
          <SeniorCards records={filtered} columns={visibleFields} renderCell={renderCell} />
        )}
      </>}
      </ScrollView>

      <Modal visible={addressEditor !== null} transparent animationType="fade"
        onRequestClose={() => { if (!savingAddress) setAddressEditor(null); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.addressDialog}>
            <View style={s.confirmIcon}><Ionicons name="location" size={25} color={C.brand} /></View>
            <Text style={s.confirmTitle}>Edit residential address</Text>
            <Text style={s.confirmMessage}>{[addressEditor?.firstName, addressEditor?.middleName, addressEditor?.lastName].filter(Boolean).join(' ')}</Text>
            <TextInput value={addressDraft} onChangeText={setAddressDraft} editable={!savingAddress} maxLength={500}
              multiline placeholder="House number, street, barangay, Pateros" placeholderTextColor="#8A9A90"
              accessibilityLabel="Residential address" style={s.addressInput} />
            {!!addressSaveError && <Text style={s.addressSaveError} accessibilityRole="alert">{addressSaveError}</Text>}
            <View style={s.addressDialogActions}>
              <Pressable onPress={() => setAddressEditor(null)} disabled={savingAddress} accessibilityRole="button"
                style={({ pressed }) => [s.addressCancelButton, pressed && s.pressed]}>
                <Text style={s.addressCancelText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void saveAddress()} disabled={savingAddress} accessibilityRole="button"
                style={({ pressed }) => [s.importResultButton, pressed && s.pressed, savingAddress && { opacity: 0.65 }]}>
                {savingAddress ? <ActivityIndicator color="#FFF" /> : <Text style={s.confirmVerifyText}>Save address</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={categoryEditor !== null} transparent animationType="fade"
        onRequestClose={() => { if (!savingCategory) setCategoryEditor(null); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.addressDialog}>
            <View style={s.confirmIcon}><Ionicons name="people" size={25} color={C.brand} /></View>
            <Text style={s.confirmTitle}>Edit senior citizen category</Text>
            <Text style={s.confirmMessage}>{[categoryEditor?.firstName, categoryEditor?.middleName, categoryEditor?.lastName].filter(Boolean).join(' ')}</Text>
            {categoryDraft === 'Deceased' && categoryEditor?.userId != null && (
              <Text style={s.confirmMessage}>Saving will deactivate the linked AUREA account.</Text>
            )}
            <View style={[s.choiceRow, { justifyContent: 'center' }]}>
              {ADMIN_CATEGORY_OPTIONS.map(category => {
                const selected = categoryDraft === category;
                return (
                  <Pressable key={category} onPress={() => setCategoryDraft(category)} disabled={savingCategory}
                    accessibilityRole="radio" accessibilityState={{ selected }}
                    style={({ pressed }) => [s.choiceChip, selected && s.choiceChipActive, pressed && s.pressed]}>
                    <Text style={[s.choiceChipText, selected && s.choiceChipTextActive]}>{category}</Text>
                  </Pressable>
                );
              })}
            </View>
            {!!categorySaveError && <Text style={s.addressSaveError} accessibilityRole="alert">{categorySaveError}</Text>}
            <View style={s.addressDialogActions}>
              <Pressable onPress={() => setCategoryEditor(null)} disabled={savingCategory} accessibilityRole="button"
                style={({ pressed }) => [s.addressCancelButton, pressed && s.pressed]}>
                <Text style={s.addressCancelText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void saveCategory()} disabled={savingCategory} accessibilityRole="button"
                style={({ pressed }) => [s.importResultButton, pressed && s.pressed, savingCategory && { opacity: 0.65 }]}>
                {savingCategory ? <ActivityIndicator color="#FFF" /> : <Text style={s.confirmVerifyText}>{categoryDraft === 'Deceased' ? 'Mark deceased & deactivate' : 'Save category'}</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={oscaIdEditor !== null} transparent animationType="fade"
        onRequestClose={() => { if (!savingOscaId) setOscaIdEditor(null); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.addressDialog}>
            <View style={s.confirmIcon}><Ionicons name="card-outline" size={25} color={C.brand} /></View>
            <Text style={s.confirmTitle}>Edit OSCA ID</Text>
            <Text style={s.confirmMessage}>{[oscaIdEditor?.firstName, oscaIdEditor?.middleName, oscaIdEditor?.lastName].filter(Boolean).join(' ')}</Text>
            <TextInput value={oscaIdDraft} onChangeText={setOscaIdDraft} editable={!savingOscaId} maxLength={100}
              autoCapitalize="characters" placeholder="e.g. PB-0051" placeholderTextColor="#8A9A90"
              accessibilityLabel="OSCA ID" style={s.addressInput} />
            {!!oscaIdSaveError && <Text style={s.addressSaveError} accessibilityRole="alert">{oscaIdSaveError}</Text>}
            <View style={s.addressDialogActions}>
              <Pressable onPress={() => setOscaIdEditor(null)} disabled={savingOscaId} accessibilityRole="button"
                style={({ pressed }) => [s.addressCancelButton, pressed && s.pressed]}>
                <Text style={s.addressCancelText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void saveOscaId()} disabled={savingOscaId} accessibilityRole="button"
                style={({ pressed }) => [s.importResultButton, pressed && s.pressed, savingOscaId && { opacity: 0.65 }]}>
                {savingOscaId ? <ActivityIndicator color="#FFF" /> : <Text style={s.confirmVerifyText}>Save OSCA ID</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={updateRequestsOpen} transparent animationType="fade" onRequestClose={() => { if (reviewingRequestId === null && bulkBusyRecordId === null) setUpdateRequestsOpen(false); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.previewImportDialog}>
            <View style={s.formDialogHeader}>
              <View style={s.requestHeaderIcon}><Ionicons name="git-pull-request-outline" size={16} color={C.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.formDialogTitle}>Senior Record Update Requests</Text>
                <Text style={s.formDialogSubtitle}>Grouped by senior citizen · Review changes before updating OSCA records</Text>
              </View>
              <Pressable onPress={() => { if (reviewingRequestId === null && bulkBusyRecordId === null) setUpdateRequestsOpen(false); }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close update requests">
                <Ionicons name="close" size={16} color={C.muted} />
              </Pressable>
            </View>

            <View style={s.choiceRow}>
              {(['pending', 'approved', 'rejected', 'all'] as const).map(tab => {
                const active = requestFilter === tab;
                const label = tab.charAt(0).toUpperCase() + tab.slice(1);
                return (
                  <Pressable key={tab} onPress={() => setRequestFilter(tab)} style={[s.choiceChip, active && s.choiceChipActive]} accessibilityRole="button">
                    <Text style={[s.choiceChipText, active && s.choiceChipTextActive]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {!!requestError && <Text style={s.addressSaveError} accessibilityRole="alert">{requestError}</Text>}

            {loadingRequests ? (
              <CenteredLoading message="Loading update requests…" color={C.brand} />
            ) : groupedUpdateRequests.length === 0 ? (
              <View style={s.requestEmptyBox}>
                <Ionicons name="checkmark-done-circle-outline" size={16} color={C.muted} />
                <Text style={s.formDialogSubtitle}>No {requestFilter === 'all' ? '' : `${requestFilter} `}update requests.</Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 440, width: '100%' }} contentContainerStyle={{ gap: 10 }}>
                {groupedUpdateRequests.map(group => {
                  const isExpanded = !!expandedRecordIds[group.seniorRecordId];
                  const bulkBusy = bulkBusyRecordId === group.seniorRecordId;
                  const anyBusy = reviewingRequestId !== null || bulkBusyRecordId !== null;
                  const statusTone = group.groupStatus === 'Pending' ? 'warn' : group.groupStatus === 'Approved' ? 'good' : 'neutral';
                  const submittedLabel = group.latestCreatedAt && Number.isFinite(Date.parse(group.latestCreatedAt))
                    ? new Date(group.latestCreatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                    : '—';
                  const pendingLabel = group.pendingCount > 0
                    ? `${group.pendingCount} pending change${group.pendingCount === 1 ? '' : 's'}`
                    : `${group.requests.length} historical request${group.requests.length === 1 ? '' : 's'}`;

                  return (
                    <View key={group.seniorRecordId} style={s.groupCard}>
                      <Pressable
                        onPress={() => toggleExpandedRecord(group.seniorRecordId)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isExpanded }}
                        style={({ pressed }) => [s.groupHeader, pressed && s.pressed]}
                      >
                        <View style={{ flex: 1, gap: 3 }}>
                          <Text style={s.groupName}>{group.seniorName}</Text>
                          <Text style={s.groupMeta}>{pendingLabel} · Submitted {submittedLabel}</Text>
                        </View>
                        <View style={s.groupHeaderRight}>
                          <Pill text={group.groupStatus} tone={statusTone} />
                          <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={15} color={C.muted} />
                        </View>
                      </Pressable>

                      {isExpanded && (
                        <View style={s.groupBody}>
                          {group.pendingCount > 0 && (
                            <View style={s.bulkActionBar}>
                              <Text style={s.bulkActionHint}>{group.pendingCount} pending change{group.pendingCount === 1 ? '' : 's'}</Text>
                              <View style={s.bulkButtonsRow}>
                                <Pressable
                                  onPress={() => setBulkConfirm({
                                    seniorRecordId: group.seniorRecordId,
                                    seniorName: group.seniorName,
                                    pendingCount: group.pendingCount,
                                    action: 'reject-all',
                                  })}
                                  disabled={anyBusy}
                                  accessibilityRole="button"
                                  style={({ pressed }) => [s.requestRejectBtn, pressed && s.pressed, anyBusy && { opacity: 0.6 }]}
                                >
                                  <Ionicons name="close-circle-outline" size={14} color={C.danger} />
                                  <Text style={s.requestRejectText}>Reject All</Text>
                                </Pressable>
                                <Pressable
                                  onPress={() => setBulkConfirm({
                                    seniorRecordId: group.seniorRecordId,
                                    seniorName: group.seniorName,
                                    pendingCount: group.pendingCount,
                                    action: 'approve-all',
                                  })}
                                  disabled={anyBusy}
                                  accessibilityRole="button"
                                  style={({ pressed }) => [s.requestApproveBtn, pressed && s.pressed, anyBusy && { opacity: 0.6 }]}
                                >
                                  {bulkBusy ? <ActivityIndicator size="small" color="#FFF" /> : (
                                    <>
                                      <Ionicons name="checkmark-done-outline" size={14} color="#FFF" />
                                      <Text style={s.requestApproveText}>Approve All</Text>
                                    </>
                                  )}
                                </Pressable>
                              </View>
                            </View>
                          )}

                          {group.requests.map(req => {
                            const busy = reviewingRequestId === req.id;
                            const itemTone = req.status === 'approved' ? 'good' : req.status === 'pending' ? 'warn' : 'neutral';
                            return (
                              <View key={req.id} style={s.fieldDiffCard}>
                                <View style={s.previewRowTop}>
                                  <Text style={s.fieldDiffTitle}>{FIELD_LABELS[req.fieldName] || req.fieldName}</Text>
                                  <Pill text={req.status.charAt(0).toUpperCase() + req.status.slice(1)} tone={itemTone} />
                                </View>
                                <View style={s.diffValuesBox}>
                                  <Text style={s.previewRowMeta}>Current: <Text style={s.diffCurrentVal}>{req.oldValue || '—'}</Text></Text>
                                  <Text style={s.previewRowMeta}>Proposed: <Text style={s.diffProposedVal}>{req.proposedValue || '—'}</Text></Text>
                                </View>
                                {req.status === 'pending' && (
                                  <View style={s.requestActionRow}>
                                    <Pressable
                                      onPress={() => void reviewUpdateRequest(req.id, 'reject')}
                                      disabled={anyBusy}
                                      accessibilityRole="button"
                                      style={({ pressed }) => [s.requestRejectBtn, pressed && s.pressed, anyBusy && { opacity: 0.6 }]}
                                    >
                                      <Ionicons name="close-outline" size={14} color={C.danger} />
                                      <Text style={s.requestRejectText}>Reject</Text>
                                    </Pressable>
                                    <Pressable
                                      onPress={() => void reviewUpdateRequest(req.id, 'approve')}
                                      disabled={anyBusy}
                                      accessibilityRole="button"
                                      style={({ pressed }) => [s.requestApproveBtn, pressed && s.pressed, anyBusy && { opacity: 0.6 }]}
                                    >
                                      {busy ? <ActivityIndicator size="small" color="#FFF" /> : (
                                        <>
                                          <Ionicons name="checkmark-outline" size={14} color="#FFF" />
                                          <Text style={s.requestApproveText}>Approve</Text>
                                        </>
                                      )}
                                    </Pressable>
                                  </View>
                                )}
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={bulkConfirm !== null} transparent animationType="fade" onRequestClose={() => { if (bulkBusyRecordId === null) setBulkConfirm(null); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.confirmCard}>
            <View style={[s.requestHeaderIcon, bulkConfirm?.action === 'reject-all' && { backgroundColor: C.dangerSoft }]}>
              <Ionicons
                name={bulkConfirm?.action === 'approve-all' ? 'checkmark-done-outline' : 'alert-circle-outline'}
                size={16}
                color={bulkConfirm?.action === 'approve-all' ? C.brand : C.danger}
              />
            </View>
            <Text style={s.confirmTitle}>
              {bulkConfirm?.action === 'approve-all' ? 'Approve all pending changes?' : 'Reject all pending changes?'}
            </Text>
            <Text style={s.confirmMessage}>
              {bulkConfirm?.action === 'approve-all'
                ? `This will update ${bulkConfirm?.pendingCount} pending field(s) on ${bulkConfirm?.seniorName}’s OSCA master record.`
                : `This will reject ${bulkConfirm?.pendingCount} pending change(s) for ${bulkConfirm?.seniorName} and preserve the original OSCA information.`}
            </Text>
            <View style={s.addressDialogActions}>
              <Pressable
                onPress={() => setBulkConfirm(null)}
                disabled={bulkBusyRecordId !== null}
                accessibilityRole="button"
                style={({ pressed }) => [s.addressCancelButton, pressed && s.pressed]}
              >
                <Text style={s.addressCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void executeBulkReview()}
                disabled={bulkBusyRecordId !== null}
                accessibilityRole="button"
                style={({ pressed }) => [
                  s.importResultButton,
                  { flex: 1 },
                  bulkConfirm?.action === 'reject-all' && { backgroundColor: C.danger },
                  pressed && s.pressed,
                  bulkBusyRecordId !== null && { opacity: 0.65 },
                ]}
              >
                {bulkBusyRecordId !== null ? <ActivityIndicator color="#FFF" /> : (
                  <Text style={s.confirmVerifyText}>{bulkConfirm?.action === 'approve-all' ? 'Confirm Approve All' : 'Confirm Reject All'}</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={addModalOpen} transparent animationType="fade" onRequestClose={() => { if (!savingAdd) setAddModalOpen(false); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.formDialog}>
            <View style={s.formDialogHeader}>
              <View style={s.confirmIcon}><Ionicons name="person-add" size={24} color={C.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.formDialogTitle}>Add Senior Citizen</Text>
                <Text style={s.formDialogSubtitle}>Create an OSCA record without requiring an AUREA account</Text>
              </View>
              <Pressable onPress={() => { if (!savingAdd) setAddModalOpen(false); }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close modal">
                <Ionicons name="close" size={22} color={C.muted} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 480, width: '100%' }} contentContainerStyle={s.formBody} keyboardShouldPersistTaps="handled">
              <View style={s.formRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>Last Name <Text style={s.requiredStar}>*</Text></Text>
                  <TextInput style={s.formInput} value={addForm.lastName} onChangeText={v => setAddForm(f => ({ ...f, lastName: v }))} placeholder="Dela Cruz" autoCapitalize="words" editable={!savingAdd} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>First Name <Text style={s.requiredStar}>*</Text></Text>
                  <TextInput style={s.formInput} value={addForm.firstName} onChangeText={v => setAddForm(f => ({ ...f, firstName: v }))} placeholder="Juan" autoCapitalize="words" editable={!savingAdd} />
                </View>
              </View>

              <View style={s.formRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>Middle Name</Text>
                  <TextInput style={s.formInput} value={addForm.middleName} onChangeText={v => setAddForm(f => ({ ...f, middleName: v }))} placeholder="Santos (optional)" autoCapitalize="words" editable={!savingAdd} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>OSCA ID</Text>
                  <TextInput style={s.formInput} value={addForm.oscaIdNumber} onChangeText={v => setAddForm(f => ({ ...f, oscaIdNumber: v }))} placeholder="e.g. PB-0051" autoCapitalize="characters" editable={!savingAdd} maxLength={100} />
                </View>
              </View>

              <View>
                <Text style={s.formLabel}>Birthday <Text style={s.requiredStar}>*</Text></Text>
                  {Platform.OS === 'web' ? (
                    React.createElement('input', {
                      type: 'date',
                      value: (() => {
                        const m = addForm.dob.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
                        return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
                      })(),
                      max: new Date().toISOString().split('T')[0],
                      disabled: savingAdd,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        const val = e.target.value;
                        if (!val) { setAddForm(f => ({ ...f, dob: '' })); return; }
                        const [yyyy, mm, dd] = val.split('-');
                        setAddForm(f => ({ ...f, dob: `${mm}/${dd}/${yyyy}` }));
                      },
                      style: {
                        width: '100%', boxSizing: 'border-box', height: 44, padding: '0 12px',
                        borderRadius: 12, border: `1.5px solid ${C.line}`, backgroundColor: '#FFF',
                        color: C.ink, fontSize: 14, fontFamily: 'inherit',
                      },
                    })
                  ) : (
                    <TextInput style={s.formInput} value={addForm.dob} onChangeText={v => setAddForm(f => ({ ...f, dob: v }))} placeholder="MM/DD/YYYY" editable={!savingAdd} />
                  )}
              </View>

              <Text style={s.formSectionTitle}>Address (Pateros)</Text>
              <View style={{ zIndex: 20 }}>
                <Text style={s.formLabel}>Barangay <Text style={s.requiredStar}>*</Text></Text>
                <Pressable style={s.formSelect} onPress={() => setAddBarangayOpen(open => !open)} accessibilityRole="button">
                  <Text style={addForm.barangay ? s.formSelectValue : s.formSelectPlaceholder}>{addForm.barangay || 'Select barangay'}</Text>
                  <Ionicons name={addBarangayOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.muted} />
                </Pressable>
                {addBarangayOpen && (
                  <ScrollView style={s.formDropdown} nestedScrollEnabled>
                    {barangays.map(b => (
                      <Pressable key={b} style={[s.barangayOption, addForm.barangay === b && s.barangaySelected]} onPress={() => { setAddForm(f => ({ ...f, barangay: b })); setAddBarangayOpen(false); }}>
                        <Text style={[s.value, addForm.barangay === b && s.strong]}>{b}</Text>
                        {addForm.barangay === b && <Ionicons name="checkmark" size={16} color={C.brand} />}
                      </Pressable>
                    ))}
                  </ScrollView>
                )}
              </View>

              <View style={s.formRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>House no. <Text style={s.requiredStar}>*</Text></Text>
                  <TextInput style={s.formInput} value={addForm.houseNo} onChangeText={v => setAddForm(f => ({ ...f, houseNo: v }))} placeholder="123" editable={!savingAdd} />
                </View>
                <View style={{ flex: 2 }}>
                  <Text style={s.formLabel}>Street <Text style={s.requiredStar}>*</Text></Text>
                  <TextInput style={s.formInput} value={addForm.street} onChangeText={v => setAddForm(f => ({ ...f, street: v }))} placeholder="Rizal Street" autoCapitalize="words" editable={!savingAdd} />
                </View>
              </View>

              <View style={s.formRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>Subdivision (optional)</Text>
                  <TextInput style={s.formInput} value={addForm.subdivision} onChangeText={v => setAddForm(f => ({ ...f, subdivision: v }))} placeholder="e.g. Pateros Homes" autoCapitalize="words" editable={!savingAdd} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.formLabel}>Place note (optional)</Text>
                  <TextInput style={s.formInput} value={addForm.addressSpecification} onChangeText={v => setAddForm(f => ({ ...f, addressSpecification: v }))} placeholder="Landmarks / house description" editable={!savingAdd} />
                </View>
              </View>

              <View>
                <Text style={s.formLabel}>Civil Status</Text>
                <View style={s.choiceRow}>
                  {CIVIL_STATUSES.map(statusOption => {
                    const selected = addForm.civilStatus === statusOption;
                    return (
                      <Pressable key={statusOption} onPress={() => setAddForm(f => ({
                        ...f,
                        civilStatus: selected ? '' : statusOption,
                        spouse: ['Single', 'Widowed'].includes(statusOption) ? '' : f.spouse,
                      }))} style={[s.choiceChip, selected && s.choiceChipActive]} accessibilityRole="button">
                        <Text style={[s.choiceChipText, selected && s.choiceChipTextActive]}>{statusOption}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {!['Single', 'Widowed'].includes(addForm.civilStatus) && (
                <View>
                  <Text style={s.formLabel}>Spouse</Text>
                  <TextInput style={s.formInput} value={addForm.spouse} onChangeText={v => setAddForm(f => ({ ...f, spouse: v }))} placeholder="Spouse full name (if applicable)" autoCapitalize="words" editable={!savingAdd} />
                </View>
              )}
            </ScrollView>

            {!!addError && <Text style={s.addressSaveError} accessibilityRole="alert">{addError}</Text>}
            <View style={s.addressDialogActions}>
              <Pressable onPress={() => setAddModalOpen(false)} disabled={savingAdd} accessibilityRole="button" style={({ pressed }) => [s.addressCancelButton, pressed && s.pressed]}>
                <Text style={s.addressCancelText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void submitAddSenior()} disabled={savingAdd} accessibilityRole="button" style={({ pressed }) => [s.importResultButton, { flex: 1 }, pressed && s.pressed, savingAdd && { opacity: 0.65 }]}>
                {savingAdd ? <ActivityIndicator color="#FFF" /> : <Text style={s.confirmVerifyText}>Save Senior Citizen</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={importPreview !== null} transparent animationType="fade" onRequestClose={() => { if (!confirmingImport) setImportPreview(null); }}>
        <View style={s.confirmBackdrop}>
          <View style={s.previewImportDialog}>
            <View style={s.formDialogHeader}>
              <View style={s.confirmIcon}><Ionicons name="document-text" size={24} color={C.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.formDialogTitle}>Review Import</Text>
                <Text style={s.formDialogSubtitle} numberOfLines={1}>{importPreview?.filename}</Text>
              </View>
              <Pressable onPress={() => { if (!confirmingImport) setImportPreview(null); }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close import preview">
                <Ionicons name="close" size={22} color={C.muted} />
              </Pressable>
            </View>

            {importPreview && (
              <View style={s.previewSummaryRow}>
                <Pill text={`Total: ${importPreview.summary.total}`} tone="neutral" />
                <Pill text={`Ready: ${importPreview.summary.valid}`} tone="good" />
                <Pill text={`Duplicates: ${importPreview.summary.duplicate}`} tone="warn" />
                {importPreview.summary.invalid > 0 && <Pill text={`Invalid: ${importPreview.summary.invalid}`} tone="warn" />}
              </View>
            )}

            <ScrollView style={{ maxHeight: 360, width: '100%' }} contentContainerStyle={{ gap: 8 }}>
              {importPreview?.records.map(row => (
                <View key={`${row.rowNumber}-${row.lastName}-${row.firstName}`} style={s.previewRowCard}>
                  <View style={s.previewRowTop}>
                    <Text style={s.previewRowName}>Row {row.rowNumber}: {[row.lastName, row.firstName, row.middleName].filter(Boolean).join(', ') || 'Unnamed row'}</Text>
                    <Pill
                      text={row.status === 'valid' ? 'Valid' : row.status === 'duplicate' ? 'Duplicate' : 'Invalid'}
                      tone={row.status === 'valid' ? 'good' : 'warn'}
                    />
                  </View>
                  <Text style={s.previewRowMeta}>Birthday: {row.dob || '—'} · Civil Status: {row.civilStatus || '—'}{row.spouse ? ` · Spouse: ${row.spouse}` : ''}</Text>
                  <Text style={s.previewRowMeta} numberOfLines={2}>Address: {row.address || '—'}</Text>
                  {row.issues.length > 0 && <Text style={s.previewRowIssue}>{row.issues.join(' ')}</Text>}
                </View>
              ))}
            </ScrollView>

            <View style={s.addressDialogActions}>
              <Pressable onPress={() => setImportPreview(null)} disabled={confirmingImport} accessibilityRole="button" style={({ pressed }) => [s.addressCancelButton, pressed && s.pressed]}>
                <Text style={s.addressCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void confirmImportRecords()}
                disabled={confirmingImport || !importPreview?.summary.valid}
                accessibilityRole="button"
                style={({ pressed }) => [s.importResultButton, { flex: 1 }, pressed && s.pressed, (confirmingImport || !importPreview?.summary.valid) && { opacity: 0.55 }]}
              >
                {confirmingImport ? <ActivityIndicator color="#FFF" /> : <Text style={s.confirmVerifyText}>Import {importPreview?.summary.valid || 0} Valid Record(s)</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={importResult !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setImportResult(null)}
      >
        <View style={s.confirmBackdrop}>
          <View style={s.confirmCard}>
            <View style={[s.confirmIcon, !importResult?.success && { backgroundColor: C.dangerSoft }]}>
              <Ionicons name={importResult?.success ? 'checkmark-circle' : 'alert-circle'} size={28}
                color={importResult?.success ? C.brand : C.danger} />
            </View>
            <Text style={s.confirmTitle}>{importResult?.title}</Text>
            <ScrollView style={{ maxHeight: 260, width: '100%' }}>
              <Text style={s.confirmMessage}>{importResult?.message}</Text>
            </ScrollView>
            <Pressable onPress={() => setImportResult(null)} accessibilityRole="button"
              style={({ pressed }) => [s.importResultButton, pressed && s.pressed]}>
              <Text style={s.confirmVerifyText}>Got it</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={preview !== null} animationType="slide" onRequestClose={() => setPreview(null)}>
        <SafeAreaView style={s.previewPage}>
          <View style={s.previewHeader}>
            <Text style={s.previewTitle} numberOfLines={2}>{preview?.title}</Text>
            <Pressable onPress={() => setPreview(null)} accessibilityRole="button" accessibilityLabel="Close preview" style={({ pressed }) => [s.heroButton, pressed && s.pressed]}>
              <Ionicons name="close" size={20} color="#FFF" />
            </Pressable>
          </View>
          <View style={s.previewFrame}>
            {!!previewError ? <View style={[s.errorBanner, { margin: 16 }]}><Ionicons name="alert-circle" size={19} color={C.danger} /><Text style={s.errorText}>{previewError}</Text></View> : preview && (
              preview.pdf ? Platform.OS === 'web' ? React.createElement('iframe', {
                src: preview.uri, title: preview.title, style: { width: '100%', flex: 1, border: 'none' },
              }) : <WebView
                source={{ uri: Platform.OS === 'android' ? `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(preview.uri)}` : preview.uri }}
                style={s.previewContent} startInLoadingState
                renderLoading={() => <ActivityIndicator color={C.brand} />}
                onError={() => setPreviewError('Could not load this document. Close the preview and try again.')}
                setSupportMultipleWindows={false}
              /> : <Image source={{ uri: preview.uri }} style={s.previewContent} resizeMode="contain" onError={() => setPreviewError('Could not load this image. Close the preview and try again.')} />
            )}
          </View>
        </SafeAreaView>
      </Modal>
    </StaffSafeAreaView>
  );
}

const shadow = Platform.select({
  web: { boxShadow: '0 1px 2px rgba(19,32,26,0.06), 0 6px 18px rgba(19,32,26,0.06)' } as object,
  default: { shadowColor: '#13201A', shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
});

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg, paddingHorizontal: 20, paddingTop: 12 },
  pageScroll: { flex: 1 },
  pageContent: { flexGrow: 1, paddingBottom: 24, width: '100%', maxWidth: 1480, alignSelf: 'center' },
  pressed: { opacity: 0.7 },

  hero: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 16, padding: 18, borderRadius: 24, backgroundColor: C.brandDark, overflow: 'hidden' },
  heroCompact: { gap: 10, padding: 14, borderRadius: 20, marginBottom: 12 },
  heroButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  heroBadge: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: 'rgba(242,200,121,0.14)' },
  eyebrow: { fontFamily: 'InterBody', fontSize: 11, fontWeight: '700', letterSpacing: 1.2, color: C.gold, textTransform: 'uppercase', marginBottom: 2 },
  title: { fontFamily: 'FraunTitle', fontSize: 28, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.4 },
  compactTitle: { fontSize: 20 },
  subtitle: { fontFamily: 'InterBody', fontSize: 13, color: 'rgba(255,255,255,0.7)', marginTop: 2 },
  primaryButton: { paddingVertical: 11, paddingHorizontal: 22, borderRadius: 999, backgroundColor: C.brand, alignItems: 'center', alignSelf: 'center', marginTop: 6 },
  primaryButtonText: { color: '#FFF', fontWeight: '700' },

  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  statsScroll: { flexGrow: 0, flexShrink: 0 },
  compactStats: { flexWrap: 'nowrap' },
  stat: { flexGrow: 1, flexBasis: 200, gap: 10, padding: 16, backgroundColor: C.surface, borderRadius: 18, borderWidth: 1, borderColor: C.line, ...shadow },
  statCompact: { flexGrow: 0, flexBasis: 180, width: 180 },
  statTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statIcon: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontFamily: 'FraunTitle', fontSize: 30, color: C.ink, letterSpacing: -0.3 },
  statLabel: { flex: 1, fontFamily: 'InterBody', fontSize: 12, fontWeight: '600', color: C.muted },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: C.line, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },

  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start', zIndex: 10 },
  searchWrap: { flex: 1, minWidth: 260, flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderWidth: 1.5, borderColor: C.line, borderRadius: 14, paddingHorizontal: 14, height: 56, ...shadow },
  searchWrapFocused: { borderColor: C.brandMid },
  search: { flex: 1, fontSize: 15, color: C.ink, paddingVertical: 12, ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null) },

  barangayFilter: { width: 260, maxWidth: '100%', zIndex: 20 },
  barangayFilterMobile: { width: '100%' },
  barangaySelect: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 56, paddingHorizontal: 12, borderWidth: 1.5, borderColor: C.line, borderRadius: 14, backgroundColor: C.surface, ...shadow },
  barangaySelectOpen: { borderColor: C.brandMid },
  selectIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: C.brandSoft, alignItems: 'center', justifyContent: 'center' },
  selectLabel: { fontFamily: 'InterBody', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: C.muted },
  selectValue: { fontSize: 15, fontWeight: '600', color: C.ink },
  barangayMenu: { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30, maxHeight: 260, flexGrow: 0, marginTop: 6, borderWidth: 1, borderColor: C.line, borderRadius: 14, backgroundColor: C.surface, ...shadow },
  barangayOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16 },
  barangaySelected: { backgroundColor: C.brandSoft },

  sortRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12, zIndex: 5 },
  sortFilter: { width: 240, maxWidth: '100%', zIndex: 20 },
  sortSelect: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderColor: C.line, borderRadius: 999, backgroundColor: C.surface, paddingHorizontal: 14, paddingVertical: 10 },
  sortDirection: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, backgroundColor: C.brandSoft },
  sortText: { flex: 1, fontFamily: 'InterBody', fontSize: 12, fontWeight: '600', color: C.brandDark, flexShrink: 1 },

  exportRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  exportButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 42, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 999, backgroundColor: C.brand, borderWidth: 1.5, borderColor: C.brand },
  exportButtonSecondary: { backgroundColor: C.surface },
  exportButtonText: { fontFamily: 'InterBody', fontSize: 13, fontWeight: '700', color: '#FFF' },

  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 14, marginBottom: 10 },
  metaLeft: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, flexShrink: 1 },
  count: { color: C.muted, fontSize: 13 },
  countStrong: { color: C.ink, fontWeight: '700' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 220, paddingVertical: 5, paddingLeft: 10, paddingRight: 8, borderRadius: 999, backgroundColor: C.brandSoft, borderWidth: 1, borderColor: '#C8E3D2' },
  chipText: { color: C.brand, fontWeight: '600', fontSize: 12, flexShrink: 1 },
  clearFilters: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999 },
  clearFiltersText: { color: C.brand, fontWeight: '700', fontSize: 13, textDecorationLine: 'underline' },

  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.dangerSoft, borderRadius: 12, padding: 12, marginBottom: 14, borderLeftWidth: 4, borderLeftColor: C.danger },
  errorText: { flex: 1, color: C.danger, fontWeight: '600' },
  successBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.brandSoft, borderRadius: 12, padding: 12, marginBottom: 14, borderLeftWidth: 4, borderLeftColor: C.brand },
  successBannerText: { flex: 1, color: C.brandDark, fontWeight: '600' },

  seniorCardList: { gap: 14, marginTop: 4 },
  seniorCard: { overflow: 'hidden', borderRadius: 20, borderWidth: 1, borderColor: C.line, borderLeftWidth: 5, borderLeftColor: C.brandMid, backgroundColor: C.surface, ...shadow },
  seniorCardHeader: { minHeight: 116, flexDirection: 'row', alignItems: 'flex-start', gap: 14, padding: 18 },
  seniorCardIdentity: { flex: 1, minWidth: 0, gap: 5 },
  seniorCardName: { color: C.ink, fontFamily: 'FraunTitle', fontSize: 18, fontWeight: '700' },
  seniorCardId: { color: C.muted, fontSize: 13 },
  seniorCardBadges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 },
  seniorCardBadge: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: C.brandSoft },
  seniorCardBadgeText: { color: C.brandDark, fontSize: 12, fontWeight: '700' },
  seniorCardRight: { alignItems: 'flex-end', justifyContent: 'space-between', alignSelf: 'stretch', gap: 12 },
  seniorCardRecord: { color: C.muted, fontSize: 12, fontWeight: '600' },
  seniorCardDetails: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 18, paddingTop: 16, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.zebra },
  seniorCardField: { flexGrow: 1, flexBasis: 220, gap: 5, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  seniorCardFieldLabel: { color: C.muted, fontSize: 11, fontWeight: '700' },
  seniorCardFieldValue: { minHeight: 22, justifyContent: 'center' },
  seniorCardFooter: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingTop: 2 },

  formDialog: { width: '100%', maxWidth: 640, padding: 22, borderRadius: 20, backgroundColor: C.surface, gap: 14 },
  previewImportDialog: { width: '100%', maxWidth: 720, padding: 22, borderRadius: 20, backgroundColor: C.surface, gap: 14 },
  formDialogHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, width: '100%' },
  formDialogTitle: { color: C.ink, fontSize: 18, fontWeight: '700' },
  formDialogSubtitle: { color: C.muted, fontSize: 13, marginTop: 2 },
  formBody: { gap: 12, paddingBottom: 6 },
  formRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  formSectionTitle: { color: C.brandDark, fontSize: 13, fontWeight: '700', marginTop: 4 },
  formLabel: { color: C.ink, fontSize: 12, fontWeight: '700', marginBottom: 5 },
  requiredStar: { color: C.danger },
  formInput: { height: 44, paddingHorizontal: 12, borderWidth: 1.5, borderColor: C.line, borderRadius: 12, backgroundColor: '#FFF', color: C.ink, fontSize: 14 },
  formSelect: { height: 44, paddingHorizontal: 12, borderWidth: 1.5, borderColor: C.line, borderRadius: 12, backgroundColor: '#FFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  formSelectValue: { color: C.ink, fontSize: 14, fontWeight: '600' },
  formSelectPlaceholder: { color: '#8A9A90', fontSize: 14 },
  formDropdown: { maxHeight: 180, marginTop: 4, borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.surface },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choiceChip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface },
  choiceChipActive: { borderColor: C.brand, backgroundColor: C.brandSoft },
  choiceChipText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  choiceChipTextActive: { color: C.brandDark, fontWeight: '700' },
  previewSummaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  previewRowCard: { padding: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.zebra, gap: 4 },
  previewRowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  previewRowName: { flex: 1, color: C.ink, fontSize: 14, fontWeight: '700' },
  previewRowMeta: { color: C.muted, fontSize: 12, lineHeight: 17 },
  previewRowIssue: { color: C.danger, fontSize: 12, fontWeight: '600', marginTop: 2 },
  requestEmptyBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 24, gap: 8 },
  requestHeaderIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.brandSoft },
  groupCard: { borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, overflow: 'hidden' },
  groupHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: 14, backgroundColor: C.zebra },
  groupHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  groupName: { color: C.ink, fontSize: 14, fontWeight: '700' },
  groupMeta: { color: C.muted, fontSize: 12 },
  groupBody: { padding: 12, gap: 10, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.surface },
  bulkActionBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  bulkActionHint: { color: C.muted, fontSize: 12, fontWeight: '600' },
  bulkButtonsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fieldDiffCard: { padding: 10, borderRadius: 10, borderWidth: 1, borderColor: C.line, backgroundColor: C.zebra, gap: 6 },
  fieldDiffTitle: { flex: 1, color: C.ink, fontSize: 13, fontWeight: '700' },
  diffValuesBox: { gap: 3 },
  diffCurrentVal: { color: C.muted, fontWeight: '500' },
  diffProposedVal: { color: C.ink, fontWeight: '700' },
  requestActionRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
  requestRejectBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: C.danger, backgroundColor: C.dangerSoft },
  requestRejectText: { color: C.danger, fontSize: 12, fontWeight: '700' },
  requestApproveBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 9, backgroundColor: C.brand },
  requestApproveText: { color: '#FFF', fontSize: 12, fontWeight: '700' },

  stateCard: { backgroundColor: C.surface, borderRadius: 20, borderWidth: 1, borderColor: C.line, paddingVertical: 36, paddingHorizontal: 28, alignItems: 'center', gap: 10, ...shadow },
  stateIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  stateTitle: { fontFamily: 'FraunTitle', fontSize: 20, fontWeight: '700', color: C.ink },
  stateText: { color: C.muted, textAlign: 'center', lineHeight: 21, maxWidth: 420 },

  value: { color: C.ink, lineHeight: 21, fontSize: 14 },
  mono: { color: C.ink, fontSize: 13, fontWeight: '600', letterSpacing: 0.2, lineHeight: 21, fontVariant: ['tabular-nums'] },
  addressCell: { alignItems: 'flex-start', gap: 6 },
  addressEdit: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3, paddingHorizontal: 2 },
  addressEditText: { color: C.brand, fontSize: 12, fontWeight: '700' },
  transferValue: { alignItems: 'flex-start', gap: 5 },
  transferCity: { color: C.muted, fontSize: 12, lineHeight: 17 },
  subValue: { color: C.muted, lineHeight: 18, fontSize: 12 },
  strong: { fontWeight: '700' },
  empty: { color: '#A3B0A8' },
  child: { paddingVertical: 6 },
  childName: { fontWeight: '600' },

  agePill: { minWidth: 36, paddingVertical: 3, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.zebra, borderWidth: 1, borderColor: C.line, alignSelf: 'flex-start', alignItems: 'center' },
  agePillText: { color: C.ink, fontWeight: '700', fontSize: 13 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, alignSelf: 'flex-start' },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 12, fontWeight: '700' },
  docButton: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderColor: C.brand, backgroundColor: C.surface },
  docButtonText: { color: C.brand, fontWeight: '700', fontSize: 13 },

  previewPage: { flex: 1, backgroundColor: C.brandDark },
  confirmBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: 'rgba(8, 24, 16, 0.55)' },
  confirmCard: { width: '100%', maxWidth: 420, padding: 24, borderRadius: 20, alignItems: 'center', backgroundColor: C.surface, gap: 12 },
  addressDialog: { width: '100%', maxWidth: 520, padding: 24, borderRadius: 20, alignItems: 'center', backgroundColor: C.surface, gap: 12 },
  addressInput: { width: '100%', minHeight: 112, padding: 14, borderWidth: 1.5, borderColor: C.line, borderRadius: 14, backgroundColor: '#FFFFFF', color: C.ink, fontSize: 15, textAlignVertical: 'top' },
  addressSaveError: { alignSelf: 'stretch', color: C.danger, fontSize: 13 },
  addressDialogActions: { width: '100%', flexDirection: 'row', gap: 10, marginTop: 4 },
  addressCancelButton: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  addressCancelText: { color: C.muted, fontSize: 14, fontWeight: '700' },
  confirmIcon: { width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.brandSoft },
  confirmTitle: { color: C.ink, fontSize: 19, fontWeight: '700', textAlign: 'center' },
  confirmMessage: { color: C.muted, fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 6 },
  confirmActions: { width: '100%', flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  confirmCancel: { paddingVertical: 11, paddingHorizontal: 18, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  confirmCancelText: { color: C.ink, fontSize: 14, fontWeight: '700' },
  confirmVerify: { paddingVertical: 11, paddingHorizontal: 20, borderRadius: 12, backgroundColor: C.brand },
  confirmVerifyText: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  importResultButton: { alignSelf: 'stretch', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12, backgroundColor: C.brand },
  previewHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 14 },
  previewTitle: { flex: 1, fontFamily: 'FraunTitle', fontSize: 18, fontWeight: '700', color: '#FFF' },
  previewFrame: { flex: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', backgroundColor: C.surface },
  previewContent: { flex: 1, width: '100%' },
});

const t = StyleSheet.create({
  // Table toolbar
  tableNavigator: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  navigatorGroup: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  rowNavigatorLabel: { color: C.muted, fontFamily: 'InterBody', fontSize: 12, fontWeight: '600' },
  rowNavigatorActions: { flexDirection: 'row', gap: 6 },
  rowArrow: { width: 34, height: 32, borderWidth: 1, borderColor: C.line, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  rowArrowDisabled: { opacity: 0.45 },
  densityToggle: { flexDirection: 'row', padding: 3, borderRadius: 11, backgroundColor: C.zebra, borderWidth: 1, borderColor: C.line },
  densityOption: { minHeight: 30, paddingHorizontal: 12, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  densityOptionActive: { backgroundColor: C.brand },
  densityText: { color: C.muted, fontFamily: 'InterBody', fontSize: 12, fontWeight: '700' },
  densityTextActive: { color: '#FFFFFF' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
  footerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.brandMid },
  footerText: { flex: 1, color: C.muted, fontFamily: 'InterBody', fontSize: 12 },

  // Headers
  headingButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  heading: { flex: 1, color: 'rgba(255,255,255,0.86)', fontFamily: 'InterBody', fontSize: 12, fontWeight: '700', letterSpacing: 0.2 },
  headingActive: { color: '#FFFFFF' },
  nativeHeadCell: { height: '100%', justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  nativeHeadCellActive: { borderBottomColor: C.gold },

  // Cell text
  name: { color: C.ink, fontFamily: 'InterBody', fontSize: 13, fontWeight: '700', lineHeight: 21 },
  value: { color: C.ink, fontFamily: 'InterBody', fontSize: 13, lineHeight: 21 },
  small: { color: C.muted, fontFamily: 'InterBody', fontSize: 12, lineHeight: 18 },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  identity: { flex: 1, gap: 2 },
  pendingBadge: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7, backgroundColor: C.amberSoft },
  pendingBadgeText: { color: C.amber, fontFamily: 'InterBody', fontSize: 10, fontWeight: '800' },
  verifyButton: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, backgroundColor: C.brandSoft },
  verifyButtonText: { color: C.brand, fontFamily: 'InterBody', fontSize: 11, fontWeight: '700' },
  unverifyButton: { alignSelf: 'flex-start', minHeight: 22, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, backgroundColor: C.dangerSoft },
  unverifyButtonText: { color: C.danger, fontFamily: 'InterBody', fontSize: 11, fontWeight: '700' },
  nameCell: { borderWidth: 2, borderColor: 'transparent' },
  compactNameCell: { borderWidth: 2, borderColor: 'transparent', borderRadius: 5, paddingHorizontal: 4, paddingVertical: 2 },

  // Native table
  selectedRow: { borderTopColor: C.brandMid, borderBottomColor: C.brandMid, backgroundColor: C.selected },
  nativeTable: { borderWidth: 1, borderColor: C.line, borderRadius: 20, overflow: 'hidden', backgroundColor: C.surface },
  nativeTableRow: { flexDirection: 'row' },
  frozenPane: { borderRightWidth: 2, borderRightColor: '#BDD2C3', zIndex: 2 },
  nativeHeader: { flexDirection: 'row', alignItems: 'stretch', height: 56, backgroundColor: C.brandDark },
  nativeRow: { flexDirection: 'row', overflow: 'hidden', borderTopWidth: 2, borderTopColor: 'transparent', borderBottomWidth: 2, borderBottomColor: C.line },
  nativeCell: { flexShrink: 0, paddingHorizontal: 16, paddingVertical: 12, justifyContent: 'center' },
});

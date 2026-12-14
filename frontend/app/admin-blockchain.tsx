import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator, Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';

/* ───────────────────────── Types ───────────────────────── */

type Overview = {
  chain?: { connected: boolean; network: string; chainId: number; blockNumber: number | null };
  serviceRecordCount?: number;
  serviceCounts?: Record<string, number>;
  anchoringEnabled?: boolean;
  message?: string;
};

type HistoryEntry = {
  version?: number; recordHash?: string; transactionHash?: string | null; blockNumber?: number | null;
  status?: string; createdAt?: string; benefitAmount?: number | null; isOriginal?: boolean;
};

type ServiceApplication = {
  id: string;
  memberName: string;
  submittedAt?: string | null;
  status: string;
  formData: Record<string, unknown>;
  verification?: {
    status: string; transactionHash?: string | null; message?: string;
    originalRecordHash?: string | null; updatedRecordHash?: string | null;
    currentApprovedAmount?: number | null; previousApprovedAmount?: number | null;
    transactionHistory?: HistoryEntry[];
  };
};

/* ───────────────────────── Theme ───────────────────────── */

const colors = {
  bg: '#F2F5EF', surface: '#FFFFFF', surfaceAlt: '#F7FAF6',
  ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD',
  green: '#1F5C3E', dark: '#0F3323', pale: '#E5F2E9',
  red: '#B3432E', redPale: '#FBEAE6',
  amber: '#A8620B', amberPale: '#FCF4E2',
  gray: '#6B7A70', grayPale: '#EEF1EC',
  white: '#FFFFFF',
};

type Tone = 'success' | 'warning' | 'danger' | 'neutral';
const toneColors: Record<Tone, { fg: string; bg: string }> = {
  success: { fg: colors.green, bg: colors.pale },
  warning: { fg: colors.amber, bg: colors.amberPale },
  danger: { fg: colors.red, bg: colors.redPale },
  neutral: { fg: colors.gray, bg: colors.grayPale },
};

const verificationMap: Record<string, { label: string; tone: Tone; icon: keyof typeof Ionicons.glyphMap }> = {
  confirmed: { label: 'Verified on Amoy', tone: 'success', icon: 'checkmark-circle' },
  submitted: { label: 'Confirmation pending', tone: 'warning', icon: 'time-outline' },
  failed: { label: 'Anchor failed', tone: 'danger', icon: 'close-circle' },
  mismatch: { label: 'Record changed after anchoring', tone: 'danger', icon: 'warning' },
  unverified: { label: 'Could not verify on-chain', tone: 'neutral', icon: 'help-circle-outline' },
};
const notAnchored = { label: 'Not anchored', tone: 'neutral' as Tone, icon: 'ellipse-outline' as const };

/* ───────────────────────── Helpers ───────────────────────── */

const peso = (value: number | string) =>
  `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : 'Date unavailable';

function flattenFields(value: Record<string, unknown>, prefix = ''): [string, string][] {
  const fields: [string, string][] = [];
  for (const [key, item] of Object.entries(value || {})) {
    const label = prefix ? `${prefix} · ${key}` : key;
    if (item === null || item === undefined || item === '') { fields.push([label, '—']); continue; }
    if (Array.isArray(item)) {
      if (!item.length) { fields.push([label, '—']); continue; }
      if (item.every((entry) => entry === null || ['string', 'number', 'boolean'].includes(typeof entry))) {
        fields.push([label, item.map(String).join(', ')]); continue;
      }
      item.forEach((entry, index) => {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          fields.push(...flattenFields(entry as Record<string, unknown>, `${label} ${index + 1}`));
        } else fields.push([`${label} ${index + 1}`, String(entry ?? '—')]);
      });
      continue;
    }
    if (typeof item === 'object') { fields.push(...flattenFields(item as Record<string, unknown>, label)); continue; }
    if (typeof item === 'boolean') { fields.push([label, item ? 'Yes' : 'No']); continue; }
    fields.push([label, String(item)]);
  }
  return fields;
}

/* ───────────────────────── Small components ───────────────────────── */

function StatusPill({ label, tone, icon }: { label: string; tone: Tone; icon?: keyof typeof Ionicons.glyphMap }) {
  const { fg, bg } = toneColors[tone];
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      {icon && <Ionicons name={icon} size={13} color={fg} />}
      <Text style={[styles.pillText, { color: fg }]}>{label}</Text>
    </View>
  );
}

function SectionCard({ icon, title, hint, children }: {
  icon: keyof typeof Ionicons.glyphMap; title: string; hint?: string; children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.cardIcon}><Ionicons name={icon} size={18} color={colors.green} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>{title}</Text>
          {!!hint && <Text style={styles.hint}>{hint}</Text>}
        </View>
      </View>
      {children}
    </View>
  );
}

function MetricTile({ icon, label, value, caption, tone = 'success' }: {
  icon: keyof typeof Ionicons.glyphMap; label: string; value: string; caption?: string; tone?: Tone;
}) {
  const { fg, bg } = toneColors[tone];
  return (
    <View style={styles.metric}>
      <View style={[styles.metricIcon, { backgroundColor: bg }]}><Ionicons name={icon} size={18} color={fg} /></View>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, tone !== 'success' && { color: fg }]}>{value}</Text>
      {!!caption && <Text style={styles.metricCaption}>{caption}</Text>}
    </View>
  );
}

function HashRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.hashRow}>
      <Text style={styles.hashLabel}>{label}</Text>
      <Text selectable numberOfLines={1} ellipsizeMode="middle" style={styles.hashValue}>{value}</Text>
    </View>
  );
}

function ConfirmModal({ visible, title, body, confirmLabel, busy, onCancel, onConfirm }: {
  visible: boolean; title: string; body: string; confirmLabel: string; busy: boolean;
  onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busy) onCancel(); }}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.modalIcon}><Ionicons name="cube-outline" size={26} color={colors.amber} /></View>
          <Text style={styles.modalTitle}>{title}</Text>
          <Text style={styles.modalBody}>{body}</Text>
          <View style={styles.modalActions}>
            <Pressable style={styles.modalCancel} onPress={onCancel} disabled={busy}>
              <Text style={styles.modalCancelText}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.modalConfirm, busy && styles.buttonDisabled]} onPress={onConfirm} disabled={busy}>
              {busy ? <ActivityIndicator color={colors.white} /> : <Text style={styles.modalConfirmText}>{confirmLabel}</Text>}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function TransactionTimeline({ entries, explorer }: { entries: HistoryEntry[]; explorer: (hash: string) => string }) {
  return (
    <View style={styles.timeline}>
      {entries.map((entry, index) => {
        const last = index === entries.length - 1;
        const key = `${entry.transactionHash || entry.recordHash || index}-${entry.version || index}`;
        return (
          <View key={key} style={styles.timelineRow}>
            <View style={styles.timelineRail}>
              <View style={[styles.timelineDot, entry.isOriginal && styles.timelineDotOriginal]} />
              {!last && <View style={styles.timelineLine} />}
            </View>
            <View style={[styles.timelineBody, !last && { paddingBottom: 14 }]}>
              <Text style={styles.timelineTitle}>
                {entry.isOriginal ? 'Original approved record' : `Record version ${entry.version ?? index + 1}`}
              </Text>
              <Text style={styles.recordMeta}>{entry.status || 'Unknown'}</Text>
              {!!entry.benefitAmount && <Text style={styles.body}>Approved benefit: {peso(entry.benefitAmount)}</Text>}
              {!!entry.recordHash && <HashRow label="Record hash" value={entry.recordHash} />}
              {!!entry.transactionHash && (
                <Pressable onPress={() => void Linking.openURL(explorer(entry.transactionHash as string))} accessibilityRole="link">
                  <Text style={styles.txLink}>View transaction on Polygonscan</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function ApplicationCard({ application, explorer, canAnchor, anchoring, onAnchor, wide }: {
  application: ServiceApplication; explorer: (hash: string) => string;
  canAnchor: boolean; anchoring: boolean; onAnchor: () => void; wide: boolean;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const v = application.verification;
  const meta = verificationMap[v?.status || ''] ?? notAnchored;
  const { fg, bg } = toneColors[meta.tone];
  const needsAnchor = !['confirmed', 'submitted', 'unverified'].includes(v?.status || '');
  const fields = flattenFields(application.formData);

  return (
    <View style={styles.applicationCard}>
      {/* Who and when */}
      <View style={styles.applicationHeader}>
        <View style={styles.avatar}><Text style={styles.avatarText}>{(application.memberName || '?').trim().charAt(0).toUpperCase()}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.memberName}>{application.memberName}</Text>
          <Text style={styles.recordMeta}>Submitted {formatDate(application.submittedAt)}</Text>
        </View>
        <StatusPill label={application.status || 'Submitted'} tone="success" />
      </View>

      {/* Blockchain verification */}
      <View style={[styles.verification, { backgroundColor: bg, borderLeftColor: fg }]}>
        <View style={styles.verificationHeader}>
          <Ionicons name={meta.icon} size={18} color={fg} />
          <Text style={[styles.verificationTitle, { color: fg }]}>{meta.label}</Text>
        </View>
        <Text style={styles.body}>{v?.message || 'No on-chain verification record is available.'}</Text>

        {!!v?.originalRecordHash && <HashRow label="Original record hash" value={v.originalRecordHash} />}
        {!!v?.updatedRecordHash && <HashRow label="Updated record hash" value={v.updatedRecordHash} />}

        {(v?.previousApprovedAmount != null || v?.currentApprovedAmount != null) && (
          <View style={styles.amountRow}>
            {v?.previousApprovedAmount != null && (
              <View style={styles.amountBox}><Text style={styles.hashLabel}>Previous amount</Text><Text style={styles.amountValue}>{peso(v.previousApprovedAmount)}</Text></View>
            )}
            {v?.currentApprovedAmount != null && (
              <View style={styles.amountBox}><Text style={styles.hashLabel}>Current amount</Text><Text style={styles.amountValue}>{peso(v.currentApprovedAmount)}</Text></View>
            )}
          </View>
        )}

        {!!v?.transactionHash && (
          <Pressable onPress={() => void Linking.openURL(explorer(v.transactionHash as string))} accessibilityRole="link" style={styles.txButton}>
            <Ionicons name="open-outline" size={14} color={colors.green} />
            <Text style={styles.txLink}>View Polygon transaction</Text>
          </Pressable>
        )}

        {v?.status === 'submitted' && <Text style={styles.hint}>Refresh shortly to check the on-chain confirmation.</Text>}
      </View>

      {/* Anchor action */}
      {needsAnchor && (
        <Pressable
          disabled={!canAnchor || anchoring}
          onPress={onAnchor}
          style={[styles.anchorButton, (!canAnchor || anchoring) && styles.buttonDisabled]}
          accessibilityRole="button"
        >
          {anchoring ? <ActivityIndicator color={colors.white} /> : <Ionicons name="cube-outline" size={17} color={colors.white} />}
          <Text style={styles.anchorButtonText}>
            {canAnchor
              ? (v?.status === 'mismatch' ? 'Anchor updated record hash' : 'Anchor application hash')
              : 'Configure contract and signer to anchor'}
          </Text>
        </Pressable>
      )}

      {/* Transaction history */}
      {!!v?.transactionHistory?.length && (
        <View style={styles.block}>
          <Text style={styles.blockTitle}>Transaction history</Text>
          <TransactionTimeline entries={v.transactionHistory} explorer={explorer} />
        </View>
      )}

      {/* Application details (collapsed by default) */}
      <Pressable onPress={() => setShowDetails((s) => !s)} style={styles.detailsToggle} accessibilityRole="button" accessibilityState={{ expanded: showDetails }}>
        <Text style={styles.detailsToggleText}>{showDetails ? 'Hide application details' : `Show application details (${fields.length} fields)`}</Text>
        <Ionicons name={showDetails ? 'chevron-up' : 'chevron-down'} size={16} color={colors.green} />
      </Pressable>
      {showDetails && (
        <View style={styles.fieldGrid}>
          {fields.map(([label, value]) => (
            <View key={label} style={[styles.field, { width: wide ? '48.5%' : '100%' }]}>
              <Text style={styles.fieldLabel}>{label.replaceAll('_', ' ')}</Text>
              <Text selectable style={styles.fieldValue}>{value}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/* ───────────────────────── Screen ───────────────────────── */

export default function AdminBlockchain() {
  const { user, loading: authLoading } = useAuth();
  const { width } = useWindowDimensions();
  const wide = width >= 720;
  const isSuperAdmin = String(user?.role || '').trim().toLowerCase() === 'super admin';

  const [overview, setOverview] = useState<Overview | null>(null);
  const [selectedService, setSelectedService] = useState('');
  const [applications, setApplications] = useState<ServiceApplication[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [anchorTarget, setAnchorTarget] = useState<ServiceApplication | null>(null);
  const [anchoringId, setAnchoringId] = useState('');
  const [bulkRunning, setBulkRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const explorer = (hash: string) =>
    `https://${overview?.chain?.chainId === 80002 ? 'amoy.' : ''}polygonscan.com/tx/${hash}`;

  const load = useCallback(async () => {
    if (!user?.token || !isSuperAdmin) { setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/blockchain/overview`, { headers: { Authorization: `Bearer ${user.token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not load Polygon status.');
      setOverview(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load Polygon status.');
    } finally {
      setLoading(false);
    }
  }, [user?.token, isSuperAdmin]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const loadServiceApplications = async (service: string) => {
    if (!user?.token) return;
    setDetailLoading(true);
    setDetailError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/blockchain/service-records?service=${encodeURIComponent(service)}`, { headers: { Authorization: `Bearer ${user.token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not load service application details.');
      setApplications(Array.isArray(data.records) ? data.records : []);
    } catch (cause) {
      setDetailError(cause instanceof Error ? cause.message : 'Could not load service application details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const openService = async (service: string) => {
    if (selectedService === service) { setSelectedService(''); setApplications([]); setDetailError(''); return; }
    setSelectedService(service);
    setApplications([]);
    await loadServiceApplications(service);
  };

  const anchorServiceApplication = async () => {
    if (!anchorTarget || !user?.token || !selectedService) return;
    const target = anchorTarget;
    setAnchoringId(target.id);
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/blockchain/anchor`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ service: selectedService, applicationId: target.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 202) throw new Error(data.message || 'Could not anchor this record.');
      setAnchorTarget(null);
      Alert.alert('Polygon transaction sent', data.message || 'The application hash was submitted to Polygon.');
      await loadServiceApplications(selectedService);
      await load();
    } catch (cause) {
      Alert.alert('Could not anchor record', cause instanceof Error ? cause.message : 'Check the registry setup and signer gas balance.');
    } finally {
      setAnchoringId('');
    }
  };

  const anchorEveryServiceRecord = async () => {
    if (!user?.token || bulkRunning) return;
    setBulkRunning(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/blockchain/anchor-all`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not submit service records to Amoy.');
      Alert.alert('Amoy anchoring started', `${data.message || ''}${Array.isArray(data.failed) && data.failed.length ? ` ${data.failed.length} record(s) failed to submit.` : ''}`);
      await load();
      if (selectedService) await loadServiceApplications(selectedService);
    } catch (cause) {
      Alert.alert('Could not anchor service records', cause instanceof Error ? cause.message : 'Check the testnet setup and wallet balance.');
    } finally {
      setBulkRunning(false);
    }
  };

  /* ── Derived values ── */
  const chain = overview?.chain;
  const anchoringEnabled = !!overview?.anchoringEnabled;
  const serviceEntries = Object.entries(overview?.serviceCounts || {}).sort(([a], [b]) => a.localeCompare(b));

  /* ── Body states ── */
  const renderBody = () => {
    if (authLoading || loading) {
      return <CenteredLoading fullScreen message="Loading blockchain data…" color={colors.green} />;
    }
    if (!isSuperAdmin) {
      return (
        <View style={styles.stateCard}>
          <View style={[styles.stateIcon, { backgroundColor: colors.redPale }]}><Ionicons name="lock-closed" size={24} color={colors.red} /></View>
          <Text style={styles.cardTitle}>Super admin access required</Text>
          <Text style={[styles.body, styles.center]}>Only super administrators can open the Polygon blockchain tools.</Text>
        </View>
      );
    }
    if (error) {
      return (
        <View style={styles.stateCard}>
          <View style={[styles.stateIcon, { backgroundColor: colors.redPale }]}><Ionicons name="cloud-offline-outline" size={24} color={colors.red} /></View>
          <Text style={styles.cardTitle}>Could not load blockchain overview</Text>
          <Text style={[styles.body, styles.center]}>{error}</Text>
          <Pressable onPress={() => void load()} style={styles.retryButton} accessibilityRole="button">
            <Ionicons name="refresh" size={16} color={colors.white} /><Text style={styles.anchorButtonText}>Try again</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <>
        {/* 1. Status at a glance */}
        <View style={styles.metrics}>
          <MetricTile icon="documents-outline" label="Applications tracked" value={String(overview?.serviceRecordCount ?? 0)} caption={`${serviceEntries.length} services`} />
          <MetricTile
            icon={chain?.connected ? 'pulse' : 'alert-circle-outline'}
            label="Network"
            value={chain?.connected ? 'Connected' : 'Not connected'}
            caption={`${chain?.network || 'Polygon Amoy testnet'}${chain?.chainId != null ? `, chain ${chain.chainId}` : ''}`}
            tone={chain?.connected ? 'success' : 'warning'}
          />
          <MetricTile
            icon="layers-outline"
            label="Latest block"
            value={chain?.blockNumber != null ? chain.blockNumber.toLocaleString() : '—'}
            caption={chain?.connected ? 'RPC is responding' : 'RPC is not responding'}
            tone={chain?.blockNumber != null ? 'success' : 'neutral'}
          />
        </View>

        {/* 2. Setup warning, only when something needs attention */}
        {!anchoringEnabled && (
          <View style={styles.banner}>
            <Ionicons name="information-circle" size={22} color={colors.amber} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>On-chain writes are not set up</Text>
              <Text style={styles.body}>{overview?.message || 'Configure a service registry contract and a protected signer before anchoring hashes.'}</Text>
            </View>
          </View>
        )}

        {/* 3. Anchor everything */}
        <SectionCard icon="cube-outline" title="Anchor records" hint="Send a salted digest for every record that is not yet on-chain.">
          <Pressable
            disabled={!anchoringEnabled || bulkRunning}
            onPress={() => void anchorEveryServiceRecord()}
            style={[styles.bulkButton, (!anchoringEnabled || bulkRunning) && styles.buttonDisabled]}
            accessibilityRole="button"
          >
            {bulkRunning ? <ActivityIndicator color={colors.white} /> : <Ionicons name="cube-outline" size={18} color={colors.white} />}
            <Text style={styles.anchorButtonText}>
              {anchoringEnabled ? `Anchor all ${overview?.serviceRecordCount ?? 0} records on Amoy` : 'Finish Amoy registry setup to enable'}
            </Text>
          </Pressable>
          {anchoringEnabled && (
            <View style={styles.inlineNote}>
              <Ionicons name="shield-checkmark-outline" size={15} color={colors.green} />
              <Text style={styles.hint}>Only a salted digest goes on-chain. Names, addresses and form contents stay in AUREA.</Text>
            </View>
          )}
        </SectionCard>

        {/* 4. Services and their applications */}
        <SectionCard icon="documents-outline" title="Service records" hint="Pick a service to review its applications and on-chain status.">
          <View style={styles.serviceList}>
            {serviceEntries.map(([service, count]) => {
              const open = selectedService === service;
              return (
                <View key={service} style={[styles.serviceGroup, open && styles.serviceGroupOpen]}>
                  <Pressable
                    style={styles.serviceRow}
                    onPress={() => void openService(service)}
                    accessibilityRole="button"
                    accessibilityLabel={`${open ? 'Hide' : 'View'} ${service} applications`}
                    accessibilityState={{ expanded: open }}
                  >
                    <Text style={styles.serviceName} numberOfLines={2}>{service}</Text>
                    <View style={styles.serviceTrailing}>
                      <Text style={styles.serviceCount}>{count}</Text>
                      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
                    </View>
                  </Pressable>

                  {open && (
                    <View style={styles.detailsWrap}>
                      {detailLoading ? (
                        <View style={styles.detailsLoading}><ActivityIndicator color={colors.green} /><Text style={styles.body}>Loading applications…</Text></View>
                      ) : detailError ? (
                        <View style={styles.inlineError}><Ionicons name="alert-circle" size={18} color={colors.red} /><Text style={[styles.body, { color: colors.red, flex: 1 }]}>{detailError}</Text></View>
                      ) : applications.length === 0 ? (
                        <Text style={styles.body}>No applications were found for this service.</Text>
                      ) : (
                        <>
                          <Text style={styles.detailsCount}>{applications.length} {applications.length === 1 ? 'application' : 'applications'}</Text>
                          {applications.map((application) => (
                            <ApplicationCard
                              key={application.id}
                              application={application}
                              explorer={explorer}
                              wide={wide}
                              canAnchor={anchoringEnabled}
                              anchoring={anchoringId === application.id}
                              onAnchor={() => setAnchorTarget(application)}
                            />
                          ))}
                        </>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
            {!serviceEntries.length && <Text style={styles.body}>No service applications found yet.</Text>}
          </View>
        </SectionCard>

        <Text style={styles.footnote}>
          This page uses the Polygon Amoy testnet only. Each confirmed transaction holds a salted digest of one record.
        </Text>
      </>
    );
  };

  return (
    <View style={styles.page}>
      <View style={styles.header}>
        <View style={styles.headerIcon}><Ionicons name="cube-outline" size={24} color="#F6D17A" /></View>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Polygon blockchain</Text>
          <Text style={styles.subtitle}>Network status and record verification for AUREA services</Text>
        </View>
        <Pressable onPress={() => void load()} disabled={loading} style={styles.refresh} accessibilityRole="button" accessibilityLabel="Refresh blockchain status">
          {loading ? <ActivityIndicator color={colors.white} /> : <Ionicons name="refresh" size={19} color={colors.white} />}
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {renderBody()}
      </ScrollView>

      <ConfirmModal
        visible={!!anchorTarget}
        title="Anchor this application?"
        body={`AUREA will send a salted verification hash for ${anchorTarget?.memberName ?? 'this member'} to ${overview?.chain?.network || 'Polygon'}. The form and personal details stay off-chain. The dedicated wallet pays the network gas.`}
        confirmLabel="Confirm and anchor"
        busy={!!anchoringId}
        onCancel={() => setAnchorTarget(null)}
        onConfirm={() => void anchorServiceApplication()}
      />
    </View>
  );
}

/* ───────────────────────── Styles ───────────────────────── */

const radius = { card: 16, inner: 12, pill: 999 };

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },

  /* Header */
  header: { minHeight: 126, marginHorizontal: 18, marginTop: 18, marginBottom: 16, paddingHorizontal: 22, paddingVertical: 20, borderRadius: 24, backgroundColor: colors.dark, flexDirection: 'row', alignItems: 'center', gap: 14 },
  headerIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 },
  title: { color: colors.white, fontSize: 24, fontWeight: '800' },
  subtitle: { color: '#C9DDD0', fontSize: 13, marginTop: 3, lineHeight: 18 },
  refresh: { width: 44, height: 44, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },

  /* Layout */
  content: { padding: 20, gap: 16, maxWidth: 1480, width: '100%', alignSelf: 'center', paddingBottom: 40 },
  loading: { minHeight: 280, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },

  /* Metrics */
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flexGrow: 1, flexBasis: 200, borderRadius: radius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 2 },
  metricIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  metricLabel: { color: colors.muted, fontSize: 13 },
  metricValue: { color: colors.ink, fontSize: 24, fontWeight: '800', marginTop: 2 },
  metricCaption: { color: colors.muted, fontSize: 12, marginTop: 2 },

  /* Cards */
  card: { padding: 18, borderRadius: radius.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, gap: 14 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.pale, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  hint: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 1, flexShrink: 1 },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  stateCard: { padding: 28, borderRadius: radius.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center', gap: 10 },
  stateIcon: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  retryButton: { marginTop: 6, minHeight: 42, borderRadius: radius.inner, backgroundColor: colors.green, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18 },

  /* Banner */
  banner: { padding: 16, borderRadius: radius.card, borderWidth: 1, borderColor: '#F1DDAE', backgroundColor: colors.amberPale, flexDirection: 'row', gap: 12 },
  bannerTitle: { color: colors.ink, fontSize: 15, fontWeight: '800', marginBottom: 3 },

  /* Buttons */
  bulkButton: { minHeight: 48, borderRadius: radius.inner, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 9, paddingHorizontal: 14 },
  anchorButton: { minHeight: 44, borderRadius: radius.inner, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 12 },
  anchorButtonText: { color: colors.white, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  buttonDisabled: { backgroundColor: '#9BAB9F' },
  inlineNote: { flexDirection: 'row', alignItems: 'center', gap: 8 },

  /* Services */
  serviceList: { gap: 8 },
  serviceGroup: { borderRadius: radius.inner, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, overflow: 'hidden' },
  serviceGroupOpen: { borderColor: colors.green, backgroundColor: colors.surfaceAlt },
  serviceRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  serviceName: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
  serviceTrailing: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  serviceCount: { minWidth: 34, textAlign: 'center', color: colors.green, fontWeight: '800', backgroundColor: colors.pale, paddingVertical: 4, paddingHorizontal: 10, borderRadius: radius.pill, overflow: 'hidden' },

  detailsWrap: { borderTopWidth: 1, borderTopColor: colors.line, padding: 12, gap: 12 },
  detailsCount: { color: colors.muted, fontSize: 12 },
  detailsLoading: { minHeight: 90, alignItems: 'center', justifyContent: 'center', gap: 10 },
  inlineError: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },

  /* Pills */
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '700' },

  /* Application card */
  applicationCard: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: radius.inner, padding: 14, gap: 12 },
  applicationHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.pale, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.green, fontSize: 16, fontWeight: '800' },
  memberName: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  recordMeta: { color: colors.muted, fontSize: 12, marginTop: 2 },

  /* Verification */
  verification: { borderRadius: 10, borderLeftWidth: 4, padding: 12, gap: 8 },
  verificationHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  verificationTitle: { fontWeight: '800', fontSize: 14, flexShrink: 1 },
  hashRow: { gap: 2, marginTop: 2 },
  hashLabel: { color: colors.muted, fontSize: 11 },
  hashValue: { color: colors.ink, fontSize: 12, fontFamily: 'Courier' },
  amountRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  amountBox: { flexGrow: 1, flexBasis: 140, backgroundColor: 'rgba(255,255,255,0.7)', borderRadius: 10, padding: 10, gap: 2 },
  amountValue: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  txButton: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4 },
  txLink: { color: colors.green, fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },

  /* Timeline */
  block: { gap: 8 },
  blockTitle: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  timeline: { gap: 0 },
  timelineRow: { flexDirection: 'row', gap: 12 },
  timelineRail: { width: 14, alignItems: 'center' },
  timelineDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.green, backgroundColor: colors.white, marginTop: 3 },
  timelineDotOriginal: { backgroundColor: colors.green },
  timelineLine: { flex: 1, width: 2, backgroundColor: colors.line, marginTop: 2 },
  timelineBody: { flex: 1, gap: 3 },
  timelineTitle: { color: colors.ink, fontSize: 14, fontWeight: '700' },

  /* Application details */
  detailsToggle: { minHeight: 40, borderRadius: 10, backgroundColor: colors.pale, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12 },
  detailsToggleText: { color: colors.green, fontSize: 13, fontWeight: '700' },
  fieldGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  field: { backgroundColor: colors.surfaceAlt, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, gap: 2 },
  fieldLabel: { color: colors.muted, fontSize: 11, textTransform: 'capitalize' },
  fieldValue: { color: colors.ink, fontSize: 14, lineHeight: 20, flexShrink: 1 },

  footnote: { color: colors.muted, fontSize: 12, textAlign: 'center', lineHeight: 18, marginTop: 4 },

  /* Modal */
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(12,31,21,0.52)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  modalCard: { width: '100%', maxWidth: 460, borderRadius: 20, backgroundColor: colors.white, padding: 24, alignItems: 'center', gap: 12 },
  modalIcon: { width: 54, height: 54, borderRadius: 17, backgroundColor: colors.amberPale, alignItems: 'center', justifyContent: 'center' },
  modalTitle: { color: colors.ink, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  modalBody: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  modalActions: { flexDirection: 'row', gap: 10, width: '100%', marginTop: 8 },
  modalCancel: { flex: 1, minHeight: 46, borderWidth: 1, borderColor: colors.line, borderRadius: radius.inner, alignItems: 'center', justifyContent: 'center' },
  modalCancelText: { color: colors.ink, fontWeight: '700' },
  modalConfirm: { flex: 1.3, minHeight: 46, backgroundColor: colors.green, borderRadius: radius.inner, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  modalConfirmText: { color: colors.white, fontWeight: '800', textAlign: 'center' },
});

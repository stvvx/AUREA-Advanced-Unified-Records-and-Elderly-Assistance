import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';

type Overview = {
  chain?: { connected: boolean; network: string; chainId: number; blockNumber: number | null };
  serviceRecordCount?: number;
  serviceCounts?: Record<string, number>;
  anchoringEnabled?: boolean;
  message?: string;
};
type ServiceApplication = {
  id: string;
  memberName: string;
  submittedAt?: string | null;
  status: string;
  formData: Record<string, unknown>;
  verification?: { status: string; transactionHash?: string | null; message?: string };
};

const colors = { bg: '#F2F5EF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD', green: '#1F5C3E', dark: '#0F3323', pale: '#E5F2E9', red: '#B3432E', amber: '#A8620B', white: '#FFFFFF' };

function flattenFields(value: Record<string, unknown>, prefix = ''): [string, string][] {
  const fields: [string, string][] = [];
  for (const [key, item] of Object.entries(value || {})) {
    const label = prefix ? `${prefix} · ${key}` : key;
    if (item === null || item === undefined || item === '') { fields.push([label, '—']); continue; }
    if (Array.isArray(item)) {
      if (!item.length) { fields.push([label, '—']); continue; }
      if (item.every((entry) => entry === null || ['string', 'number', 'boolean'].includes(typeof entry))) { fields.push([label, item.map(String).join(', ')]); continue; }
      item.forEach((entry, index) => {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) fields.push(...flattenFields(entry as Record<string, unknown>, `${label} ${index + 1}`));
        else fields.push([`${label} ${index + 1}`, String(entry ?? '—')]);
      });
      continue;
    }
    if (typeof item === 'object') { fields.push(...flattenFields(item as Record<string, unknown>, label)); continue; }
    if (typeof item === 'boolean') { fields.push([label, item ? 'Yes' : 'No']); continue; }
    fields.push([label, String(item)]);
  }
  return fields;
}

export default function AdminBlockchain() {
  const { user, loading: authLoading } = useAuth();
  const isSuperAdmin = String(user?.role || '').trim().toLowerCase() === 'super admin';
  const [overview, setOverview] = useState<Overview | null>(null);
  const [selectedService, setSelectedService] = useState('');
  const [applications, setApplications] = useState<ServiceApplication[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [anchorTarget, setAnchorTarget] = useState<ServiceApplication | null>(null);
  const [anchoringId, setAnchoringId] = useState('');
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
      setBulkConfirmOpen(false);
      Alert.alert('Amoy anchoring started', `${data.message || ''}${Array.isArray(data.failed) && data.failed.length ? ` ${data.failed.length} record(s) failed to submit.` : ''}`);
      await load();
      if (selectedService) await loadServiceApplications(selectedService);
    } catch (cause) {
      Alert.alert('Could not anchor service records', cause instanceof Error ? cause.message : 'Check the testnet setup and wallet balance.');
    } finally {
      setBulkRunning(false);
    }
  };

  return (
    <View style={styles.page}>
      <View style={styles.main}>
        <View style={styles.header}>
          <View style={styles.icon}><Ionicons name="cube-outline" size={22} color="#F6D17A" /></View>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>SUPER ADMIN</Text>
            <Text style={styles.title}>Polygon blockchain</Text>
            <Text style={styles.subtitle}>Polygon network status and AUREA service activity</Text>
          </View>
          <Pressable onPress={() => void load()} disabled={loading} style={styles.refresh} accessibilityRole="button" accessibilityLabel="Refresh blockchain status">
            {loading ? <ActivityIndicator color={colors.white} /> : <Ionicons name="refresh" size={19} color={colors.white} />}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          {authLoading || loading ? <View style={styles.loading}><ActivityIndicator size="large" color={colors.green} /></View>
            : !isSuperAdmin ? <View style={styles.card}><Ionicons name="lock-closed" size={24} color={colors.red} /><Text style={styles.cardTitle}>Super admin access required</Text><Text style={styles.body}>The Polygon blockchain interface is restricted to super administrators.</Text></View>
              : error ? <View style={styles.card}><Text style={styles.cardTitle}>Could not load blockchain overview</Text><Text style={styles.body}>{error}</Text></View>
                : <>
                  <View style={styles.metrics}>
                    <View style={styles.metric}><Text style={styles.metricValue}>{overview?.serviceRecordCount ?? 0}</Text><Text style={styles.metricLabel}>Service applications tracked</Text></View>
                    <View style={styles.metric}><Text style={[styles.metricValue, { color: overview?.chain?.connected ? '#9DDBB4' : '#F2C879' }]}>{overview?.chain?.connected ? 'Connected' : 'Not connected'}</Text><Text style={styles.metricLabel}>{overview?.chain?.network || 'Polygon Amoy testnet'}</Text></View>
                  </View>

                  <View style={styles.card}>
                    <View style={styles.sectionTitleRow}><Ionicons name="pulse-outline" size={20} color={colors.green} /><Text style={styles.cardTitle}>Network status</Text></View>
                    <View style={styles.statusLine}><View style={[styles.dot, { backgroundColor: overview?.chain?.connected ? '#2B7A50' : colors.amber }]} /><Text style={styles.statusText}>{overview?.chain?.connected ? 'RPC connection is responding' : 'RPC endpoint is not configured or not responding'}</Text></View>
                    <Text style={styles.body}>Network: {overview?.chain?.network || 'Polygon'}{overview?.chain?.chainId != null ? ` · Chain ID: ${overview.chain.chainId}` : ''}</Text>
                    {overview?.chain?.blockNumber != null && <Text style={styles.body}>Latest block: {overview.chain.blockNumber.toLocaleString()}</Text>}
                  </View>

                  <View style={styles.card}>
                    <View style={styles.sectionTitleRow}><Ionicons name="documents-outline" size={20} color={colors.green} /><Text style={styles.cardTitle}>Connected service records</Text></View>
                    <Text style={styles.body}>Select a service to inspect its records. Application details stay in AUREA; Amoy receives only one salted digest per record.</Text>
                    <Pressable disabled={!overview?.anchoringEnabled || bulkRunning} onPress={() => setBulkConfirmOpen(true)} style={[styles.bulkButton, (!overview?.anchoringEnabled || bulkRunning) && styles.anchorButtonDisabled]}>
                      {bulkRunning ? <ActivityIndicator color={colors.white} /> : <Ionicons name="cube-outline" size={18} color={colors.white} />}
                      <Text style={styles.anchorButtonText}>{overview?.anchoringEnabled ? `Anchor all ${overview?.serviceRecordCount ?? 0} service records on Amoy` : 'Complete Amoy registry setup to anchor all records'}</Text>
                    </Pressable>
                    <View style={styles.serviceList}>
                      {Object.entries(overview?.serviceCounts || {}).sort(([a], [b]) => a.localeCompare(b)).map(([service, count]) => (
                        <Pressable style={[styles.serviceRow, selectedService === service && styles.serviceRowSelected]} key={service} onPress={() => void openService(service)} accessibilityRole="button" accessibilityLabel={`View ${service} applications`} accessibilityState={{ expanded: selectedService === service }}>
                          <View style={styles.serviceLabelWrap}><Text style={styles.serviceName}>{service}</Text><Text style={styles.viewDetails}>{selectedService === service ? 'Hide details' : 'View applications'}</Text></View>
                          <View style={styles.serviceTrailing}><Text style={styles.serviceCount}>{count}</Text><Ionicons name={selectedService === service ? 'chevron-up' : 'chevron-down'} size={17} color={colors.muted} /></View>
                        </Pressable>
                      ))}
                      {!Object.keys(overview?.serviceCounts || {}).length && <Text style={styles.body}>No service applications found.</Text>}
                    </View>
                    {!!selectedService && <View style={styles.detailsWrap}>
                      <View style={styles.detailsHeading}><Text style={styles.detailsTitle}>{selectedService} applications</Text><Text style={styles.detailsCount}>{applications.length} loaded</Text></View>
                      {detailLoading ? <View style={styles.detailsLoading}><ActivityIndicator color={colors.green} /><Text style={styles.body}>Loading application details…</Text></View>
                        : detailError ? <Text style={[styles.body, { color: colors.red }]}>{detailError}</Text>
                          : applications.length === 0 ? <Text style={styles.body}>No applications were found for this service.</Text>
                            : applications.map((application) => <View key={application.id} style={styles.applicationCard}>
                              <View style={styles.applicationHeader}>
                                <View style={{ flex: 1 }}><Text style={styles.memberName}>{application.memberName}</Text><Text style={styles.recordMeta}>Submitted {application.submittedAt ? new Date(application.submittedAt).toLocaleString() : 'date unavailable'}</Text></View>
                                <View style={styles.statusBadge}><Text style={styles.statusBadgeText}>{application.status || 'Submitted'}</Text></View>
                              </View>
                              <Text style={styles.fieldsTitle}>Application information</Text>
                              {flattenFields(application.formData).map(([label, value]) => <View key={label} style={styles.fieldRow}><Text style={styles.fieldLabel}>{label.replaceAll('_', ' ')}</Text><Text selectable style={styles.fieldValue}>{value}</Text></View>)}
                              <View style={[styles.verificationBox, application.verification?.status === 'confirmed' && styles.verificationConfirmed]}>
                                <Ionicons name={application.verification?.status === 'confirmed' ? 'checkmark-circle' : 'information-circle-outline'} size={19} color={application.verification?.status === 'confirmed' ? colors.green : colors.amber} />
                                <View style={{ flex: 1 }}>
                                  <Text style={[styles.verificationTitle, application.verification?.status === 'confirmed' && { color: colors.green }, application.verification?.status === 'mismatch' && { color: colors.red }]}>
                                    Blockchain verification · {application.verification?.status === 'confirmed' ? 'Verified on Amoy' : application.verification?.status === 'submitted' ? 'Confirmation pending' : application.verification?.status === 'failed' ? 'Anchor failed' : application.verification?.status === 'mismatch' ? 'Record changed after anchoring' : application.verification?.status === 'unverified' ? 'Could not verify on-chain' : 'Not anchored'}
                                  </Text>
                                  <Text style={styles.body}>{application.verification?.message || 'No on-chain verification record is available.'}</Text>
                                  {!!application.verification?.transactionHash && <Pressable onPress={() => void Linking.openURL(`https://${overview?.chain?.chainId === 80002 ? 'amoy.' : ''}polygonscan.com/tx/${application.verification?.transactionHash}`)}><Text style={styles.txLink}>View Polygon transaction · {application.verification.transactionHash}</Text></Pressable>}
                                </View>
                              </View>
                              {!['confirmed', 'submitted', 'mismatch', 'unverified'].includes(application.verification?.status || '') && <Pressable disabled={!overview?.anchoringEnabled || anchoringId === application.id} onPress={() => setAnchorTarget(application)} style={[styles.anchorButton, (!overview?.anchoringEnabled || anchoringId === application.id) && styles.anchorButtonDisabled]}>
                                {anchoringId === application.id ? <ActivityIndicator color={colors.white} /> : <Ionicons name="cube-outline" size={17} color={colors.white} />}
                                <Text style={styles.anchorButtonText}>{overview?.anchoringEnabled ? 'Anchor application hash on Polygon' : 'Configure contract and signer to anchor'}</Text>
                              </Pressable>}
                              {application.verification?.status === 'submitted' && <Text style={styles.body}>Refresh the page shortly to check the on-chain confirmation.</Text>}
                            </View>)}
                    </View>}
                  </View>

                  <View style={[styles.notice, overview?.anchoringEnabled ? styles.noticeSuccess : styles.noticeWarning]}>
                    <Ionicons name={overview?.anchoringEnabled ? 'checkmark-circle' : 'information-circle'} size={22} color={overview?.anchoringEnabled ? colors.green : colors.amber} />
                    <View style={{ flex: 1 }}><Text style={styles.noticeTitle}>{overview?.anchoringEnabled ? 'Service anchoring is enabled' : 'On-chain writes are not configured'}</Text><Text style={styles.body}>{overview?.anchoringEnabled ? 'Anchor actions submit only a salted record digest. Names, addresses and form contents stay in AUREA.' : overview?.message || 'Configure a service registry contract and protected signer before anchoring hashes.'}</Text></View>
                  </View>
                  <Text style={styles.footnote}>This page uses Polygon Amoy testnet only. Application details remain off-chain; each confirmed transaction contains a salted digest for one record.</Text>
                </>}
        </ScrollView>
      </View>
      <Modal visible={!!anchorTarget} transparent animationType="fade" onRequestClose={() => setAnchorTarget(null)}>
        <View style={styles.modalBackdrop}><View style={styles.modalCard}>
          <View style={styles.modalIcon}><Ionicons name="cube-outline" size={25} color={colors.amber} /></View>
          <Text style={styles.modalTitle}>Anchor this application?</Text>
          <Text style={styles.modalBody}>AUREA will send a salted verification hash for {anchorTarget?.memberName} to {overview?.chain?.network || 'Polygon'}. The form and personal details stay off-chain. The dedicated wallet will pay network gas.</Text>
          <View style={styles.modalActions}>
            <Pressable style={styles.modalCancel} onPress={() => setAnchorTarget(null)} disabled={!!anchoringId}><Text style={styles.modalCancelText}>Cancel</Text></Pressable>
            <Pressable style={styles.modalConfirm} onPress={() => void anchorServiceApplication()} disabled={!!anchoringId}>{anchoringId ? <ActivityIndicator color={colors.white} /> : <Text style={styles.modalConfirmText}>Confirm and anchor</Text>}</Pressable>
          </View>
        </View></View>
      </Modal>
      <Modal visible={bulkConfirmOpen} transparent animationType="fade" onRequestClose={() => { if (!bulkRunning) setBulkConfirmOpen(false); }}>
        <View style={styles.modalBackdrop}><View style={styles.modalCard}>
          <View style={styles.modalIcon}><Ionicons name="cube-outline" size={25} color={colors.amber} /></View>
          <Text style={styles.modalTitle}>Anchor every service record?</Text>
          <Text style={styles.modalBody}>AUREA will submit a separate salted hash for up to {overview?.serviceRecordCount ?? 0} existing records across all services to Polygon Amoy. No application details go on-chain. This will use testnet POL from the dedicated wallet; records already submitted or confirmed will be skipped.</Text>
          <View style={styles.modalActions}>
            <Pressable style={styles.modalCancel} onPress={() => setBulkConfirmOpen(false)} disabled={bulkRunning}><Text style={styles.modalCancelText}>Cancel</Text></Pressable>
            <Pressable style={styles.modalConfirm} onPress={() => void anchorEveryServiceRecord()} disabled={bulkRunning}>{bulkRunning ? <ActivityIndicator color={colors.white} /> : <Text style={styles.modalConfirmText}>Confirm all</Text>}</Pressable>
          </View>
        </View></View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg }, main: { flex: 1, minWidth: 0 },
  header: { minHeight: 126, paddingHorizontal: 26, paddingVertical: 20, backgroundColor: colors.dark, flexDirection: 'row', alignItems: 'center', gap: 14 },
  icon: { width: 48, height: 48, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 }, eyebrow: { color: '#BBD9C5', fontSize: 12, fontWeight: '800', letterSpacing: 1 }, title: { color: colors.white, fontSize: 27, fontWeight: '800', marginTop: 3 }, subtitle: { color: '#D8E8DD', fontSize: 14, marginTop: 3 },
  refresh: { width: 44, height: 44, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' }, content: { padding: 24, gap: 16, maxWidth: 1200, width: '100%', alignSelf: 'center' },
  loading: { minHeight: 280, alignItems: 'center', justifyContent: 'center' }, metrics: { flexDirection: 'row', gap: 14 }, metric: { flex: 1, minHeight: 110, borderRadius: 18, backgroundColor: colors.dark, padding: 20, justifyContent: 'center' }, metricValue: { color: colors.white, fontSize: 28, fontWeight: '800' }, metricLabel: { color: '#C7D9CE', marginTop: 5, fontSize: 14 },
  card: { padding: 20, borderRadius: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, gap: 10 }, sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 }, cardTitle: { color: colors.ink, fontSize: 18, fontWeight: '800' }, body: { color: colors.muted, fontSize: 14, lineHeight: 21 }, statusLine: { flexDirection: 'row', alignItems: 'center', gap: 9 }, dot: { width: 9, height: 9, borderRadius: 5 }, statusText: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  serviceList: { marginTop: 5 }, serviceRow: { minHeight: 52, borderTopWidth: 1, borderTopColor: colors.line, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 }, serviceRowSelected: { backgroundColor: '#F5FAF6' }, serviceLabelWrap: { flex: 1, gap: 2 }, serviceName: { color: colors.ink, fontSize: 14, fontWeight: '600' }, viewDetails: { color: colors.muted, fontSize: 11 }, serviceTrailing: { flexDirection: 'row', alignItems: 'center', gap: 10 }, serviceCount: { minWidth: 32, textAlign: 'center', color: colors.green, fontWeight: '800', backgroundColor: colors.pale, paddingVertical: 5, paddingHorizontal: 9, borderRadius: 12 },
  detailsWrap: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 12, paddingTop: 14, gap: 12 }, detailsHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, detailsTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' }, detailsCount: { color: colors.muted, fontSize: 12 }, detailsLoading: { minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: 10 }, applicationCard: { borderWidth: 1, borderColor: colors.line, backgroundColor: '#FBFCFA', borderRadius: 14, padding: 15, gap: 10 }, applicationHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 }, memberName: { color: colors.ink, fontSize: 16, fontWeight: '800' }, recordMeta: { color: colors.muted, fontSize: 12, marginTop: 3 }, statusBadge: { backgroundColor: colors.pale, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 }, statusBadgeText: { color: colors.green, fontWeight: '800', fontSize: 12 }, fieldsTitle: { color: colors.ink, fontSize: 13, fontWeight: '800', marginTop: 4 }, fieldRow: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 7, gap: 2 }, fieldLabel: { color: colors.muted, fontSize: 11, textTransform: 'capitalize' }, fieldValue: { color: colors.ink, fontSize: 13, lineHeight: 19, flexShrink: 1 }, verificationBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, backgroundColor: '#FCF4E2', padding: 11, borderRadius: 10, marginTop: 5 }, verificationTitle: { color: colors.amber, fontWeight: '800', fontSize: 13, marginBottom: 3 },
  notice: { padding: 18, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 12 }, noticeSuccess: { backgroundColor: '#E9F4EC', borderColor: '#CFE4D4' }, noticeWarning: { backgroundColor: '#FCF4E2', borderColor: '#F1DDAE' }, noticeTitle: { color: colors.ink, fontSize: 15, fontWeight: '800', marginBottom: 4 }, footnote: { color: colors.muted, fontSize: 12, textAlign: 'center', marginBottom: 20 },
  verificationConfirmed: { backgroundColor: '#E9F4EC' }, txLink: { color: colors.green, fontSize: 12, fontWeight: '700', marginTop: 7 }, anchorButton: { minHeight: 42, borderRadius: 11, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 12 }, anchorButtonDisabled: { backgroundColor: '#9BAB9F' }, anchorButtonText: { color: colors.white, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  bulkButton: { minHeight: 46, borderRadius: 12, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 9, paddingHorizontal: 14, marginTop: 4 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(12,31,21,0.52)', alignItems: 'center', justifyContent: 'center', padding: 20 }, modalCard: { width: '100%', maxWidth: 480, borderRadius: 20, backgroundColor: colors.white, padding: 24, alignItems: 'center', gap: 12 }, modalIcon: { width: 54, height: 54, borderRadius: 17, backgroundColor: '#FCF4E2', alignItems: 'center', justifyContent: 'center' }, modalTitle: { color: colors.ink, fontSize: 21, fontWeight: '800', textAlign: 'center' }, modalBody: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center' }, modalActions: { flexDirection: 'row', gap: 10, width: '100%', marginTop: 8 }, modalCancel: { flex: 1, minHeight: 46, borderWidth: 1, borderColor: colors.line, borderRadius: 11, alignItems: 'center', justifyContent: 'center' }, modalCancelText: { color: colors.ink, fontWeight: '700' }, modalConfirm: { flex: 1.3, minHeight: 46, backgroundColor: colors.green, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 }, modalConfirmText: { color: colors.white, fontWeight: '800', textAlign: 'center' },
});

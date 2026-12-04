import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import { Text, TextInput } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';

type ServiceRecord = { id: string; firstName: string; middleName?: string; lastName: string; service: string; details: string; date: string | null; status: string; validation: string | null; serviceDate: string | null; amount: number | string | null; category?: string; address?: string };

const C = { bg: '#F2F5EF', card: '#FFFFFF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD', green: '#1F5C3E', dark: '#0F3323', pale: '#E5F2E9', amber: '#A8620B', amberPale: '#FCF4E2' };
const services = [
  { key: 'physical_id', label: 'Senior citizen ID', detail: 'Review new and replacement ID requests for Pateros residents.', icon: 'card-outline' },
  { key: 'purchase_booklet', label: 'Purchase booklet', detail: 'Review booklet requests that support access to senior benefits.', icon: 'book-outline' },
] as const;
const done = new Set(['released', 'confirmed', 'completed']);
const closed = new Set(['released', 'confirmed', 'completed', 'cancelled', 'canceled', 'rejected', 'ineligible', 'denied']);
const priorityCategories = new Set(['mobility limited', 'frail', 'bedridden', 'recovering from illness']);
const recordServiceByKey: Record<string, string> = {
  physical_id: 'Physical ID', purchase_booklet: 'Purchase Booklet',
};

function buildDeliveryMapHtml(address: string): string {
  const safeAddress = JSON.stringify(`${address}, Pateros, Metro Manila`).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>
html,body,#map{height:100%;width:100%;margin:0}#map{background:#e7eee8}.leaflet-control-attribution{font-size:9px}
.map-status{position:absolute;z-index:1000;top:14px;left:14px;right:14px;max-width:430px;margin:auto;padding:11px 14px;border-radius:14px;background:#ffffffed;color:#173a29;font:600 13px system-ui;box-shadow:0 2px 12px #102b1d30}
.destination-pin{width:30px;height:30px;border:3px solid white;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#b3432e;box-shadow:0 2px 9px #0005}.destination-pin:after{content:'';display:block;width:8px;height:8px;border-radius:50%;background:white;margin:8px}
.origin-pin{width:18px;height:18px;border:3px solid white;border-radius:50%;background:#1f5c3e;box-shadow:0 1px 8px #0006}
</style></head><body><div id="map"></div><div class="map-status" id="status">Finding the delivery address…</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>
const address=${safeAddress};const statusBox=document.getElementById('status');
const oscaOffice=[14.543369,121.0701849];const oscaOfficeLabel='OSCA Office · Multi-purpose Building, Sta. Ana, Pateros';
const map=L.map('map',{zoomControl:false}).setView(oscaOffice,16);L.control.zoom({position:'bottomright'}).addTo(map);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
let destination=null,originMarker=null,routeLayer=null;
function tell(message){statusBox.textContent=message;}
function showDestination(point,label){destination=point;L.marker(point,{icon:L.divIcon({className:'',html:'<div class="destination-pin"></div>',iconSize:[30,36],iconAnchor:[15,34]})}).addTo(map).bindPopup(label);map.setView(point,16);}
async function findDestination(){try{const url='https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q='+encodeURIComponent(address);const response=await fetch(url,{headers:{'Accept-Language':'en'}});const results=await response.json();if(!results.length){tell('Address not found on the map. Check the saved address.');return;}const point=[Number(results[0].lat),Number(results[0].lon)];showDestination(point,'Delivery address');tell('Calculating directions from the OSCA office…');routeFrom(oscaOffice,oscaOfficeLabel);}catch(e){tell('Could not load the address map. Check your connection and try again.');}}
async function routeFrom(start,startLabel){if(!destination)return;if(originMarker)map.removeLayer(originMarker);if(routeLayer)map.removeLayer(routeLayer);originMarker=L.marker(start,{icon:L.divIcon({className:'',html:'<div class="origin-pin"></div>',iconSize:[18,18],iconAnchor:[9,9]})}).addTo(map).bindPopup(startLabel);try{const url='https://router.project-osrm.org/route/v1/driving/'+start[1]+','+start[0]+';'+destination[1]+','+destination[0]+'?overview=full&geometries=geojson';const response=await fetch(url);const data=await response.json();if(!data.routes||!data.routes.length){tell('Destination shown. A driving route could not be found.');map.fitBounds(L.latLngBounds([start,destination]),{padding:[40,40]});return;}routeLayer=L.geoJSON(data.routes[0].geometry,{style:{color:'#e84735',weight:7,opacity:.9,lineCap:'round',lineJoin:'round'}}).addTo(map);map.fitBounds(routeLayer.getBounds(),{padding:[45,45]});const km=(data.routes[0].distance/1000).toFixed(1);const mins=Math.round(data.routes[0].duration/60);tell('Route ready · '+km+' km · about '+mins+' min · from '+startLabel);}catch(e){tell('Destination shown. Could not load turn-by-turn route.');map.fitBounds(L.latLngBounds([start,destination]),{padding:[40,40]});}}
findDestination();window.addEventListener('resize',()=>map.invalidateSize());
</script></body></html>`;
}

export default function AdminServiceDelivery() {
  const { user } = useAuth();
  const router = useRouter();
  const [records, setRecords] = useState<ServiceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedService, setSelectedService] = useState<string | null>(null);
  const [selectedApplication, setSelectedApplication] = useState<ServiceRecord | null>(null);

  const load = useCallback(async () => {
    if (!user?.token) { setLoading(false); setError('Sign in again to view service delivery.'); return; }
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/service-records`, { headers: { Authorization: `Bearer ${user.token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not load service delivery data.');
      setRecords(Array.isArray(data.records) ? data.records : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load service delivery data.');
    } finally { setLoading(false); }
  }, [user?.token]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const statusOf = (row: ServiceRecord) => String(row.status || '').trim().toLowerCase();
  const validationOf = (row: ServiceRecord) => String(row.validation || '').trim().toLowerCase();
  const isOpen = (row: ServiceRecord) => !closed.has(statusOf(row)) && !closed.has(validationOf(row));
  const deliveryRecords = records.filter(row => Object.values(recordServiceByKey).includes(row.service));
  const countPending = deliveryRecords.filter(isOpen).length;
  const countDone = deliveryRecords.filter(row => done.has(statusOf(row))).length;
  const selected = services.find(service => service.key === selectedService);
  const selectedRecords = selected ? deliveryRecords.filter(row => row.service === recordServiceByKey[selected.key] && isOpen(row))
    .sort((a, b) => Number(priorityCategories.has(String(b.category || '').trim().toLowerCase())) - Number(priorityCategories.has(String(a.category || '').trim().toLowerCase())) || String(b.date || '').localeCompare(String(a.date || ''))) : [];
  return (
    <View style={s.page}>
      <View style={s.hero}>
        <View style={s.heroTop}>
          <Pressable onPress={() => router.push('/admin-dashboard' as any)} style={s.roundButton} accessibilityRole="button" accessibilityLabel="Back to dashboard"><Ionicons name="arrow-back" size={21} color="#FFFFFF" /></Pressable>
          <View style={s.heroBadge}><Ionicons name="people" size={15} color="#FFFFFF" /><Text style={s.heroBadgeText}>OSCA • Pateros</Text></View>
          <Pressable onPress={() => void load()} style={s.roundButton} accessibilityRole="button" accessibilityLabel="Refresh service delivery"><Ionicons name="refresh" size={19} color="#FFFFFF" /></Pressable>
        </View>
        <View style={s.heroCopy}>
          <Text style={s.eyebrow}>AUREA SERVICE DELIVERY</Text>
          <Text style={s.title}>Support for every senior</Text>
          <Text style={s.subtitle}>Help Pateros senior citizens access identification and the booklets they need to use their benefits.</Text>
        </View>
        <View style={s.searchBox}>
          <Ionicons name="search" size={22} color={C.green} />
          <TextInput value={query} onChangeText={setQuery} placeholder="Which Service?" placeholderTextColor="#718078" style={s.searchInput} accessibilityLabel="Which Service? Search services" />
          {!!query && <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear service search"><Ionicons name="close-circle" size={20} color={C.muted} /></Pressable>}
        </View>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        {loading ? <View style={s.state}><ActivityIndicator color={C.green} size="large" /><Text style={s.muted}>Loading service delivery…</Text></View> : error ? (
          <View style={s.state}><Ionicons name="alert-circle-outline" size={30} color={C.amber} /><Text style={s.cardTitle}>Unable to load service delivery</Text><Text style={s.muted}>{error}</Text><Pressable style={s.retry} onPress={() => void load()}><Text style={s.retryText}>Try again</Text></Pressable></View>
        ) : <>
          <View style={s.summaryRow}>
            <View style={s.summary}><Text style={s.summaryLabel}>Pending or unreleased</Text><Text style={s.summaryValue}>{countPending}</Text><Text style={s.muted}>Applications needing follow-up</Text></View>
            <View style={s.summary}><Text style={s.summaryLabel}>Completed</Text><Text style={s.summaryValue}>{countDone}</Text><Text style={s.muted}>Released or completed services</Text></View>
          </View>
          {selected ? <>
            <View style={s.queueHeading}>
              <Pressable onPress={() => setSelectedService(null)} style={s.backToServices} accessibilityRole="button"><Ionicons name="arrow-back" size={17} color={C.green} /><Text style={s.backText}>All services</Text></Pressable>
              <View style={s.sectionHeading}><View><Text style={s.sectionTitle}>{selected.label}</Text><Text style={s.muted}>Pending and unreleased requests, with priority needs shown first.</Text></View><Text style={s.resultCount}>{selectedRecords.length} to follow up</Text></View>
            </View>
            {selectedRecords.length ? <View style={s.queueList}>{selectedRecords.map((record) => {
              const category = String(record.category || 'Not Specified').trim() || 'Not Specified';
              const priority = priorityCategories.has(category.toLowerCase());
              const name = [record.firstName, record.middleName, record.lastName].filter(Boolean).join(' ') || 'Senior citizen';
              return <Pressable key={record.id} onPress={() => setSelectedApplication(record)} style={({ pressed }) => [s.requestCard, priority && s.priorityCard, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`View ${name}'s ${selected.label} application`}>
                <View style={s.requestIdentity}><View style={[s.avatar, priority && s.priorityAvatar]}><Ionicons name="person" size={19} color={priority ? '#8A4B08' : C.green} /></View><View style={{ flex: 1 }}><Text style={s.requestName}>{name}</Text><Text style={s.requestDetail}>{record.details || selected.label}</Text></View><View style={s.statusPill}><Text style={s.statusText}>{record.status || 'Pending'}</Text></View></View>
                <View style={s.requestMeta}><View style={[s.categoryPill, priority && s.categoryPriority]}><Ionicons name={priority ? 'alert-circle' : 'person-circle-outline'} size={14} color={priority ? '#8A4B08' : C.green} /><Text style={[s.categoryText, priority && s.categoryPriorityText]}>{category}</Text>{priority && <Text style={s.priorityLabel}>PRIORITY</Text>}</View><Text style={s.requestDate}>{record.date ? new Date(record.date).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Date unavailable'}</Text></View>
                <View style={s.addressRow}><Ionicons name="location-outline" size={16} color={C.muted} /><Text style={s.addressText}>{record.address?.trim() || 'Address unavailable'}</Text></View>
                <View style={s.cardTapHint}><Text style={s.cardTapHintText}>View application and directions</Text><Ionicons name="chevron-forward" size={17} color={C.green} /></View>
              </Pressable>;
            })}</View> : <View style={s.empty}><Ionicons name="checkmark-circle-outline" size={28} color={C.green} /><Text style={s.cardTitle}>No pending or unreleased requests</Text><Text style={s.muted}>All requests for this service are completed, or the queue is clear.</Text></View>}
          </> : <>
          <View style={s.sectionHeading}><View><Text style={s.sectionTitle}>Services for older adults</Text><Text style={s.muted}>Choose a service to review pending or unreleased requests.</Text></View><Text style={s.resultCount}>{services.filter(x => `${x.label} ${x.detail}`.toLowerCase().includes(query.trim().toLowerCase())).length} services</Text></View>
          <View style={s.serviceGrid}>
            {services.filter(x => `${x.label} ${x.detail}`.toLowerCase().includes(query.trim().toLowerCase())).map(service => {
              const count = deliveryRecords.filter(row => row.service === recordServiceByKey[service.key] && isOpen(row)).length;
              return <Pressable key={service.key} onPress={() => setSelectedService(service.key)} style={({ pressed }) => [s.serviceCard, pressed && { opacity: 0.75 }]} accessibilityRole="button">
                <View style={s.serviceCardTop}><View style={s.serviceIcon}><Ionicons name={service.icon as any} size={21} color={C.green} /></View><Text style={s.count}>{count} requests</Text></View>
                <Text style={s.serviceName}>{service.label}</Text><Text style={s.serviceDetail}>{service.detail}</Text>
                <View style={s.openLink}><Text style={s.openLinkText}>View priority queue</Text><Ionicons name="arrow-forward-circle" size={22} color={C.green} /></View>
              </Pressable>;
            })}
            {!services.some(x => `${x.label} ${x.detail}`.toLowerCase().includes(query.trim().toLowerCase())) && <View style={s.empty}><Ionicons name="search-outline" size={25} color={C.muted} /><Text style={s.muted}>No services match “{query}”.</Text></View>}
          </View>
          </>}
        </>}
      </ScrollView>
      <Modal visible={!!selectedApplication} transparent={false} animationType="slide" onRequestClose={() => setSelectedApplication(null)}>
        <View style={s.mapScreen}>
          <View style={s.mapCanvas}>
            {selectedApplication?.address?.trim() ? Platform.OS === 'web' ? React.createElement('iframe', {
              title: 'In-app directions to senior address', srcDoc: buildDeliveryMapHtml(selectedApplication.address), allow: 'geolocation',
              style: { width: '100%', height: '100%', border: 0, display: 'block' },
            }) : <WebView source={{ html: buildDeliveryMapHtml(selectedApplication.address) }} style={s.webMap} originWhitelist={['*']} javaScriptEnabled domStorageEnabled geolocationEnabled /> : (
              <View style={s.noMap}><Ionicons name="location-outline" size={38} color={C.muted} /><Text style={s.cardTitle}>Address unavailable</Text><Text style={s.muted}>This application does not have a saved address to map.</Text></View>
            )}
            <View style={s.mapTopBar}>
              <Pressable onPress={() => setSelectedApplication(null)} style={s.roundButton} accessibilityRole="button" accessibilityLabel="Back to service applications"><Ionicons name="arrow-back" size={21} color="#FFFFFF" /></Pressable>
              <View style={s.mapBrand}><Ionicons name="navigate" size={15} color="#FFFFFF" /><Text style={s.mapBrandText}>AUREA DIRECTIONS</Text></View>
            </View>
          </View>
          <View style={s.mapSheet}>
            <View style={s.sheetHandle} />
            <Text style={s.modalTitle}>{selectedApplication ? [selectedApplication.firstName, selectedApplication.middleName, selectedApplication.lastName].filter(Boolean).join(' ') || 'Senior citizen' : ''}</Text>
            <Text style={s.muted}>{selectedApplication?.details || selected?.label || 'Service application'} · {selectedApplication?.status || 'Pending'}</Text>
            <View style={s.sheetMeta}>
              <View style={[s.modalCategory, selectedApplication && priorityCategories.has(String(selectedApplication.category || '').trim().toLowerCase()) && s.categoryPriority]}><Ionicons name="person-circle-outline" size={17} color={C.green} /><Text style={s.categoryText}>{selectedApplication?.category || 'Not Specified'}</Text>{selectedApplication && priorityCategories.has(String(selectedApplication.category || '').trim().toLowerCase()) && <Text style={s.priorityLabel}>PRIORITY</Text>}</View>
              <Text style={s.sheetHint}>From the OSCA office, Sta. Ana</Text>
            </View>
            <View style={s.addressPanel}><Ionicons name="location" size={20} color={C.green} /><View style={{ flex: 1 }}><Text style={s.addressHeading}>Delivery address</Text><Text style={s.modalAddress}>{selectedApplication?.address?.trim() || 'Address unavailable'}</Text></View></View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  hero: { backgroundColor: C.dark, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 26, gap: 20, overflow: 'hidden' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  heroBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 12, paddingVertical: 8 }, heroBadgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  heroCopy: { maxWidth: 650, gap: 5 }, eyebrow: { color: '#8BD5A9', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: '#FFFFFF', fontSize: 29, fontWeight: '800' }, subtitle: { color: '#C9DDD0', fontSize: 14, marginTop: 2, lineHeight: 21 },
  searchBox: { minHeight: 68, borderRadius: 18, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, maxWidth: 850, width: '100%', alignSelf: 'center' },
  searchInput: { flex: 1, color: C.ink, fontSize: 18, fontWeight: '700', paddingVertical: 12 },
  content: { padding: 20, gap: 16, maxWidth: 1100, width: '100%', alignSelf: 'center', paddingBottom: 40 },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  summary: { flex: 1, minWidth: 220, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 18, gap: 4 },
  summaryLabel: { color: C.muted, fontSize: 13 }, summaryValue: { color: C.ink, fontSize: 28, fontWeight: '800' }, muted: { color: C.muted, fontSize: 13, lineHeight: 19 },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, sectionTitle: { color: C.ink, fontSize: 21, fontWeight: '800' }, resultCount: { color: C.green, fontSize: 12, fontWeight: '800', backgroundColor: C.pale, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 20, overflow: 'hidden' },
  serviceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  serviceCard: { flexGrow: 1, flexBasis: 270, maxWidth: 540, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 17, padding: 17, gap: 10 },
  serviceCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  serviceIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' }, serviceName: { color: C.ink, fontSize: 16, fontWeight: '800' }, serviceDetail: { color: C.muted, fontSize: 13, lineHeight: 19, minHeight: 38 },
  count: { color: C.green, backgroundColor: C.pale, borderRadius: 20, textAlign: 'center', overflow: 'hidden', paddingHorizontal: 10, paddingVertical: 5, fontSize: 11, fontWeight: '800' },
  openLink: { marginTop: 2, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, openLinkText: { color: C.green, fontSize: 12, fontWeight: '800' },
  empty: { width: '100%', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 10, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.line },
  queueHeading: { gap: 12 }, backToServices: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingVertical: 5 }, backText: { color: C.green, fontSize: 13, fontWeight: '800' },
  queueList: { gap: 10 }, requestCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 15, padding: 15, gap: 12 }, priorityCard: { borderColor: '#E6B969', backgroundColor: '#FFFCF5' },
  requestIdentity: { flexDirection: 'row', alignItems: 'center', gap: 11 }, avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' }, priorityAvatar: { backgroundColor: '#FCEFD6' }, requestName: { color: C.ink, fontSize: 15, fontWeight: '800' }, requestDetail: { color: C.muted, fontSize: 12, marginTop: 3 },
  statusPill: { backgroundColor: C.amberPale, borderRadius: 20, paddingVertical: 5, paddingHorizontal: 9 }, statusText: { color: C.amber, fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
  requestMeta: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }, categoryPill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: C.pale }, categoryPriority: { backgroundColor: '#FCEFD6' }, categoryText: { color: C.green, fontSize: 11, fontWeight: '800' }, categoryPriorityText: { color: '#8A4B08' }, priorityLabel: { color: '#8A4B08', fontSize: 9, fontWeight: '900', marginLeft: 3 }, requestDate: { color: C.muted, fontSize: 11 },
  addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 }, addressText: { flex: 1, color: C.muted, fontSize: 12, lineHeight: 18 },
  cardTapHint: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 9, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, cardTapHintText: { color: C.green, fontSize: 11, fontWeight: '800' },
  mapScreen: { flex: 1, backgroundColor: '#E7EEE8' }, mapCanvas: { flex: 1, position: 'relative' }, webMap: { flex: 1, backgroundColor: '#E7EEE8' }, mapTopBar: { position: 'absolute', top: 18, left: 18, right: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, mapBrand: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 22, backgroundColor: C.dark, paddingHorizontal: 14, paddingVertical: 11 }, mapBrandText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900', letterSpacing: 0.5 }, noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  mapSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, marginTop: -20, paddingHorizontal: 22, paddingTop: 10, paddingBottom: 28, gap: 10, elevation: 12, shadowColor: '#13201A', shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: -3 } }, sheetHandle: { width: 48, height: 5, borderRadius: 3, backgroundColor: '#CDD7CF', alignSelf: 'center', marginBottom: 5 }, modalTitle: { color: C.ink, fontSize: 21, fontWeight: '800' }, modalCategory: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 20, backgroundColor: C.pale, paddingHorizontal: 10, paddingVertical: 7 }, sheetMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }, sheetHint: { color: C.green, fontSize: 11, fontWeight: '700' }, addressPanel: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#F7FAF6', borderWidth: 1, borderColor: C.line, borderRadius: 13, padding: 13 }, addressHeading: { color: C.ink, fontSize: 12, fontWeight: '800', marginBottom: 3 }, modalAddress: { color: C.muted, fontSize: 13, lineHeight: 19 },
  state: { minHeight: 260, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 24 },
  retry: { backgroundColor: C.green, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18 }, retryText: { color: '#FFFFFF', fontWeight: '700' },
});

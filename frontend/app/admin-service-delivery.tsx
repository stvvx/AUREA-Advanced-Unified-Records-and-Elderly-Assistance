import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';

type ServiceRecord = { id: string; firstName: string; middleName?: string; lastName: string; service: string; details: string; date: string | null; status: string; validation: string | null; serviceDate: string | null; amount: number | string | null; category?: string; address?: string; addressSpecification?: string };
type Coordinates = { latitude: number; longitude: number };

const C = { bg: '#F2F5EF', card: '#FFFFFF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD', green: '#1F5C3E', dark: '#0F3323', pale: '#E5F2E9', amber: '#A8620B', amberPale: '#FCF4E2' };
const services = [
  { key: 'birthday_benefits', label: 'Birthday benefits', detail: 'Deliver approved milestone benefits to eligible seniors.', icon: 'gift-outline' },
  { key: 'physical_id', label: 'Senior citizen ID', detail: 'Deliver new and replacement ID requests for Pateros residents.', icon: 'card-outline' },
  { key: 'financial_assistance', label: 'Financial assistance', detail: 'Deliver approved medical or burial assistance.', icon: 'cash-outline' },
  { key: 'purchase_booklet', label: 'Purchase booklet', detail: 'Deliver booklets that support access to senior benefits.', icon: 'book-outline' },
  { key: 'osca_transfer', label: 'OSCA transfer', detail: 'Deliver completed OSCA membership transfer documents.', icon: 'swap-horizontal-outline' },
] as const;
const done = new Set(['released', 'delivered', 'confirmed', 'completed']);
const closed = new Set(['released', 'delivered', 'confirmed', 'completed', 'cancelled', 'canceled', 'rejected', 'ineligible', 'denied']);
const priorityCategories = new Set(['mobility limited', 'frail', 'bedridden', 'recovering from illness']);
const recordServiceByKey: Record<string, string> = {
  birthday_benefits: 'Birthday Benefits',
  physical_id: 'Physical ID',
  financial_assistance: 'Financial Assistance',
  purchase_booklet: 'Purchase Booklet',
  osca_transfer: 'OSCA Transfer',
};
const documentRouteByService: Record<string, string> = {
  'Physical ID': 'physical-id',
  'Financial Assistance': 'financial-assistance',
  'Purchase Booklet': 'purchase-booklet',
  'OSCA Transfer': 'osca-transfer',
};

function hasDeliveryLocation(record: ServiceRecord): boolean {
  return Boolean(record.address?.trim());
}

function buildDeliveryMapHtml(
  address: string,
  addressSpecification: string,
  staffLocation?: Coordinates | null,
  safeAreaTop = 0,
): string {
  const safeAddress = JSON.stringify(address.trim()).replace(/</g, '\\u003c');
  const safeSpecification = JSON.stringify(addressSpecification.trim()).replace(/</g, '\\u003c');
  const startLocation = JSON.stringify(staffLocation ? [staffLocation.latitude, staffLocation.longitude] : null);
  const navigationCardTop = Math.max(76, safeAreaTop + 68);
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>
html,body,#map{height:100%;width:100%;margin:0}#map{background:#e7eee8}.leaflet-control-attribution{font-size:9px}
.nav-card{position:absolute;z-index:1000;top:${navigationCardTop}px;left:12px;right:12px;display:flex;align-items:center;gap:12px;max-width:480px;margin:auto;padding:13px 15px;border-radius:16px;background:#fff;color:#15251c;font:600 14px system-ui;box-shadow:0 3px 14px #102b1d30}
.turn-icon{width:42px;height:42px;flex-shrink:0;display:grid;place-items:center;border-radius:12px;background:#1689ef;color:#fff;font-size:26px;font-weight:800}
.nav-copy{min-width:0}.nav-instruction{font-size:15px;font-weight:800}.nav-subtitle{margin-top:3px;color:#627369;font-size:11px;font-weight:500}
.staff-dot{width:32px;height:32px;border:4px solid #fff;border-radius:50%;display:grid;place-items:center;background:#1678e8;color:white;font:900 19px system-ui;box-shadow:0 2px 9px #0005}
.destination-pin{width:31px;height:31px;border:3px solid white;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#e84646;box-shadow:0 2px 9px #0005}.destination-pin:after{content:'';display:block;width:8px;height:8px;border-radius:50%;background:#fff;margin:8px}
.trip-card{position:absolute;z-index:1000;bottom:24px;left:12px;right:12px;max-width:480px;margin:auto;padding:15px 17px;border-radius:18px;background:#fff;color:#15251c;font:600 13px system-ui;box-shadow:0 3px 14px #102b1d30}
.trip-heading{font-size:12px;color:#607167;margin-bottom:10px}.trip-stats{display:flex;align-items:baseline;gap:7px}.trip-time{font-size:27px;font-weight:900;color:#1689ef}.trip-unit{font-size:12px;color:#607167}.trip-distance{margin-left:auto;font-size:14px;font-weight:800}.trip-address{margin-top:9px;padding-top:9px;border-top:1px solid #e8eee9;color:#33453a;font-size:12px;line-height:18px}.trip-note{margin-top:5px;color:#607167;font-size:11px}
.map-only-note{margin-top:8px;color:#607167;font-size:10px;line-height:14px}
.map-action{display:none;width:100%;margin-top:10px;border:0;border-radius:10px;padding:12px;font-size:13px;font-weight:800}
.adjust-location{background:#e8f2eb;color:#174c35}
.confirm-location{background:#1689ef;color:#fff}
.cancel-adjustment{background:#f1f4f1;color:#33453a}
</style></head><body><div id="map"></div>
<div class="nav-card"><div class="turn-icon" id="turnIcon">➤</div><div class="nav-copy"><div class="nav-instruction" id="instruction">Ready when you are</div><div class="nav-subtitle" id="navStatus">Press Start to locate this address and preview the route.</div></div></div>
<div class="trip-card"><div class="trip-heading" id="tripHeading">ROUTE PREVIEW</div><div class="trip-stats"><span class="trip-time" id="tripTime">--</span><span class="trip-unit">min</span><span class="trip-distance" id="tripDistance">-- km</span></div><div class="trip-address" id="tripAddress"></div><div class="map-only-note">Map pin adjustments affect directions only. The senior's registered address will not change.</div><button id="adjustLocation" class="map-action adjust-location" type="button">Adjust map location</button><button id="manualRoute" class="map-action confirm-location" type="button">Use this map location and recalculate route</button><button id="cancelAdjustment" class="map-action cancel-adjustment" type="button">Cancel adjustment</button></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>
const address=${safeAddress};const addressSpecification=${safeSpecification};const startLocation=${startLocation};
const defaultCenter=[14.5448,121.0727];const map=L.map('map',{zoomControl:false}).setView(startLocation||defaultCenter,startLocation?16:14);L.control.zoom({position:'bottomright'}).addTo(map);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
const instruction=document.getElementById('instruction'),navStatus=document.getElementById('navStatus'),tripHeading=document.getElementById('tripHeading'),tripTime=document.getElementById('tripTime'),tripDistance=document.getElementById('tripDistance'),tripAddress=document.getElementById('tripAddress'),adjustLocation=document.getElementById('adjustLocation'),manualRoute=document.getElementById('manualRoute'),cancelAdjustment=document.getElementById('cancelAdjustment');
tripAddress.textContent=address;
if(addressSpecification){const note=document.createElement('div');note.className='trip-note';note.textContent='Place note: '+addressSpecification;tripAddress.appendChild(note);}
let destination=null,originMarker=null,destinationMarker=null,routeCasing=null,routeLayer=null;
function setStatus(title,message){instruction.textContent=title;navStatus.textContent=message;}
function showDestination(point,draggable=false){destination=Array.isArray(point)?point:[point.lat,point.lng];if(destinationMarker)map.removeLayer(destinationMarker);destinationMarker=L.marker(destination,{icon:L.divIcon({className:'',html:'<div class="destination-pin"></div>',iconSize:[31,37],iconAnchor:[15,35]}),draggable}).addTo(map).bindPopup('Map result — verify against the saved address');if(draggable)destinationMarker.on('dragend',()=>{const point=destinationMarker.getLatLng();destination=[point.lat,point.lng];manualRoute.style.display='block';setStatus('Confirm delivery point','Check the pin against the saved address, then recalculate the route.');});}
function nextInstruction(route){const steps=route.legs&&route.legs[0]&&route.legs[0].steps||[];const step=steps.find(item=>item.distance>0)||steps[0];if(!step)return['Continue along the route','➤'];const maneuver=step.maneuver||{};const type=maneuver.type||'continue';const modifier=maneuver.modifier?(' '+maneuver.modifier):'';const road=step.name?' onto '+step.name:'';let icon='➤';if(modifier.includes('left'))icon='↰';else if(modifier.includes('right'))icon='↱';else if(type==='arrive')icon='⚑';return[(type==='depart'?'Head':type==='arrive'?'Arrive':type.replace(/_/g,' ')+modifier)+road,icon];}
async function findDestination(){const query=[address.trim(),'Pateros, Metro Manila, Philippines'].filter(Boolean).join(', ');if(!address.trim())throw new Error('Add a complete beneficiary address before requesting directions.');const params=new URLSearchParams({format:'jsonv2',limit:'5',countrycodes:'ph',viewbox:'121.040,14.570,121.100,14.520',bounded:'1',q:query});const response=await fetch('https://nominatim.openstreetmap.org/search?'+params.toString(),{headers:{'Accept-Language':'en'}});if(!response.ok)throw new Error('The address lookup service is unavailable. Check your connection and try again.');const results=await response.json();for(const result of results){const lat=Number(result.lat),lon=Number(result.lon);if(Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=14.52&&lat<=14.57&&lon>=121.04&&lon<=121.10)return[lat,lon];}return null;}
let manualSelectionEnabled=false,previousDestination=null;function beginAdjustment(){previousDestination=destination?[...destination]:null;manualSelectionEnabled=true;adjustLocation.style.display='none';manualRoute.style.display='none';cancelAdjustment.style.display='block';if(destination)showDestination(destination,true);setStatus('Adjust map location','Drag the pin or tap the correct location, then confirm the new route.');}
function cancelMapAdjustment(){manualSelectionEnabled=false;manualRoute.style.display='none';cancelAdjustment.style.display='none';adjustLocation.style.display='block';if(previousDestination){showDestination(previousDestination);setStatus('Route preview','The original map location is still selected.');}else{if(destinationMarker)map.removeLayer(destinationMarker);destinationMarker=null;destination=null;setStatus('No exact map match','Select Adjust map location to place a pin manually.');}previousDestination=null;}
async function routeFrom(start){if(!destination)return;if(originMarker)map.removeLayer(originMarker);if(routeCasing)map.removeLayer(routeCasing);if(routeLayer)map.removeLayer(routeLayer);originMarker=L.marker(start,{icon:L.divIcon({className:'',html:'<div class="staff-dot">➤</div>',iconSize:[32,32],iconAnchor:[16,16]})}).addTo(map).bindPopup('Your current location');const url='https://router.project-osrm.org/route/v1/driving/'+start[1]+','+start[0]+';'+destination[1]+','+destination[0]+'?overview=full&geometries=geojson&steps=true';const response=await fetch(url);if(!response.ok)throw new Error('The routing service is unavailable. Check your connection and try again.');const data=await response.json();if(!data.routes||!data.routes.length)throw new Error('No driving route was found for this address.');const route=data.routes[0];routeCasing=L.geoJSON(route.geometry,{style:{color:'#fff',weight:15,opacity:.96,lineCap:'round',lineJoin:'round'}}).addTo(map);routeLayer=L.geoJSON(route.geometry,{style:{color:'#1689ef',weight:9,opacity:1,lineCap:'round',lineJoin:'round'}}).addTo(map);map.fitBounds(routeLayer.getBounds(),{paddingTopLeft:[32,92],paddingBottomRight:[32,138]});const stats=nextInstruction(route);document.getElementById('turnIcon').textContent=stats[1];setStatus(stats[0],'Follow the route and verify the destination pin against the saved address');const km=(route.distance/1000).toFixed(1);const mins=Math.max(1,Math.round(route.duration/60));tripHeading.textContent='ROUTE PREVIEW';tripTime.textContent=String(mins);tripDistance.textContent=km+' km';adjustLocation.style.display='block';cancelAdjustment.style.display='none';previousDestination=null;}
adjustLocation.addEventListener('click',beginAdjustment);
cancelAdjustment.addEventListener('click',cancelMapAdjustment);
map.on('click',event=>{if(!manualSelectionEnabled)return;showDestination(event.latlng,true);manualRoute.style.display='block';cancelAdjustment.style.display='block';setStatus('Confirm delivery point','Check the pin against the saved address, then recalculate the route.');});
manualRoute.addEventListener('click',async()=>{if(!destination)return;manualSelectionEnabled=false;manualRoute.style.display='none';cancelAdjustment.style.display='none';adjustLocation.style.display='block';try{setStatus('Building route','Calculating the route to the selected map point…');await routeFrom(startLocation);}catch(error){tripHeading.textContent='ROUTE UNAVAILABLE';setStatus('Could not build route',error instanceof Error?error.message:'Check the selected point and connection.');}});
async function startNavigation(){if(!startLocation){setStatus('Location required','Press Start after allowing location access.');return;}try{tripHeading.textContent='FINDING ADDRESS';tripTime.textContent='--';tripDistance.textContent='-- km';setStatus('Finding destination','Looking up the beneficiary address…');const point=await findDestination();if(point){showDestination(point);setStatus('Building route','Calculating the route from your current location…');await routeFrom(startLocation);return;}tripHeading.textContent='PIN DELIVERY LOCATION';map.setView(defaultCenter,15);beginAdjustment();}catch(error){tripHeading.textContent='ROUTE UNAVAILABLE';setStatus('Could not build route',error instanceof Error?error.message:'Check the address and connection.');adjustLocation.style.display='block';if(destination)map.setView(destination,16);}}
if(startLocation)void startNavigation();
else if(!address.trim())setStatus('Address needed','Add a complete beneficiary address to preview a route.');
else setStatus('Ready when you are','Press Start to locate this address and preview the route.');
window.addEventListener('resize',()=>map.invalidateSize());
</script></body></html>`;
}

export default function AdminServiceDelivery() {
  const { user } = useAuth();
  const token = user?.token;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [records, setRecords] = useState<ServiceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedService, setSelectedService] = useState<string | null>(null);
  const [serviceDropdownOpen, setServiceDropdownOpen] = useState(false);
  const [completedOpen, setCompletedOpen] = useState(false);
  const [selectedApplication, setSelectedApplication] = useState<ServiceRecord | null>(null);
  const [updating, setUpdating] = useState(false);
  const [releaseError, setReleaseError] = useState('');
  const [staffLocation, setStaffLocation] = useState<Coordinates | null>(null);
  const [mapDetailsCollapsed, setMapDetailsCollapsed] = useState(false);
  const [startingNavigation, setStartingNavigation] = useState(false);
  const [navigationError, setNavigationError] = useState('');
  const sheetPanResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 8,
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dy > 35) setMapDetailsCollapsed(true);
      if (gesture.dy < -35) setMapDetailsCollapsed(false);
    },
  }), []);

  const load = useCallback(async () => {
    if (!token) { setLoading(false); setError('Sign in again to view service delivery.'); return; }
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/service-records`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not load service delivery data.');
      setRecords(Array.isArray(data.records) ? data.records : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load service delivery data.');
    } finally { setLoading(false); }
  }, [token]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const statusOf = (row: ServiceRecord) => String(row.status || '').trim().toLowerCase();
  const validationOf = (row: ServiceRecord) => String(row.validation || '').trim().toLowerCase();
  const isOpen = (row: ServiceRecord) => !closed.has(statusOf(row)) && !closed.has(validationOf(row));
  const deliveryRecords = records.filter(row => Object.values(recordServiceByKey).includes(row.service));
  const countPending = deliveryRecords.filter(isOpen).length;
  const countDone = deliveryRecords.filter(row => done.has(statusOf(row))).length;
  const completedRecords = deliveryRecords
    .filter(row => done.has(statusOf(row)))
    .sort((a, b) => String(b.serviceDate || b.date || '').localeCompare(String(a.serviceDate || a.date || '')));
  const selected = services.find(service => service.key === selectedService);
  const selectedRecords = selected ? deliveryRecords.filter(row => row.service === recordServiceByKey[selected.key] && isOpen(row))
    .sort((a, b) => Number(priorityCategories.has(String(b.category || '').trim().toLowerCase())) - Number(priorityCategories.has(String(a.category || '').trim().toLowerCase())) || String(b.date || '').localeCompare(String(a.date || ''))) : [];
  const pendingServices = services.filter(service => deliveryRecords.some(row => row.service === recordServiceByKey[service.key] && isOpen(row)));
  const deliveryMapHtml = useMemo(
    () => buildDeliveryMapHtml(
      selectedApplication?.address?.trim() || '',
      selectedApplication?.addressSpecification || '',
      staffLocation,
      insets.top,
    ),
    [selectedApplication?.address, selectedApplication?.addressSpecification, staffLocation, insets.top],
  );
  const canRelease = (record: ServiceRecord) => record.service === 'Birthday Benefits'
    ? statusOf(record) === 'approved' && Number(record.amount) > 0
    : ['Physical ID', 'Financial Assistance', 'Purchase Booklet', 'OSCA Transfer'].includes(record.service)
      && statusOf(record) === 'ready for pickup';
  const releaseGuidance = (record: ServiceRecord) => {
    if (!hasDeliveryLocation(record)) return 'A registered delivery address is needed before this service can be released from the map.';
    if (record.service === 'Birthday Benefits') {
      if (statusOf(record) !== 'approved') return 'Approve this benefit in Birthday Benefits before releasing it.';
      if (!(Number(record.amount) > 0)) return 'Add an approved benefit amount before releasing it.';
      return '';
    }
    return statusOf(record) === 'ready for pickup'
      ? ''
      : 'Complete the review and set this request to Ready for pickup before delivery.';
  };
  const releaseApplication = async () => {
    if (!selectedApplication || !canRelease(selectedApplication)) return;
    if (!user?.token) {
      setReleaseError('Sign in again before updating a service record.');
      return;
    }
    setUpdating(true);
    setReleaseError('');
    try {
      const isBirthdayBenefit = selectedApplication.service === 'Birthday Benefits';
      const serviceRoute = documentRouteByService[selectedApplication.service];
      if (!isBirthdayBenefit && !serviceRoute) throw new Error('This service cannot be released from the delivery map.');
      const applicationId = selectedApplication.id.slice(selectedApplication.id.indexOf(':') + 1);
      const response = await fetch(
        isBirthdayBenefit
          ? `${API_BASE_URL}/api/benefit-applications/admin/${applicationId}`
          : `${API_BASE_URL}/api/${serviceRoute}/admin/${applicationId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
          body: JSON.stringify(isBirthdayBenefit
            ? { benefit_status: 'Released' }
            : { status: 'Released', note: 'Delivered via OSCA service delivery map.' }),
        },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not update this service record.');
      setSelectedApplication(null);
      setSelectedService(null);
      setCompletedOpen(true);
      await load();
    } catch (e) {
      setReleaseError(e instanceof Error ? e.message : 'Could not update this service record.');
    } finally {
      setUpdating(false);
    }
  };
  const startNavigation = async () => {
    if (Platform.OS === 'web') return;
    setNavigationError('');
    setStartingNavigation(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        const message = permission.canAskAgain
          ? 'Allow location access to start directions to this beneficiary.'
          : 'Enable location permission for AUREA in your device settings, then try again.';
        setNavigationError(message);
        Alert.alert('Location permission required', message);
        return;
      }
      if (!(await Location.hasServicesEnabledAsync())) {
        const message = 'Turn on your device location services and try again.';
        setNavigationError(message);
        Alert.alert('Location is turned off', message);
        return;
      }
      const currentPosition = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        mayShowUserSettingsDialog: true,
      });
      const { latitude, longitude } = currentPosition.coords;
      if (
        !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
      ) {
        throw new Error('Your current location could not be determined. Check that location services are enabled and try again.');
      }
      setStaffLocation({ latitude, longitude });
      setMapDetailsCollapsed(true);
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Could not get your location. Check your device settings and try again.';
      setNavigationError(message);
      Alert.alert('Unable to start navigation', message);
    } finally {
      setStartingNavigation(false);
    }
  };
  const closeNavigation = () => {
    setSelectedApplication(null);
    setStaffLocation(null);
    setMapDetailsCollapsed(false);
    setNavigationError('');
  };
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
          <Text style={s.subtitle}>Find seniors awaiting delivery, navigate to their registered address, and record completed releases.</Text>
        </View>
        <View style={s.servicePicker}>
          <Pressable
            onPress={() => setServiceDropdownOpen(open => !open)}
            style={[s.searchBox, serviceDropdownOpen && s.searchBoxOpen]}
            accessibilityRole="button"
            accessibilityLabel={selected ? `Service: ${selected.label}` : 'Which Service?'}
            accessibilityState={{ expanded: serviceDropdownOpen }}
          >
            <Ionicons name={selected?.icon || 'search'} size={22} color={C.green} />
            <Text style={[s.searchLabel, !selected && s.searchPlaceholder]}>{selected?.label || 'Which Service?'}</Text>
            <Ionicons name={serviceDropdownOpen ? 'chevron-up' : 'chevron-down'} size={20} color={C.muted} />
          </Pressable>
          {serviceDropdownOpen && <View style={s.serviceDropdown}>
            <Text style={s.dropdownHeading}>Pending services and benefits</Text>
            {loading ? <Text style={s.dropdownMessage}>Loading pending services…</Text>
              : error ? <Text style={s.dropdownMessage}>{error}</Text>
              : pendingServices.length ? pendingServices.map(service => {
                const count = deliveryRecords.filter(row => row.service === recordServiceByKey[service.key] && isOpen(row)).length;
                const active = selectedService === service.key;
                return <Pressable
                  key={service.key}
                  onPress={() => {
                    setSelectedService(service.key);
                    setServiceDropdownOpen(false);
                  }}
                  style={({ pressed }) => [s.dropdownOption, active && s.dropdownOptionActive, pressed && s.dropdownOptionPressed]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <View style={s.dropdownServiceIcon}><Ionicons name={service.icon as any} size={19} color={C.green} /></View>
                  <Text style={s.dropdownServiceName}>{service.label}</Text>
                  <Text style={s.dropdownCount}>{count}</Text>
                </Pressable>;
              }) : <Text style={s.dropdownMessage}>No pending services or benefits.</Text>}
          </View>}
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
              <Pressable onPress={() => { setSelectedService(null); setServiceDropdownOpen(true); }} style={s.backToServices} accessibilityRole="button"><Ionicons name="arrow-back" size={17} color={C.green} /><Text style={s.backText}>All services</Text></Pressable>
              <View style={s.sectionHeading}><View><Text style={s.sectionTitle}>{selected.label}</Text><Text style={s.muted}>Pending and unreleased requests, with priority needs shown first.</Text></View><Text style={s.resultCount}>{selectedRecords.length} to follow up</Text></View>
            </View>
            {selectedRecords.length ? <View style={s.queueList}>{selectedRecords.map((record) => {
              const category = String(record.category || 'Not Specified').trim() || 'Not Specified';
              const priority = priorityCategories.has(category.toLowerCase());
              const name = [record.firstName, record.middleName, record.lastName].filter(Boolean).join(' ') || 'Senior citizen';
              return <Pressable key={record.id} onPress={() => { setSelectedApplication(record); setStaffLocation(null); setMapDetailsCollapsed(false); setNavigationError(''); }} style={({ pressed }) => [s.requestCard, priority && s.priorityCard, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`View ${name}'s ${selected.label} application`}>
                <View style={s.requestIdentity}><View style={[s.avatar, priority && s.priorityAvatar]}><Ionicons name="person" size={19} color={priority ? '#8A4B08' : C.green} /></View><View style={{ flex: 1 }}><Text style={s.requestName}>{name}</Text><Text style={s.requestDetail}>{record.details || selected.label}</Text></View><View style={s.statusPill}><Text style={s.statusText}>{record.status || 'Pending'}</Text></View></View>
                <View style={s.requestMeta}><View style={[s.categoryPill, priority && s.categoryPriority]}><Ionicons name={priority ? 'alert-circle' : 'person-circle-outline'} size={14} color={priority ? '#8A4B08' : C.green} /><Text style={[s.categoryText, priority && s.categoryPriorityText]}>{category}</Text>{priority && <Text style={s.priorityLabel}>PRIORITY</Text>}</View><Text style={s.requestDate}>{record.date ? new Date(record.date).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Date unavailable'}</Text></View>
                <View style={s.addressRow}><Ionicons name="location-outline" size={16} color={C.muted} /><Text style={s.addressText}>{record.address?.trim() || 'Address unavailable'}</Text></View>
                {!!record.addressSpecification?.trim() && <Text style={s.muted}>User-provided place note: {record.addressSpecification}</Text>}
                <View style={s.cardTapHint}><Text style={s.cardTapHintText}>View application and directions</Text><Ionicons name="chevron-forward" size={17} color={C.green} /></View>
              </Pressable>;
            })}</View> : <View style={s.empty}><Ionicons name="checkmark-circle-outline" size={28} color={C.green} /><Text style={s.cardTitle}>No pending or unreleased requests</Text><Text style={s.muted}>All requests for this service are completed, or the queue is clear.</Text></View>}
          </> : <>
          <View style={s.sectionHeading}><View><Text style={s.sectionTitle}>Pending deliveries</Text><Text style={s.muted}>Choose a service above to view its beneficiaries and addresses.</Text></View><Text style={s.resultCount}>{pendingServices.length} services</Text></View>
          {!pendingServices.length && <View style={s.empty}><Ionicons name="checkmark-circle-outline" size={27} color={C.green} /><Text style={s.cardTitle}>No pending deliveries</Text><Text style={s.muted}>There are no unreleased requests ready for service delivery.</Text></View>}
          </>}
          <View style={s.completedSection}>
            <Pressable
              onPress={() => setCompletedOpen(open => !open)}
              style={s.completedHeader}
              accessibilityRole="button"
              accessibilityState={{ expanded: completedOpen }}
            >
              <View style={s.completedHeading}>
                <View style={s.completedHeadingIcon}><Ionicons name="checkmark-done" size={18} color={C.green} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.sectionTitle}>Completed deliveries</Text>
                  <Text style={s.muted}>Released services recorded for beneficiaries.</Text>
                </View>
                <Text style={s.resultCount}>{completedRecords.length}</Text>
                <Ionicons name={completedOpen ? 'chevron-up' : 'chevron-down'} size={19} color={C.green} />
              </View>
            </Pressable>
            {completedOpen && (completedRecords.length ? (
              <View style={s.queueList}>
                {completedRecords.map(record => {
                  const name = [record.firstName, record.middleName, record.lastName].filter(Boolean).join(' ') || 'Senior citizen';
                  return (
                    <View key={record.id} style={[s.requestCard, s.completedCard]}>
                      <View style={s.requestIdentity}>
                        <View style={[s.avatar, s.completedAvatar]}><Ionicons name="checkmark" size={19} color={C.green} /></View>
                        <View style={{ flex: 1 }}>
                          <Text style={s.requestName}>{name}</Text>
                          <Text style={s.requestDetail}>{record.service} · {record.details || record.service}</Text>
                        </View>
                        <View style={s.completedStatus}><Text style={s.completedStatusText}>{record.status}</Text></View>
                      </View>
                      <View style={s.addressRow}>
                        <Ionicons name="location-outline" size={16} color={C.muted} />
                        <Text style={s.addressText}>{record.address?.trim() || 'Address unavailable'}</Text>
                      </View>
                      <Text style={s.requestDate}>
                        {record.serviceDate || record.date
                          ? new Date(record.serviceDate || record.date || '').toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })
                          : 'Date unavailable'}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={s.empty}><Text style={s.muted}>No services have been marked delivered or released yet.</Text></View>
            ))}
          </View>
        </>}
      </ScrollView>
      <Modal visible={!!selectedApplication} transparent={false} animationType="slide" onRequestClose={closeNavigation}>
        <View style={s.mapScreen}>
          <View style={s.mapCanvas}>
            {Platform.OS === 'web' ? (
              <View style={s.noMap}><Ionicons name="phone-portrait-outline" size={38} color={C.green} /><Text style={s.cardTitle}>Navigation is phone-only</Text><Text style={s.muted}>Open this service delivery request in the AUREA mobile app to start directions.</Text></View>
            ) : selectedApplication && hasDeliveryLocation(selectedApplication) ? (
              <WebView source={{ html: deliveryMapHtml }} style={s.webMap} originWhitelist={['*']} javaScriptEnabled domStorageEnabled />
            ) : (
              <View style={s.noMap}><Ionicons name="location-outline" size={38} color={C.muted} /><Text style={s.cardTitle}>Address unavailable</Text><Text style={s.muted}>This application does not have a saved address to map.</Text></View>
            )}
            <View style={[s.mapTopBar, { top: Math.max(insets.top, 10) + 10 }]}>
              <Pressable onPress={closeNavigation} style={s.roundButton} accessibilityRole="button" accessibilityLabel="Back to service applications"><Ionicons name="arrow-back" size={21} color="#FFFFFF" /></Pressable>
              <View style={s.mapBrand}><Ionicons name="navigate" size={15} color="#FFFFFF" /><Text style={s.mapBrandText}>AUREA DIRECTIONS</Text></View>
            </View>
          </View>
          <View style={[s.mapSheet, mapDetailsCollapsed && s.mapSheetCollapsed]}>
            <View style={s.sheetTopRow}>
              <View {...sheetPanResponder.panHandlers} style={s.sheetDragArea}>
                <View style={s.sheetHandle} />
                <Text style={s.sheetDragHint}>{mapDetailsCollapsed ? 'Swipe up to show details' : 'Swipe down to hide details'}</Text>
              </View>
              <Pressable
                onPress={() => setMapDetailsCollapsed(collapsed => !collapsed)}
                style={s.sheetToggle}
                accessibilityRole="button"
                accessibilityLabel={mapDetailsCollapsed ? 'Show delivery details' : 'Hide delivery details'}
                accessibilityState={{ expanded: !mapDetailsCollapsed }}
              >
                <Ionicons name={mapDetailsCollapsed ? 'chevron-up' : 'chevron-down'} size={22} color={C.green} />
              </Pressable>
            </View>
            {mapDetailsCollapsed ? (
              <View style={s.collapsedSummary}>
                <Text style={s.collapsedName} numberOfLines={1}>
                  {[selectedApplication?.firstName, selectedApplication?.middleName, selectedApplication?.lastName].filter(Boolean).join(' ') || 'Senior citizen'}
                </Text>
                <Text style={s.collapsedStatus} numberOfLines={1}>
                  {selectedApplication?.details || selected?.label || 'Service application'} · {selectedApplication?.status || 'Pending'}
                </Text>
              </View>
            ) : (
              <ScrollView
                style={s.mapSheetScroll}
                contentContainerStyle={[s.mapSheetContent, { paddingBottom: Math.max(insets.bottom, 24) }]}
                showsVerticalScrollIndicator
                keyboardShouldPersistTaps="handled"
              >
                <Text style={s.modalTitle}>{selectedApplication ? [selectedApplication.firstName, selectedApplication.middleName, selectedApplication.lastName].filter(Boolean).join(' ') || 'Senior citizen' : ''}</Text>
                <Text style={s.muted}>{selectedApplication?.details || selected?.label || 'Service application'} · {selectedApplication?.status || 'Pending'}</Text>
                <View style={s.sheetMeta}>
                  <View style={[s.modalCategory, selectedApplication && priorityCategories.has(String(selectedApplication.category || '').trim().toLowerCase()) && s.categoryPriority]}><Ionicons name="person-circle-outline" size={17} color={C.green} /><Text style={s.categoryText}>{selectedApplication?.category || 'Not Specified'}</Text>{selectedApplication && priorityCategories.has(String(selectedApplication.category || '').trim().toLowerCase()) && <Text style={s.priorityLabel}>PRIORITY</Text>}</View>
                  <Text style={s.sheetHint}>Route starts at your current location</Text>
                </View>
                <View style={s.addressPanel}><Ionicons name="location" size={20} color={C.green} /><View style={{ flex: 1 }}><Text style={s.addressHeading}>Delivery address</Text><Text style={s.modalAddress}>{selectedApplication?.address?.trim() || 'Address unavailable'}</Text>{!!selectedApplication?.addressSpecification?.trim() && <Text style={s.muted}>User-provided place note: {selectedApplication.addressSpecification}</Text>}</View></View>
                {Platform.OS === 'web' ? (
                  <Text style={s.webNavigationNotice}>Use the AUREA mobile app to navigate to this address.</Text>
                ) : (
                  <>
                    <Pressable
                      onPress={() => void startNavigation()}
                      disabled={startingNavigation || !selectedApplication || !hasDeliveryLocation(selectedApplication)}
                      accessibilityRole="button"
                      accessibilityLabel={staffLocation ? 'Refresh current location and route' : 'Start navigation using current location'}
                      style={({ pressed }) => [s.startButton, (startingNavigation || !selectedApplication || !hasDeliveryLocation(selectedApplication)) && s.releaseButtonDisabled, pressed && s.pressed]}
                    >
                      {startingNavigation ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name={staffLocation ? 'refresh' : 'navigate'} size={20} color="#FFFFFF" />}
                      <Text style={s.releaseButtonText}>{startingNavigation ? 'Getting your location…' : staffLocation ? 'Refresh location' : 'Start'}</Text>
                    </Pressable>
                    <Text style={s.locationPrivacy}>Your location is used for directions and is not saved by AUREA. Route requests use public mapping services.</Text>
                    {!!navigationError && <Text style={s.releaseHint}>{navigationError}</Text>}
                  </>
                )}
                {selectedApplication && (!canRelease(selectedApplication) || !hasDeliveryLocation(selectedApplication)) && <Text style={s.releaseHint}>{releaseGuidance(selectedApplication)}</Text>}
                {!!releaseError && <Text style={s.releaseError}>{releaseError}</Text>}
                {selectedApplication && <Pressable
                  onPress={() => void releaseApplication()}
                  disabled={updating || !canRelease(selectedApplication) || !hasDeliveryLocation(selectedApplication)}
                  accessibilityRole="button"
                  accessibilityLabel="Mark service as released"
                  style={({ pressed }) => [s.releaseButton, (updating || !canRelease(selectedApplication) || !hasDeliveryLocation(selectedApplication)) && s.releaseButtonDisabled, pressed && s.pressed]}
                >
                  {updating ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name="checkmark-circle-outline" size={20} color="#FFFFFF" />}
                  <Text style={s.releaseButtonText}>{updating ? 'Updating service record…' : 'Mark as Delivered / Released'}</Text>
                </Pressable>}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  hero: { backgroundColor: C.dark, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 26, gap: 20, overflow: 'visible', zIndex: 5, elevation: 5 },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  heroBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 12, paddingVertical: 8 }, heroBadgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  heroCopy: { maxWidth: 650, gap: 5 }, eyebrow: { color: '#8BD5A9', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: '#FFFFFF', fontSize: 29, fontWeight: '800' }, subtitle: { color: '#C9DDD0', fontSize: 14, marginTop: 2, lineHeight: 21 },
  servicePicker: { position: 'relative', maxWidth: 850, width: '100%', alignSelf: 'center', zIndex: 10, elevation: 10 },
  searchBox: { minHeight: 68, borderRadius: 18, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, width: '100%' },
  searchBoxOpen: { borderBottomLeftRadius: 10, borderBottomRightRadius: 10 },
  searchLabel: { flex: 1, color: C.ink, fontSize: 18, fontWeight: '700', paddingVertical: 12 },
  searchPlaceholder: { color: '#718078' },
  serviceDropdown: { position: 'absolute', top: 76, left: 0, right: 0, backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 8, maxHeight: 330, elevation: 12, shadowColor: '#13201A', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } },
  dropdownHeading: { color: C.muted, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6, paddingHorizontal: 10, paddingVertical: 8 },
  dropdownMessage: { color: C.muted, fontSize: 13, paddingHorizontal: 10, paddingVertical: 14 },
  dropdownOption: { minHeight: 48, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10 },
  dropdownOptionActive: { backgroundColor: C.pale },
  dropdownOptionPressed: { opacity: 0.7 },
  dropdownServiceIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  dropdownServiceName: { flex: 1, color: C.ink, fontSize: 14, fontWeight: '700' },
  dropdownCount: { minWidth: 28, textAlign: 'center', color: C.green, fontSize: 12, fontWeight: '800', backgroundColor: C.pale, borderRadius: 14, paddingHorizontal: 7, paddingVertical: 4, overflow: 'hidden' },
  content: { padding: 20, gap: 16, maxWidth: 1100, width: '100%', alignSelf: 'center', paddingBottom: 40 },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  summary: { flex: 1, minWidth: 220, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 18, gap: 4 },
  summaryLabel: { color: C.muted, fontSize: 13 }, summaryValue: { color: C.ink, fontSize: 28, fontWeight: '800' }, muted: { color: C.muted, fontSize: 13, lineHeight: 19 },
  cardTitle: { color: C.ink, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, sectionTitle: { color: C.ink, fontSize: 21, fontWeight: '800' }, resultCount: { color: C.green, fontSize: 12, fontWeight: '800', backgroundColor: C.pale, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 20, overflow: 'hidden' },
  empty: { width: '100%', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 10, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.line },
  queueHeading: { gap: 12 }, backToServices: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingVertical: 5 }, backText: { color: C.green, fontSize: 13, fontWeight: '800' },
  completedSection: { gap: 12 },
  completedHeader: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 15, padding: 12 },
  completedHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  completedHeadingIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  completedCard: { borderColor: '#B8DCC4' },
  completedAvatar: { backgroundColor: '#DDF1E4' },
  completedStatus: { backgroundColor: '#DDF1E4', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  completedStatusText: { color: C.green, fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
  queueList: { gap: 10 }, requestCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 15, padding: 15, gap: 12 }, priorityCard: { borderColor: '#E6B969', backgroundColor: '#FFFCF5' },
  requestIdentity: { flexDirection: 'row', alignItems: 'center', gap: 11 }, avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' }, priorityAvatar: { backgroundColor: '#FCEFD6' }, requestName: { color: C.ink, fontSize: 15, fontWeight: '800' }, requestDetail: { color: C.muted, fontSize: 12, marginTop: 3 },
  statusPill: { backgroundColor: C.amberPale, borderRadius: 20, paddingVertical: 5, paddingHorizontal: 9 }, statusText: { color: C.amber, fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
  requestMeta: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }, categoryPill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: C.pale }, categoryPriority: { backgroundColor: '#FCEFD6' }, categoryText: { color: C.green, fontSize: 11, fontWeight: '800' }, categoryPriorityText: { color: '#8A4B08' }, priorityLabel: { color: '#8A4B08', fontSize: 9, fontWeight: '900', marginLeft: 3 }, requestDate: { color: C.muted, fontSize: 11 },
  addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 }, addressText: { flex: 1, color: C.muted, fontSize: 12, lineHeight: 18 },
  cardTapHint: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 9, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, cardTapHintText: { color: C.green, fontSize: 11, fontWeight: '800' },
  mapScreen: { flex: 1, backgroundColor: '#E7EEE8' }, mapCanvas: { flex: 1, minHeight: 220, position: 'relative' }, webMap: { flex: 1, backgroundColor: '#E7EEE8' }, mapTopBar: { position: 'absolute', left: 18, right: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', zIndex: 2, elevation: 2 }, mapBrand: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 22, backgroundColor: C.dark, paddingHorizontal: 14, paddingVertical: 11 }, mapBrandText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900', letterSpacing: 0.5 }, noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  mapSheet: { maxHeight: '65%', flexGrow: 0, flexShrink: 1, backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, marginTop: -20, elevation: 12, shadowColor: '#13201A', shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: -3 } },
  mapSheetCollapsed: { height: 112, maxHeight: 112, flexShrink: 0 },
  sheetTopRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#F0F3EF' },
  sheetDragArea: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 4 },
  sheetHandle: { width: 48, height: 5, borderRadius: 3, backgroundColor: '#CDD7CF' },
  sheetDragHint: { color: C.muted, fontSize: 10, fontWeight: '700' },
  sheetToggle: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.pale },
  collapsedSummary: { paddingHorizontal: 22, paddingTop: 9, paddingBottom: 10, gap: 3 },
  collapsedName: { color: C.ink, fontSize: 15, fontWeight: '800' },
  collapsedStatus: { color: C.muted, fontSize: 11, fontWeight: '600' },
  mapSheetScroll: { flexShrink: 1 },
  mapSheetContent: { paddingHorizontal: 22, paddingTop: 10, gap: 10 },
  modalTitle: { color: C.ink, fontSize: 21, fontWeight: '800' }, modalCategory: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 20, backgroundColor: C.pale, paddingHorizontal: 10, paddingVertical: 7 }, sheetMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }, sheetHint: { color: C.green, fontSize: 11, fontWeight: '700' }, addressPanel: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#F7FAF6', borderWidth: 1, borderColor: C.line, borderRadius: 13, padding: 13 }, addressHeading: { color: C.ink, fontSize: 12, fontWeight: '800', marginBottom: 3 }, modalAddress: { color: C.muted, fontSize: 13, lineHeight: 19 },
  releaseHint: { color: C.amber, backgroundColor: C.amberPale, borderRadius: 10, padding: 11, fontSize: 12, lineHeight: 18 },
  releaseError: { color: '#B42318', fontSize: 12, lineHeight: 18 },
  startButton: { minHeight: 48, borderRadius: 12, backgroundColor: C.dark, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  locationPrivacy: { color: C.muted, fontSize: 10, lineHeight: 14, textAlign: 'center' },
  webNavigationNotice: { color: C.muted, fontSize: 12, lineHeight: 18, textAlign: 'center', paddingHorizontal: 12 },
  releaseButton: { minHeight: 48, borderRadius: 12, backgroundColor: C.green, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  releaseButtonDisabled: { opacity: 0.48 },
  releaseButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  pressed: { opacity: 0.78 },
  state: { minHeight: 260, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 24 },
  retry: { backgroundColor: C.green, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18 }, retryText: { color: '#FFFFFF', fontWeight: '700' },
});

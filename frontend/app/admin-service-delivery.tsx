import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';

type ServiceRecord = { id: string; firstName: string; middleName?: string; lastName: string; service: string; details: string; date: string | null; status: string; validation: string | null; serviceDate: string | null; amount: number | string | null; category?: string; address?: string; addressSpecification?: string };
type Coordinates = { latitude: number; longitude: number };

const C = {
  bg: '#F2F5EF', card: '#FFFFFF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD',
  green: '#1F5C3E', dark: '#0F3323', pale: '#E5F2E9', amber: '#A8620B', amberPale: '#FCF4E2',
  gold: '#F2C879', goldDeep: '#8A4B08', goldPale: '#FCEFD6', soft: '#F7FAF6',
};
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

const fullName = (record?: ServiceRecord | null) =>
  record ? [record.firstName, record.middleName, record.lastName].filter(Boolean).join(' ') || 'Senior citizen' : '';
const initialsOf = (record?: ServiceRecord | null) =>
  [record?.firstName, record?.lastName].filter(Boolean).map(part => String(part)[0]?.toUpperCase()).join('') || '?';
const isPriority = (record?: ServiceRecord | null) => priorityCategories.has(String(record?.category || '').trim().toLowerCase());
const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Date unavailable';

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
.nav-card{position:absolute;z-index:1000;top:${navigationCardTop}px;left:12px;right:auto;width:calc(100% - 24px);max-width:190px;display:flex;align-items:center;gap:8px;margin:0;padding:9px 10px;border-radius:14px;background:#fff;color:#15251c;font:600 12px system-ui;box-shadow:0 3px 14px #102b1d30}
.turn-icon{width:32px;height:32px;flex-shrink:0;display:grid;place-items:center;border-radius:10px;background:#1689ef;color:#fff;font-size:20px;font-weight:800}
.nav-copy{min-width:0}.nav-instruction{font-size:12px;line-height:15px;font-weight:800}.nav-subtitle{margin-top:3px;color:#627369;font-size:9px;line-height:12px;font-weight:500}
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
function showDestination(point,draggable=false,matchType='address'){destination=Array.isArray(point)?point:[point.lat,point.lng];if(destinationMarker)map.removeLayer(destinationMarker);const label=matchType==='street'?'Approximate street/subdivision match — verify against the saved address':'Map result — verify against the saved address';destinationMarker=L.marker(destination,{icon:L.divIcon({className:'',html:'<div class="destination-pin"></div>',iconSize:[31,37],iconAnchor:[15,35]}),draggable}).addTo(map).bindPopup(label);if(draggable)destinationMarker.on('dragend',()=>{const point=destinationMarker.getLatLng();destination=[point.lat,point.lng];manualRoute.style.display='block';setStatus('Confirm delivery point','Check the pin against the saved address, then recalculate the route.');});}
function nextInstruction(route){const steps=route.legs&&route.legs[0]&&route.legs[0].steps||[];const step=steps.find(item=>item.distance>0)||steps[0];if(!step)return['Continue along the route','➤'];const maneuver=step.maneuver||{};const type=maneuver.type||'continue';const modifier=maneuver.modifier?(' '+maneuver.modifier):'';const road=step.name?' onto '+step.name:'';let icon='➤';if(modifier.includes('left'))icon='↰';else if(modifier.includes('right'))icon='↱';else if(type==='arrive')icon='⚑';return[(type==='depart'?'Head':type==='arrive'?'Arrive':type.replace(/_/g,' ')+modifier)+road,icon];}
function addressFallbackQueries(){const parts=address.split(',').map(part=>part.trim()).filter(Boolean);const subdivision=parts.find(part=>/\\b(homes|subdivision|village|residences|estate|compound|gardens|phase)\\b/i.test(part));const street=parts.find(part=>part!==subdivision&&(/\\b(street|road|rd\\.?|avenue|ave\\.?|drive|dr\\.?|lane|ln\\.?|boulevard|blvd\\.?|highway|hwy\\.?)\\b/i.test(part)||/\\bst\\.?$/i.test(part)));const barangay=parts.find(part=>/\\b(brgy\\.?|barangay|bgy\\.?)\\b/i.test(part));const locality=barangay||'Pateros';const candidates=[street&&street+', '+locality,subdivision&&subdivision+', '+locality,street&&street+', Pateros',subdivision&&subdivision+', Pateros'];return[...new Set(candidates.filter(Boolean).map(value=>value+', Pateros, Metro Manila, Philippines'))];}
async function geocode(query){const params=new URLSearchParams({format:'jsonv2',limit:'5',countrycodes:'ph',viewbox:'121.040,14.570,121.100,14.520',bounded:'1',q:query});const response=await fetch('https://nominatim.openstreetmap.org/search?'+params.toString(),{headers:{'Accept-Language':'en'}});if(!response.ok)throw new Error('The address lookup service is unavailable. Check your connection and try again.');const results=await response.json();for(const result of results){const lat=Number(result.lat),lon=Number(result.lon);if(Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=14.52&&lat<=14.57&&lon>=121.04&&lon<=121.10)return[lat,lon];}return null;}
async function findDestination(){if(!address.trim())throw new Error('Add a complete beneficiary address before requesting directions.');const exact=await geocode(address.trim()+', Pateros, Metro Manila, Philippines');if(exact)return{point:exact,matchType:'address'};for(const query of addressFallbackQueries()){await new Promise(resolve=>setTimeout(resolve,1100));const point=await geocode(query);if(point)return{point,matchType:'street'};}return null;}
let manualSelectionEnabled=false,previousDestination=null;function beginAdjustment(){previousDestination=destination?[...destination]:null;manualSelectionEnabled=true;adjustLocation.style.display='none';manualRoute.style.display='none';cancelAdjustment.style.display='block';if(destination)showDestination(destination,true);setStatus('Adjust map location','Drag the pin or tap the correct location, then confirm the new route.');}
function cancelMapAdjustment(){manualSelectionEnabled=false;manualRoute.style.display='none';cancelAdjustment.style.display='none';adjustLocation.style.display='block';if(previousDestination){showDestination(previousDestination);setStatus('Route preview','The original map location is still selected.');}else{if(destinationMarker)map.removeLayer(destinationMarker);destinationMarker=null;destination=null;setStatus('No exact map match','Select Adjust map location to place a pin manually.');}previousDestination=null;}
async function routeFrom(start){if(!destination)return;if(originMarker)map.removeLayer(originMarker);if(routeCasing)map.removeLayer(routeCasing);if(routeLayer)map.removeLayer(routeLayer);originMarker=L.marker(start,{icon:L.divIcon({className:'',html:'<div class="staff-dot">➤</div>',iconSize:[32,32],iconAnchor:[16,16]})}).addTo(map).bindPopup('Your current location');const url='https://router.project-osrm.org/route/v1/driving/'+start[1]+','+start[0]+';'+destination[1]+','+destination[0]+'?overview=full&geometries=geojson&steps=true';const response=await fetch(url);if(!response.ok)throw new Error('The routing service is unavailable. Check your connection and try again.');const data=await response.json();if(!data.routes||!data.routes.length)throw new Error('No driving route was found for this address.');const route=data.routes[0];routeCasing=L.geoJSON(route.geometry,{style:{color:'#fff',weight:15,opacity:.96,lineCap:'round',lineJoin:'round'}}).addTo(map);routeLayer=L.geoJSON(route.geometry,{style:{color:'#1689ef',weight:9,opacity:1,lineCap:'round',lineJoin:'round'}}).addTo(map);map.fitBounds(routeLayer.getBounds(),{paddingTopLeft:[32,92],paddingBottomRight:[32,138]});const stats=nextInstruction(route);document.getElementById('turnIcon').textContent=stats[1];setStatus(stats[0],'Follow the route and verify the destination pin against the saved address');const km=(route.distance/1000).toFixed(1);const mins=Math.max(1,Math.round(route.duration/60));tripHeading.textContent='ROUTE PREVIEW';tripTime.textContent=String(mins);tripDistance.textContent=km+' km';adjustLocation.style.display='block';cancelAdjustment.style.display='none';previousDestination=null;}
adjustLocation.addEventListener('click',beginAdjustment);
cancelAdjustment.addEventListener('click',cancelMapAdjustment);
map.on('click',event=>{if(!manualSelectionEnabled)return;showDestination(event.latlng,true);manualRoute.style.display='block';cancelAdjustment.style.display='block';setStatus('Confirm delivery point','Check the pin against the saved address, then recalculate the route.');});
manualRoute.addEventListener('click',async()=>{if(!destination)return;manualSelectionEnabled=false;manualRoute.style.display='none';cancelAdjustment.style.display='none';adjustLocation.style.display='block';try{setStatus('Building route','Calculating the route to the selected map point…');await routeFrom(startLocation);}catch(error){tripHeading.textContent='ROUTE UNAVAILABLE';setStatus('Could not build route',error instanceof Error?error.message:'Check the selected point and connection.');}});
async function startNavigation(){if(!startLocation){setStatus('Location required','Press Start after allowing location access.');return;}try{tripHeading.textContent='FINDING ADDRESS';tripTime.textContent='--';tripDistance.textContent='-- km';setStatus('Finding destination','Looking up the beneficiary address…');const match=await findDestination();if(match){showDestination(match.point,false,match.matchType);if(match.matchType==='street')setStatus('Approximate street/subdivision match','The exact address was not found. Verify this pin against the saved address.');else setStatus('Building route','Calculating the route from your current location…');await routeFrom(startLocation);if(match.matchType==='street')setStatus('Approximate street/subdivision route','Verify the destination pin against the saved address before delivery.');return;}tripHeading.textContent='PIN DELIVERY LOCATION';map.setView(defaultCenter,15);beginAdjustment();}catch(error){tripHeading.textContent='ROUTE UNAVAILABLE';setStatus('Could not build route',error instanceof Error?error.message:'Check the address and connection.');adjustLocation.style.display='block';if(destination)map.setView(destination,16);}}
if(startLocation)void startNavigation();
else if(!address.trim())setStatus('Address needed','Add a complete beneficiary address to preview a route.');
else setStatus('Ready when you are','Press Start to locate this address and preview the route.');
window.addEventListener('resize',()=>map.invalidateSize());
</script></body></html>`;
}

function PriorityTag() {
  return (
    <View style={s.priorityTag}>
      <Ionicons name="alert-circle" size={13} color={C.goldDeep} />
      <Text style={s.priorityTagText}>Priority</Text>
    </View>
  );
}

export default function AdminServiceDelivery() {
  const { user } = useAuth();
  const token = user?.token;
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
  const progress = countPending + countDone > 0 ? countDone / (countPending + countDone) : 0;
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

  const applicationPriority = isPriority(selectedApplication);
  const releaseBlocked = !selectedApplication || updating || !canRelease(selectedApplication) || !hasDeliveryLocation(selectedApplication);

  return (
    <View style={s.page}>
      {/* ---------- Hero ---------- */}
      <View style={s.hero}>
        <View style={s.heroGlow} pointerEvents="none" />
        <View style={s.heroTop}>
          <View style={s.heroBadge}><Ionicons name="people" size={15} color={C.gold} /><Text style={s.heroBadgeText}>OSCA Pateros</Text></View>
          <Pressable
            onPress={() => void load()}
            style={({ pressed }) => [s.roundButton, pressed && s.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Refresh service delivery"
          >
            <Ionicons name="refresh" size={19} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={s.heroCopy}>
          <Text style={s.eyebrow}>AUREA service delivery</Text>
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
            <View style={s.searchIcon}><Ionicons name={selected?.icon || 'search'} size={20} color={C.green} /></View>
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
                  {active && <Ionicons name="checkmark" size={18} color={C.green} />}
                </Pressable>;
              }) : <Text style={s.dropdownMessage}>No pending services or benefits.</Text>}
          </View>}
        </View>
      </View>

      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        {loading ? <View style={s.state}><ActivityIndicator color={C.green} size="large" /><Text style={s.muted}>Loading service delivery…</Text></View> : error ? (
          <View style={s.state}>
            <View style={s.stateIcon}><Ionicons name="alert-circle-outline" size={30} color={C.amber} /></View>
            <Text style={s.cardTitle}>Unable to load service delivery</Text>
            <Text style={[s.muted, s.centerText]}>{error}</Text>
            <Pressable style={({ pressed }) => [s.retry, pressed && s.pressed]} onPress={() => void load()}><Ionicons name="refresh" size={16} color="#FFFFFF" /><Text style={s.retryText}>Try again</Text></Pressable>
          </View>
        ) : <>
          {/* ---------- Summary ---------- */}
          <View style={s.summaryWrap}>
            <View style={s.summaryRow}>
              <View style={s.summary}>
                <View style={[s.summaryIcon, { backgroundColor: C.goldPale }]}><Ionicons name="time-outline" size={20} color={C.goldDeep} /></View>
                <View style={s.summaryText}>
                  <Text style={s.summaryValue}>{countPending}</Text>
                  <Text style={s.summaryLabel}>Pending or unreleased</Text>
                  <Text style={s.muted}>Applications needing follow-up</Text>
                </View>
              </View>
              <View style={s.summary}>
                <View style={[s.summaryIcon, { backgroundColor: C.pale }]}><Ionicons name="checkmark-done" size={20} color={C.green} /></View>
                <View style={s.summaryText}>
                  <Text style={s.summaryValue}>{countDone}</Text>
                  <Text style={s.summaryLabel}>Completed</Text>
                  <Text style={s.muted}>Released or completed services</Text>
                </View>
              </View>
            </View>
            {countPending + countDone > 0 && (
              <View style={s.progressCard} accessible accessibilityLabel={`${countDone} of ${countPending + countDone} services delivered`}>
                <View style={s.progressHeader}>
                  <Text style={s.progressTitle}>Delivery progress</Text>
                  <Text style={s.progressValue}>{countDone} of {countPending + countDone} delivered</Text>
                </View>
                <View style={s.progressTrack}><View style={[s.progressFill, { width: `${Math.round(progress * 100)}%` }]} /></View>
              </View>
            )}
          </View>

          {selected ? <>
            <View style={s.queueHeading}>
              <Pressable onPress={() => { setSelectedService(null); setServiceDropdownOpen(true); }} style={({ pressed }) => [s.backToServices, pressed && s.pressed]} accessibilityRole="button">
                <Ionicons name="arrow-back" size={17} color={C.green} /><Text style={s.backText}>All services</Text>
              </Pressable>
              <View style={s.sectionHeading}>
                <View style={s.sectionCopy}>
                  <Text style={s.sectionTitle}>{selected.label}</Text>
                  <Text style={s.muted}>Pending and unreleased requests, with priority needs shown first.</Text>
                </View>
                <Text style={s.resultCount}>{selectedRecords.length} to follow up</Text>
              </View>
            </View>
            {selectedRecords.length ? <View style={s.queueList}>{selectedRecords.map((record) => {
              const category = String(record.category || 'Not Specified').trim() || 'Not Specified';
              const priority = isPriority(record);
              const name = fullName(record);
              return <Pressable
                key={record.id}
                onPress={() => { setSelectedApplication(record); setStaffLocation(null); setMapDetailsCollapsed(false); setNavigationError(''); }}
                style={({ pressed }) => [s.requestCard, priority && s.priorityCard, pressed && s.cardPressed]}
                accessibilityRole="button"
                accessibilityLabel={`View ${name}'s ${selected.label} application`}
              >
                <View style={s.requestIdentity}>
                  <View style={[s.avatar, priority && s.priorityAvatar]}><Text style={[s.avatarText, priority && s.priorityAvatarText]}>{initialsOf(record)}</Text></View>
                  <View style={s.flex}>
                    <Text style={s.requestName} numberOfLines={1}>{name}</Text>
                    <Text style={s.requestDetail} numberOfLines={1}>{record.details || selected.label}</Text>
                  </View>
                  <View style={s.statusPill}><View style={s.statusDot} /><Text style={s.statusText}>{record.status || 'Pending'}</Text></View>
                </View>
                <View style={s.requestMeta}>
                  <View style={s.metaLeft}>
                    <View style={[s.categoryPill, priority && s.categoryPriority]}>
                      <Ionicons name="person-circle-outline" size={14} color={priority ? C.goldDeep : C.green} />
                      <Text style={[s.categoryText, priority && s.categoryPriorityText]}>{category}</Text>
                    </View>
                    {priority && <PriorityTag />}
                  </View>
                  <View style={s.dateLine}><Ionicons name="calendar-outline" size={13} color={C.muted} /><Text style={s.requestDate}>{formatDate(record.date)}</Text></View>
                </View>
                <View style={s.addressBox}>
                  <Ionicons name="location" size={16} color={C.green} />
                  <View style={s.flex}>
                    <Text style={s.addressText}>{record.address?.trim() || 'Address unavailable'}</Text>
                    {!!record.addressSpecification?.trim() && <Text style={s.addressNote}>Place note from resident: {record.addressSpecification}</Text>}
                  </View>
                </View>
                <View style={s.cardTapHint}>
                  <Text style={s.cardTapHintText}>View application and directions</Text>
                  <View style={s.chevronChip}><Ionicons name="chevron-forward" size={16} color={C.green} /></View>
                </View>
              </Pressable>;
            })}</View> : <View style={s.empty}>
              <View style={s.emptyIcon}><Ionicons name="checkmark-circle-outline" size={30} color={C.green} /></View>
              <Text style={s.cardTitle}>No pending or unreleased requests</Text>
              <Text style={[s.muted, s.centerText]}>All requests for this service are completed, or the queue is clear.</Text>
            </View>}
          </> : <>
            <View style={s.sectionHeading}>
              <View style={s.sectionCopy}>
                <Text style={s.sectionTitle}>Pending deliveries</Text>
                <Text style={s.muted}>Choose a service above to view its beneficiaries and addresses.</Text>
              </View>
              <Text style={s.resultCount}>{pendingServices.length} services</Text>
            </View>
            {pendingServices.length > 0 && (
              <View style={s.queueList}>
                {pendingServices.map(service => {
                  const count = deliveryRecords.filter(row => row.service === recordServiceByKey[service.key] && isOpen(row)).length;
                  return (
                    <Pressable
                      key={service.key}
                      onPress={() => setSelectedService(service.key)}
                      style={({ pressed }) => [s.serviceTile, pressed && s.cardPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`${service.label}, ${count} to follow up`}
                    >
                      <View style={s.serviceTileIcon}><Ionicons name={service.icon as any} size={22} color={C.green} /></View>
                      <View style={s.flex}>
                        <Text style={s.serviceTileName}>{service.label}</Text>
                        <Text style={s.muted} numberOfLines={2}>{service.detail}</Text>
                      </View>
                      <View style={s.serviceTileCount}><Text style={s.serviceTileCountText}>{count}</Text></View>
                      <Ionicons name="chevron-forward" size={18} color="#9AAAA0" />
                    </Pressable>
                  );
                })}
              </View>
            )}
            {!pendingServices.length && <View style={s.empty}>
              <View style={s.emptyIcon}><Ionicons name="checkmark-circle-outline" size={30} color={C.green} /></View>
              <Text style={s.cardTitle}>No pending deliveries</Text>
              <Text style={[s.muted, s.centerText]}>There are no unreleased requests ready for service delivery.</Text>
            </View>}
          </>}

          {/* ---------- Completed ---------- */}
          <View style={s.completedSection}>
            <Pressable
              onPress={() => setCompletedOpen(open => !open)}
              style={({ pressed }) => [s.completedHeader, completedOpen && s.completedHeaderOpen, pressed && s.pressed]}
              accessibilityRole="button"
              accessibilityState={{ expanded: completedOpen }}
            >
              <View style={s.completedHeading}>
                <View style={s.completedHeadingIcon}><Ionicons name="checkmark-done" size={18} color={C.green} /></View>
                <View style={s.flex}>
                  <Text style={s.completedTitle}>Completed deliveries</Text>
                  <Text style={s.muted}>Released services recorded for beneficiaries.</Text>
                </View>
                <Text style={s.resultCount}>{completedRecords.length}</Text>
                <Ionicons name={completedOpen ? 'chevron-up' : 'chevron-down'} size={19} color={C.green} />
              </View>
            </Pressable>
            {completedOpen && (completedRecords.length ? (
              <View style={s.queueList}>
                {completedRecords.map(record => (
                  <View key={record.id} style={[s.requestCard, s.completedCard]}>
                    <View style={s.requestIdentity}>
                      <View style={[s.avatar, s.completedAvatar]}><Ionicons name="checkmark" size={20} color={C.green} /></View>
                      <View style={s.flex}>
                        <Text style={s.requestName} numberOfLines={1}>{fullName(record)}</Text>
                        <Text style={s.requestDetail} numberOfLines={1}>{record.service} · {record.details || record.service}</Text>
                      </View>
                      <View style={s.completedStatus}><Text style={s.completedStatusText}>{record.status}</Text></View>
                    </View>
                    <View style={s.addressBox}>
                      <Ionicons name="location-outline" size={16} color={C.muted} />
                      <Text style={s.addressText}>{record.address?.trim() || 'Address unavailable'}</Text>
                    </View>
                    <View style={s.dateLine}>
                      <Ionicons name="calendar-outline" size={13} color={C.muted} />
                      <Text style={s.requestDate}>{formatDate(record.serviceDate || record.date)}</Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View style={s.empty}><Text style={[s.muted, s.centerText]}>No services have been marked delivered or released yet.</Text></View>
            ))}
          </View>
        </>}
      </ScrollView>

      {/* ---------- Map modal ---------- */}
      <Modal visible={!!selectedApplication} transparent={false} animationType="slide" onRequestClose={closeNavigation}>
        <View style={s.mapScreen}>
          <View style={s.mapCanvas}>
            {Platform.OS === 'web' ? (
              <View style={s.noMap}><View style={s.emptyIcon}><Ionicons name="phone-portrait-outline" size={32} color={C.green} /></View><Text style={s.cardTitle}>Navigation is phone-only</Text><Text style={[s.muted, s.centerText]}>Open this service delivery request in the AUREA mobile app to start directions.</Text></View>
            ) : selectedApplication && hasDeliveryLocation(selectedApplication) ? (
              <WebView source={{ html: deliveryMapHtml }} style={s.webMap} originWhitelist={['*']} javaScriptEnabled domStorageEnabled />
            ) : (
              <View style={s.noMap}><View style={s.emptyIcon}><Ionicons name="location-outline" size={32} color={C.muted} /></View><Text style={s.cardTitle}>Address unavailable</Text><Text style={[s.muted, s.centerText]}>This application does not have a saved address to map.</Text></View>
            )}
            <View style={[s.mapTopBar, { top: 12 }]}>
              <Pressable onPress={closeNavigation} style={({ pressed }) => [s.mapBackButton, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel="Back to service applications"><Ionicons name="arrow-back" size={21} color="#FFFFFF" /></Pressable>
              <View style={s.mapBrand}><Ionicons name="navigate" size={15} color={C.gold} /><Text style={s.mapBrandText}>AUREA Directions</Text></View>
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
                style={({ pressed }) => [s.sheetToggle, pressed && s.pressed]}
                accessibilityRole="button"
                accessibilityLabel={mapDetailsCollapsed ? 'Show delivery details' : 'Hide delivery details'}
                accessibilityState={{ expanded: !mapDetailsCollapsed }}
              >
                <Ionicons name={mapDetailsCollapsed ? 'chevron-up' : 'chevron-down'} size={22} color={C.green} />
              </Pressable>
            </View>
            {mapDetailsCollapsed ? (
              <View style={s.collapsedSummary}>
                <View style={[s.avatar, s.avatarSm, applicationPriority && s.priorityAvatar]}><Text style={[s.avatarText, applicationPriority && s.priorityAvatarText]}>{initialsOf(selectedApplication)}</Text></View>
                <View style={s.flex}>
                  <Text style={s.collapsedName} numberOfLines={1}>{fullName(selectedApplication) || 'Senior citizen'}</Text>
                  <Text style={s.collapsedStatus} numberOfLines={1}>
                    {selectedApplication?.details || selected?.label || 'Service application'} · {selectedApplication?.status || 'Pending'}
                  </Text>
                </View>
              </View>
            ) : (
              <ScrollView
                style={s.mapSheetScroll}
                contentContainerStyle={[s.mapSheetContent, { paddingBottom: Math.max(insets.bottom, 24) }]}
                showsVerticalScrollIndicator
                keyboardShouldPersistTaps="handled"
              >
                <View style={s.sheetIdentity}>
                  <View style={[s.avatarLg, applicationPriority && s.priorityAvatar]}><Text style={[s.avatarLgText, applicationPriority && s.priorityAvatarText]}>{initialsOf(selectedApplication)}</Text></View>
                  <View style={s.flex}>
                    <Text style={s.modalTitle}>{fullName(selectedApplication)}</Text>
                    <Text style={s.muted}>{selectedApplication?.details || selected?.label || 'Service application'} · {selectedApplication?.status || 'Pending'}</Text>
                  </View>
                </View>
                <View style={s.sheetMeta}>
                  <View style={s.metaLeft}>
                    <View style={[s.modalCategory, applicationPriority && s.categoryPriority]}>
                      <Ionicons name="person-circle-outline" size={16} color={applicationPriority ? C.goldDeep : C.green} />
                      <Text style={[s.categoryText, applicationPriority && s.categoryPriorityText]}>{selectedApplication?.category || 'Not Specified'}</Text>
                    </View>
                    {applicationPriority && <PriorityTag />}
                  </View>
                  <Text style={s.sheetHint}>Route starts at your current location</Text>
                </View>
                <View style={s.addressPanel}>
                  <View style={s.addressPanelIcon}><Ionicons name="location" size={18} color={C.green} /></View>
                  <View style={s.flex}>
                    <Text style={s.addressHeading}>Delivery address</Text>
                    <Text style={s.modalAddress}>{selectedApplication?.address?.trim() || 'Address unavailable'}</Text>
                    {!!selectedApplication?.addressSpecification?.trim() && <Text style={s.addressNote}>Place note from resident: {selectedApplication.addressSpecification}</Text>}
                  </View>
                </View>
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
                      {startingNavigation ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name={staffLocation ? 'refresh' : 'navigate'} size={20} color={C.gold} />}
                      <Text style={s.releaseButtonText}>{startingNavigation ? 'Getting your location…' : staffLocation ? 'Refresh location' : 'Start'}</Text>
                    </Pressable>
                    <View style={s.privacyRow}>
                      <Ionicons name="shield-checkmark-outline" size={14} color={C.muted} />
                      <Text style={s.locationPrivacy}>Your location is used for directions and is not saved by AUREA. Route requests use public mapping services.</Text>
                    </View>
                    {!!navigationError && <View style={s.hintBox}><Ionicons name="information-circle-outline" size={17} color={C.amber} /><Text style={s.hintText}>{navigationError}</Text></View>}
                  </>
                )}
                {selectedApplication && (!canRelease(selectedApplication) || !hasDeliveryLocation(selectedApplication)) && (
                  <View style={s.hintBox}><Ionicons name="information-circle-outline" size={17} color={C.amber} /><Text style={s.hintText}>{releaseGuidance(selectedApplication)}</Text></View>
                )}
                {!!releaseError && <View style={s.errorBox}><Ionicons name="alert-circle" size={17} color="#B42318" /><Text style={s.errorText}>{releaseError}</Text></View>}
                {selectedApplication && <Pressable
                  onPress={() => void releaseApplication()}
                  disabled={releaseBlocked}
                  accessibilityRole="button"
                  accessibilityLabel="Mark service as released"
                  style={({ pressed }) => [s.releaseButton, releaseBlocked && s.releaseButtonDisabled, pressed && s.pressed]}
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

const cardShadow = { shadowColor: '#0F3323', shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2 } as const;

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  centerText: { textAlign: 'center' },
  pressed: { opacity: 0.78 },
  cardPressed: { opacity: 0.88, transform: [{ scale: 0.992 }] },

  // Hero
  hero: { marginHorizontal: 18, marginTop: 18, borderRadius: 26, backgroundColor: C.dark, paddingHorizontal: 22, paddingTop: 18, paddingBottom: 24, gap: 18, overflow: 'visible', zIndex: 5, elevation: 5 },
  heroGlow: { position: 'absolute', right: -60, top: -70, width: 220, height: 220, borderRadius: 110, backgroundColor: 'rgba(242,200,121,0.10)' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  heroBadge: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 20, backgroundColor: 'rgba(242,200,121,0.14)', borderWidth: 1, borderColor: 'rgba(242,200,121,0.28)', paddingHorizontal: 12, paddingVertical: 8 },
  heroBadgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  heroCopy: { maxWidth: 650, gap: 5 },
  eyebrow: { color: '#8BD5A9', fontSize: 13, fontWeight: '700' },
  title: { color: '#FFFFFF', fontSize: 29, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { color: '#C9DDD0', fontSize: 14, marginTop: 2, lineHeight: 21 },

  // Service picker
  servicePicker: { position: 'relative', maxWidth: 850, width: '100%', alignSelf: 'center', zIndex: 10, elevation: 10 },
  searchBox: { minHeight: 64, borderRadius: 18, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, width: '100%' },
  searchBoxOpen: { borderBottomLeftRadius: 10, borderBottomRightRadius: 10 },
  searchIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  searchLabel: { flex: 1, color: C.ink, fontSize: 17, fontWeight: '700', paddingVertical: 12 },
  searchPlaceholder: { color: '#718078' },
  serviceDropdown: { position: 'absolute', top: 72, left: 0, right: 0, backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: C.line, padding: 8, maxHeight: 330, elevation: 12, shadowColor: '#13201A', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } },
  dropdownHeading: { color: C.muted, fontSize: 12, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 8 },
  dropdownMessage: { color: C.muted, fontSize: 13, paddingHorizontal: 10, paddingVertical: 14 },
  dropdownOption: { minHeight: 52, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10 },
  dropdownOptionActive: { backgroundColor: C.pale },
  dropdownOptionPressed: { opacity: 0.7 },
  dropdownServiceIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  dropdownServiceName: { flex: 1, color: C.ink, fontSize: 15, fontWeight: '700' },
  dropdownCount: { minWidth: 28, textAlign: 'center', color: C.goldDeep, fontSize: 12, fontWeight: '800', backgroundColor: C.goldPale, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },

  // Content
  content: { padding: 20, gap: 16, maxWidth: 1480, width: '100%', alignSelf: 'center', paddingBottom: 40 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 19 },
  cardTitle: { color: C.ink, fontSize: 16, fontWeight: '800', textAlign: 'center' },

  // Summary
  summaryWrap: { gap: 12 },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  summary: { flex: 1, minWidth: 240, flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 16, ...cardShadow },
  summaryIcon: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  summaryText: { flex: 1, gap: 1 },
  summaryValue: { color: C.ink, fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  summaryLabel: { color: C.ink, fontSize: 14, fontWeight: '700' },
  progressCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 16, gap: 10 },
  progressHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  progressTitle: { color: C.ink, fontSize: 14, fontWeight: '800' },
  progressValue: { color: C.muted, fontSize: 12, fontWeight: '600' },
  progressTrack: { height: 10, borderRadius: 5, backgroundColor: '#E8EFE9', overflow: 'hidden' },
  progressFill: { height: 10, borderRadius: 5, backgroundColor: C.green },

  // Section headings
  sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionCopy: { flexShrink: 1, gap: 3 },
  sectionTitle: { color: C.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.2 },
  resultCount: { color: C.green, fontSize: 12, fontWeight: '800', backgroundColor: C.pale, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 20, overflow: 'hidden' },
  queueHeading: { gap: 12 },
  backToServices: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 44 },
  backText: { color: C.green, fontSize: 14, fontWeight: '800' },

  // States
  state: { minHeight: 260, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 20, padding: 24 },
  stateIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.amberPale, alignItems: 'center', justifyContent: 'center' },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.green, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 20, minHeight: 44 },
  retryText: { color: '#FFFFFF', fontWeight: '700' },
  empty: { width: '100%', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 10, backgroundColor: C.card, borderRadius: 20, borderWidth: 1, borderColor: C.line },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },

  // Service tiles (no service selected)
  serviceTile: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 16, ...cardShadow },
  serviceTileIcon: { width: 48, height: 48, borderRadius: 15, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  serviceTileName: { color: C.ink, fontSize: 16, fontWeight: '800', marginBottom: 2 },
  serviceTileCount: { minWidth: 34, height: 34, borderRadius: 17, backgroundColor: C.goldPale, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  serviceTileCountText: { color: C.goldDeep, fontSize: 14, fontWeight: '800' },

  // Request cards
  queueList: { gap: 12 },
  requestCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderLeftWidth: 5, borderLeftColor: C.amber, borderRadius: 18, padding: 16, gap: 12, ...cardShadow },
  priorityCard: { borderColor: '#E6B969', borderLeftColor: '#D9962B', backgroundColor: '#FFFCF5' },
  requestIdentity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  avatarSm: { width: 40, height: 40, borderRadius: 20 },
  avatarText: { color: C.green, fontSize: 15, fontWeight: '800' },
  priorityAvatar: { backgroundColor: C.goldPale },
  priorityAvatarText: { color: C.goldDeep },
  avatarLg: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  avatarLgText: { color: C.green, fontSize: 18, fontWeight: '800' },
  requestName: { color: C.ink, fontSize: 16, fontWeight: '800' },
  requestDetail: { color: C.muted, fontSize: 13, marginTop: 2 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.amberPale, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 10 },
  statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#E0A21B' },
  statusText: { color: C.amber, fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
  requestMeta: { borderTopWidth: 1, borderTopColor: '#EDF2EE', paddingTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  metaLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  categoryPill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: C.pale },
  categoryPriority: { backgroundColor: C.goldPale },
  categoryText: { color: C.green, fontSize: 12, fontWeight: '800' },
  categoryPriorityText: { color: C.goldDeep },
  priorityTag: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: '#F7DDA8' },
  priorityTagText: { color: C.goldDeep, fontSize: 12, fontWeight: '800' },
  dateLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  requestDate: { color: C.muted, fontSize: 12 },
  addressBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: C.soft, borderRadius: 12, padding: 12 },
  addressText: { flex: 1, color: '#33453A', fontSize: 13, lineHeight: 19 },
  addressNote: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 4 },
  cardTapHint: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTapHintText: { color: C.green, fontSize: 13, fontWeight: '800' },
  chevronChip: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },

  // Completed
  completedSection: { gap: 12 },
  completedHeader: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 14 },
  completedHeaderOpen: { borderColor: '#B8DCC4' },
  completedHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  completedHeadingIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  completedTitle: { color: C.ink, fontSize: 17, fontWeight: '800' },
  completedCard: { borderColor: '#B8DCC4', borderLeftColor: '#2E9467' },
  completedAvatar: { backgroundColor: '#DDF1E4' },
  completedStatus: { backgroundColor: '#DDF1E4', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  completedStatusText: { color: C.green, fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },

  // Map screen
  mapScreen: { flex: 1, backgroundColor: '#E7EEE8' },
  mapCanvas: { flex: 1, minHeight: 220, position: 'relative' },
  webMap: { flex: 1, backgroundColor: '#E7EEE8' },
  mapTopBar: { position: 'absolute', left: 18, right: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', zIndex: 2, elevation: 2 },
  mapBackButton: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.dark, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  mapBrand: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 22, backgroundColor: C.dark, paddingHorizontal: 14, paddingVertical: 12, elevation: 4, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  mapBrandText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  noMap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },

  // Bottom sheet
  mapSheet: { maxHeight: '65%', flexGrow: 0, flexShrink: 1, backgroundColor: '#FFFFFF', borderTopLeftRadius: 28, borderTopRightRadius: 28, marginTop: -20, elevation: 12, shadowColor: '#13201A', shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: -3 } },
  mapSheetCollapsed: { height: 124, maxHeight: 124, flexShrink: 0 },
  sheetTopRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#F0F3EF' },
  sheetDragArea: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 4 },
  sheetHandle: { width: 48, height: 5, borderRadius: 3, backgroundColor: '#CDD7CF' },
  sheetDragHint: { color: C.muted, fontSize: 11, fontWeight: '600' },
  sheetToggle: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.pale },
  collapsedSummary: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 22, paddingTop: 10, paddingBottom: 10 },
  collapsedName: { color: C.ink, fontSize: 16, fontWeight: '800' },
  collapsedStatus: { color: C.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },
  mapSheetScroll: { flexShrink: 1 },
  mapSheetContent: { paddingHorizontal: 22, paddingTop: 14, gap: 12 },
  sheetIdentity: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  modalTitle: { color: C.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.2 },
  modalCategory: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 20, backgroundColor: C.pale, paddingHorizontal: 10, paddingVertical: 7 },
  sheetMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  sheetHint: { color: C.green, fontSize: 12, fontWeight: '700' },
  addressPanel: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, backgroundColor: C.soft, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 14 },
  addressPanelIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: C.pale, alignItems: 'center', justifyContent: 'center' },
  addressHeading: { color: C.ink, fontSize: 13, fontWeight: '800', marginBottom: 3 },
  modalAddress: { color: '#33453A', fontSize: 14, lineHeight: 20 },

  // Sheet actions and messages
  startButton: { minHeight: 52, borderRadius: 14, backgroundColor: C.dark, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  releaseButton: { minHeight: 52, borderRadius: 14, backgroundColor: C.green, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  releaseButtonDisabled: { opacity: 0.48 },
  releaseButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  privacyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: 4 },
  locationPrivacy: { flex: 1, color: C.muted, fontSize: 11, lineHeight: 16 },
  webNavigationNotice: { color: C.muted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingHorizontal: 12 },
  hintBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: C.amberPale, borderWidth: 1, borderColor: '#F1DDB0', borderRadius: 12, padding: 12 },
  hintText: { flex: 1, color: C.amber, fontSize: 13, lineHeight: 19 },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#FCEBE8', borderWidth: 1, borderColor: '#F1C3BC', borderRadius: 12, padding: 12 },
  errorText: { flex: 1, color: '#B42318', fontSize: 13, lineHeight: 19 },
});

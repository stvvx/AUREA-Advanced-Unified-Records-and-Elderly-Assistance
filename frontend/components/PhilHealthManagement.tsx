import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, StatusBar, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Text, TextInput } from './AppText';
import CenteredLoading from './CenteredLoading';
import { useAuth } from '../context/AuthContext';
import { oscaDocumentRequest, type OscaDocumentApplication } from '../services/oscaDocumentApi';
import { exportPhilHealthPmrfPdf, openPhilHealthPmrfPreview } from '../services/philhealthPmrfPdf';

type Summary = OscaDocumentApplication & {
  user_id: number;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  osca_id_number?: string;
  purpose?: string;
  representative?: string;
};
type Detail = Summary & {
  applicant: Record<string, any> & { philhealthForm?: Record<string, string> };
  attachments: Record<string, { jpeg?: string; onFile?: string }>;
};
const statuses = ['All', 'Pending', 'Endorsed', 'Returned'];
const labels: Record<string, string> = {
  purpose:'Purpose', lastName:'Last name', firstName:'First name', nameExtension:'Name extension', middleName:'Middle name',
  motherMaidenName:'Mother’s maiden name', spouse:'Spouse', dateOfBirth:'Date of birth', placeOfBirth:'Place of birth',
  philSysId:'PhilSys ID', tin:'TIN', sex:'Sex', civilStatus:'Civil status', citizenship:'Citizenship', permanentAddress:'Permanent address',
  mailingAddress:'Mailing address', mailingSameAsPermanent:'Mailing address same as permanent', homePhone:'Home phone',
  mobileNumber:'Mobile number', businessPhone:'Business line', email:'Email', profession:'Profession', monthlyIncome:'Monthly income',
  proofOfIncome:'Proof of income', memberType:'Member type', philHealthNumber:'PhilHealth PIN', preferredProvider:'Preferred Konsulta provider',
  amendmentChangeName:'Change/correction of name', amendmentNameFrom:'Name · From', amendmentNameTo:'Name · To',
  amendmentCorrectBirthDate:'Correction of date of birth', amendmentBirthDateFrom:'Date of birth · From', amendmentBirthDateTo:'Date of birth · To',
  amendmentCorrectSex:'Correction of sex', amendmentSexFrom:'Sex · From', amendmentSexTo:'Sex · To',
  amendmentChangeCivilStatus:'Change of civil status', amendmentCivilStatusFrom:'Civil status · From', amendmentCivilStatusTo:'Civil status · To',
  amendmentUpdatePersonalInfo:'Update personal information/address/contact', amendmentPersonalInfoFrom:'Personal information · From', amendmentPersonalInfoTo:'Personal information · To',
};
const docNames: Record<string, string> = {
  government_id:'Government-issued ID', senior_id:'Senior Citizen ID', authorization:'Signed authorization', representative_id:'Representative ID',
};
const colorFor = (status: string) => status === 'Endorsed' ? '#2E7A50' : status === 'Returned' ? '#B3432E' : '#C4892E';

export default function PhilHealthManagement() {
  const router = useRouter();
  const { user } = useAuth();
  const token = user?.token;
  const [items, setItems] = useState<Summary[]>([]);
  const [details, setDetails] = useState<Record<string, Detail>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState('All');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async (nextOffset = 0) => {
    if (!token) { setError('Mag-sign in ulit para makita ang PhilHealth requests.'); return; }
    setLoading(true); setError('');
    try {
      const result = await oscaDocumentRequest<{ applications: Summary[]; hasMore: boolean }>(token, 'philhealth', `/admin?offset=${nextOffset}`);
      setItems(result.applications); setHasMore(result.hasMore); setOffset(nextOffset);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Hindi ma-load ang PhilHealth requests.'); }
    finally { setLoading(false); }
  }, [token]);

  useFocusEffect(useCallback(() => { void load(0); }, [load]));

  async function toggle(item: Summary) {
    if (expanded[item.id]) { setExpanded(current => ({ ...current, [item.id]: false })); return; }
    setExpanded(current => ({ ...current, [item.id]: true }));
    if (details[item.id] || !token) return;
    setDetailLoading(item.id); setError('');
    try {
      const result = await oscaDocumentRequest<{ application: Detail }>(token, 'philhealth', `/admin/${item.id}`);
      setDetails(current => ({ ...current, [item.id]: result.application }));
      setNotes(current => ({ ...current, [item.id]: result.application.review_note ?? '' }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Hindi ma-load ang application details.'); }
    finally { setDetailLoading(null); }
  }

  async function decide(item: Summary, status: 'Endorsed' | 'Returned') {
    const note = (notes[item.id] ?? '').trim();
    if (!token || !note || saving) return;
    setSaving(item.id); setError('');
    try {
      await oscaDocumentRequest(token, 'philhealth', `/admin/${item.id}`, 'PATCH', { status, note });
      const updated = { ...item, status, review_note: note } as Summary;
      setItems(current => current.map(row => row.id === item.id ? updated : row));
      setDetails(current => ({ ...current, [item.id]: { ...current[item.id], status, review_note: note } }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Hindi na-save ang review decision.'); }
    finally { setSaving(null); }
  }

  async function printPmrf(detail: Detail) {
    if (!token) { setError('Your session has expired. Please sign in again.'); return; }
    try {
      await exportPhilHealthPmrfPdf({ applicationId: detail.id, token });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not print the PMRF.'); }
  }

  async function previewPmrf(detail: Detail) {
    if (!token) { setError('Your session has expired. Please sign in again.'); return; }
    try {
      await openPhilHealthPmrfPreview({ applicationId: detail.id, token });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not open the PMRF preview.'); }
  }

  const counts = useMemo(() => ({
    All: items.length,
    Pending: items.filter(item => item.status === 'Pending').length,
    Endorsed: items.filter(item => item.status === 'Endorsed').length,
    Returned: items.filter(item => item.status === 'Returned').length,
  }), [items]);
  const filtered = filter === 'All' ? items : items.filter(item => item.status === filter);
  const needsDecision = counts.Pending;
  const endorsed = counts.Endorsed;

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <StatusBar barStyle="dark-content" />
    <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.back} onPress={() => router.back()} accessibilityLabel="Go back"><Ionicons name="arrow-back" size={19} color={C.ink}/></TouchableOpacity>
        <View style={styles.headerCopy}><Text style={styles.title}>Benefit validation</Text><Text style={styles.subtitle}>Review PhilHealth eligibility and requirements</Text></View>
        <TouchableOpacity style={styles.refresh} onPress={() => void load(offset)} disabled={loading} accessibilityLabel="Refresh requests">{loading?<ActivityIndicator size="small" color={C.primaryDark}/>:<Ionicons name="refresh" size={18} color={C.primaryDark}/>}</TouchableOpacity>
      </View>

      <View style={styles.summary}>
        <Metric value={counts.All} label="In queue"/>
        <View style={styles.divider}/><Metric value={needsDecision} label="Need a decision" gold/>
        <View style={styles.divider}/><Metric value={endorsed} label="Endorsed"/>
        <Ionicons name="shield-checkmark-outline" size={30} color="rgba(242,200,121,0.9)" style={{ marginLeft:'auto' }}/>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {statuses.map(status=>{const active=filter===status;return <TouchableOpacity key={status} onPress={()=>setFilter(status)} style={[styles.filter,active&&styles.filterActive]} accessibilityRole="button" accessibilityState={{selected:active}}><Text style={[styles.filterText,active&&styles.filterTextActive]}>{status}</Text><View style={[styles.filterCount,active&&styles.filterCountActive]}><Text style={styles.filterCountText}>{counts[status as keyof typeof counts]}</Text></View></TouchableOpacity>;})}
      </ScrollView>

      {!!error&&<View style={styles.error}><Ionicons name="cloud-offline-outline" size={23} color={C.danger}/><Text style={styles.errorText}>{error}</Text><TouchableOpacity onPress={()=>void load(offset)}><Text style={styles.retry}>Try again</Text></TouchableOpacity></View>}
      {loading&&!items.length?<CenteredLoading message="Loading PhilHealth applications…" color={C.primary}/>:!filtered.length?<View style={styles.empty}><View style={styles.emptyIcon}><Ionicons name="shield-checkmark-outline" size={27} color={C.primary}/></View><Text style={styles.emptyTitle}>{filter==='All'?'No PhilHealth applications':'No '+filter.toLowerCase()+' applications'}</Text><Text style={styles.emptyText}>PhilHealth requests will appear here for OSCA review.</Text></View>:filtered.map(item=>{
        const name=[item.first_name,item.middle_name,item.last_name].filter(Boolean).join(' ')||`User #${item.user_id}`;
        const initials=name.split(' ').filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase();
        const isOpen=!!expanded[item.id]; const detail=details[item.id]; const accent=colorFor(item.status);
        const docs=detail?Object.entries(detail.attachments??{}):[];
        return <View key={item.id} style={[styles.card,{borderLeftColor:accent}]}>
          <TouchableOpacity style={styles.cardHead} onPress={()=>void toggle(item)} accessibilityRole="button" accessibilityState={{expanded:isOpen}}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{initials||'?'}</Text></View><View style={{flex:1}}><Text style={styles.name} numberOfLines={1}>{name}</Text><Text style={styles.meta}>{item.osca_id_number||`User ID: ${item.user_id}`}</Text></View>
            <View style={styles.right}><View style={[styles.pill,{backgroundColor:`${accent}1A`}]}><Ionicons name={item.status==='Pending'?'time':item.status==='Endorsed'?'checkmark-circle':'close-circle'} size={12} color={accent}/><Text style={[styles.pillText,{color:accent}]}>{item.status}</Text></View><Ionicons name={isOpen?'chevron-up':'chevron-down'} size={18} color={C.inkFaint}/></View>
          </TouchableOpacity>
          <View style={styles.chips}><Badge text={item.purpose==='Updating / Amendment'?'Amendment':'Registration'}/><View style={[styles.categoryBadge,{backgroundColor:C.goodSoft}]}><Text style={[styles.categoryText,{color:C.good}]}>{item.representative?4:2}/{item.representative?4:2} requirements</Text></View><View style={[styles.categoryBadge,{backgroundColor:'#EEF2EB'}]}><Text style={[styles.categoryText,{color:C.inkSoft}]}>{item.status}</Text></View></View>
          <View style={styles.progressTrack}><View style={[styles.progressFill,{width:'100%',backgroundColor:C.good}]}/></View>
          {isOpen&&<>
            {detailLoading===item.id?<ActivityIndicator color={C.primary} style={{padding:24}}/>:detail&&<>
              <View style={styles.grid}>
                <Detail label="Date of birth" value={detail.applicant?.dob||detail.applicant?.philhealthForm?.dateOfBirth}/>
                <Detail label="Contact" value={detail.applicant?.philhealthForm?.mobileNumber||detail.applicant?.contact}/>
                <Detail label="Address" value={detail.applicant?.philhealthForm?.permanentAddress||detail.applicant?.address} wide/>
                <Detail label="Submitted" value={new Date(detail.created_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}/>
              </View>
              <View style={styles.section}><PMRFDetails form={detail.applicant?.philhealthForm??{}}/></View>
              <View style={styles.section}><Text style={styles.sectionTitle}>Supporting documents</Text>{docs.length?docs.map(([key,attachment])=><View key={key} style={styles.doc}><Text style={styles.docTitle}>{docNames[key]??key.replace(/_/g,' ')}</Text>{attachment.onFile&&<Text style={styles.docMeta}>On file · {attachment.onFile}</Text>}{attachment.jpeg&&<Image style={styles.image} resizeMode="contain" source={{uri:`data:image/jpeg;base64,${attachment.jpeg}`}}/>}</View>):<Text style={styles.muted}>No document attachments are recorded.</Text>}</View>
              {detail.review_note&&<View style={styles.section}><Text style={styles.sectionTitle}>Previous review note</Text><Text style={styles.field}>{detail.review_note}</Text></View>}
              {item.status==='Pending'?<View style={styles.section}><Text style={styles.sectionTitle}>Review decision</Text><TextInput style={styles.note} value={notes[item.id]??''} onChangeText={value=>setNotes(current=>({...current,[item.id]:value}))} maxLength={500} multiline placeholder="Next steps or corrections needed"/><View style={styles.decisionRow}><TouchableOpacity style={[styles.decision,{backgroundColor:C.primary}]} disabled={saving===item.id||!(notes[item.id]??'').trim()} onPress={()=>void decide(item,'Endorsed')}><Ionicons name="checkmark-circle-outline" size={17} color="#FFF"/><Text style={styles.decisionText}>{saving===item.id?'Saving…':'Mark endorsed to PhilHealth'}</Text></TouchableOpacity><TouchableOpacity style={[styles.decision,{backgroundColor:C.dangerSoft}]} disabled={saving===item.id||!(notes[item.id]??'').trim()} onPress={()=>void decide(item,'Returned')}><Ionicons name="arrow-undo-outline" size={17} color={C.danger}/><Text style={[styles.decisionText,{color:C.danger}]}>Return for corrections</Text></TouchableOpacity></View></View>:<View style={styles.section}><Text style={styles.muted}>{item.status==='Endorsed'?'This application has been endorsed to PhilHealth.':'This application was returned to the applicant.'}</Text></View>}
              <View style={styles.actionsRow}><TouchableOpacity style={styles.exportButton} onPress={()=>void printPmrf(detail)} accessibilityRole="button"><Ionicons name="print-outline" size={16} color={C.primaryDark}/><Text style={styles.exportButtonText}>Print / export PDF</Text></TouchableOpacity><TouchableOpacity style={[styles.exportButton,styles.exportButtonAlt]} onPress={()=>void previewPmrf(detail)} accessibilityRole="button"><Ionicons name="open-outline" size={16} color={C.inkSoft}/><Text style={[styles.exportButtonText,{color:C.inkSoft}]}>Open form in tab</Text></TouchableOpacity></View>
            </>}
          </>}
        </View>;
      })}
      <View style={styles.pagination}>{offset>0&&<TouchableOpacity style={styles.pageButton} onPress={()=>void load(Math.max(0,offset-50))}><Text style={styles.pageText}>Previous</Text></TouchableOpacity>}{hasMore&&<TouchableOpacity style={styles.pageButton} onPress={()=>void load(offset+50)}><Text style={styles.pageText}>Next page</Text></TouchableOpacity>}</View>
      <Text style={styles.footer}>AUREA · Municipality of Pateros · {user?.firstName||'Admin'}</Text>
    </ScrollView>
  </SafeAreaView>;
}

function formLabel(key:string){
  const base=labels[key]; if(base)return base;
  const dependent=key.match(/^dependent(\d+)_(.+)$/);
  return dependent?`Dependent ${Number(dependent[1])+1} · ${dependent[2].replace(/([A-Z])/g,' $1').replace(/^./,char=>char.toUpperCase())}`:key;
}
const pmrfGroups:[string,string[]][]=[
  ['I. Personal details',['lastName','firstName','nameExtension','middleName','motherMaidenName','spouse','dateOfBirth','placeOfBirth','sex','civilStatus','citizenship','philSysId','tin']],
  ['II. Address and contact details',['permanentAddress','mailingAddress','mailingSameAsPermanent','homePhone','mobileNumber','businessPhone','email']],
  ['IV. Member type and income',['memberType','profession','monthlyIncome','proofOfIncome','philHealthNumber','preferredProvider']],
];
const amendmentDetails=[
  {flag:'amendmentChangeName',label:'Change/correction of name',from:'amendmentNameFrom',to:'amendmentNameTo'},
  {flag:'amendmentCorrectBirthDate',label:'Correction of date of birth',from:'amendmentBirthDateFrom',to:'amendmentBirthDateTo'},
  {flag:'amendmentCorrectSex',label:'Correction of sex',from:'amendmentSexFrom',to:'amendmentSexTo'},
  {flag:'amendmentChangeCivilStatus',label:'Change of civil status',from:'amendmentCivilStatusFrom',to:'amendmentCivilStatusTo'},
  {flag:'amendmentUpdatePersonalInfo',label:'Update personal information/address/contact',from:'amendmentPersonalInfoFrom',to:'amendmentPersonalInfoTo'},
];
function meaningful(value?:string){return !!value?.trim()&&!['none','null','undefined','n/a'].includes(value.trim().toLowerCase());}
function PMRFDetails({form}:{form:Record<string,string>}){
  const dependents=new Map<number,[string,string][]>();
  Object.entries(form).forEach(([key,value])=>{
    const match=key.match(/^dependent(\d+)_(.+)$/);
    if(!match||!meaningful(value))return;
    const index=Number(match[1]); const entries=dependents.get(index)??[];
    entries.push([match[2],value]); dependents.set(index,entries);
  });
  const amendmentRows=amendmentDetails.filter(item=>form[item.flag]==='true');
  const showAmendments=form.purpose==='Updating / Amendment'||amendmentRows.length>0;
  return <View style={styles.pmrfWrap}>
    <View style={styles.pmrfHeader}><View style={styles.pmrfIcon}><Ionicons name="document-text-outline" size={19} color={C.primary}/></View><View style={{flex:1}}><Text style={styles.pmrfTitle}>Digital PMRF</Text><Text style={styles.pmrfSubtitle}>{meaningful(form.purpose)?form.purpose:'Member registration details'}</Text></View></View>
    {pmrfGroups.map(([title,keys])=>{
      const entries=keys.filter(key=>meaningful(form[key])).map(key=>[key,form[key]] as [string,string]);
      if(!entries.length)return null;
      return <View key={title} style={styles.pmrfSection}><Text style={styles.pmrfSectionTitle}>{title}</Text><View style={styles.pmrfGrid}>{entries.map(([key,value])=><View key={key} style={styles.pmrfField}><Text style={styles.pmrfLabel}>{formLabel(key)}</Text><Text style={styles.pmrfValue}>{value==='true'?'Yes':value}</Text></View>)}</View></View>;
    })}
    <View style={styles.pmrfSection}><Text style={styles.pmrfSectionTitle}>III. Declaration of dependents</Text>{dependents.size?Array.from(dependents.entries()).sort(([a],[b])=>a-b).map(([index,entries])=><View key={index} style={styles.dependentCard}><Text style={styles.dependentTitle}>Dependent {index+1}</Text><View style={styles.pmrfGrid}>{entries.map(([key,value])=><View key={key} style={styles.pmrfField}><Text style={styles.pmrfLabel}>{formLabel(`dependent${index}_${key}`)}</Text><Text style={styles.pmrfValue}>{value==='true'?'Yes':value}</Text></View>)}</View></View>):<Text style={styles.pmrfEmpty}>No dependents listed.</Text>}</View>
    {showAmendments&&<View style={styles.pmrfSection}><Text style={styles.pmrfSectionTitle}>V. Updating / amendment</Text>{amendmentRows.length?amendmentRows.map(item=>{
      const from=form[item.from],to=form[item.to];
      return <View key={item.flag} style={styles.amendmentCard}><Text style={styles.dependentTitle}>{item.label}</Text><View style={styles.pmrfGrid}>{meaningful(from)&&<View style={styles.pmrfField}><Text style={styles.pmrfLabel}>FROM</Text><Text style={styles.pmrfValue}>{from}</Text></View>}{meaningful(to)&&<View style={styles.pmrfField}><Text style={styles.pmrfLabel}>TO</Text><Text style={styles.pmrfValue}>{to}</Text></View>}</View>{!meaningful(from)&&!meaningful(to)&&<Text style={styles.pmrfEmpty}>No FROM/TO values provided.</Text>}</View>;
    }):<Text style={styles.pmrfEmpty}>No amendment items selected.</Text>}</View>}
  </View>;
}
function Metric({value,label,gold}:{value:number;label:string;gold?:boolean}){return <View style={styles.metric}><Text style={[styles.metricValue,gold&&{color:'#F2C879'}]}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;}
function Badge({text}:{text:string}){return <View style={styles.badge}><Text style={styles.badgeText}>{text}</Text></View>;}
function Detail({label,value,wide}:{label:string;value?:string|null;wide?:boolean}){return <View style={[styles.detail,wide&&{width:'100%'}]}><Text style={styles.detailLabel}>{label}</Text><Text style={styles.detailValue}>{value||'—'}</Text></View>;}

const C={bg:'#F3F6EF',card:'#FFFFFF',ink:'#132018',inkSoft:'#3E5246',inkFaint:'#71857A',primary:'#1F5C3E',primaryDark:'#0F3323',primarySoft:'#DCEFE3',gold:'#C4892E',goldSoft:'#FBF0DA',line:'#E0E9DC',danger:'#B3432E',dangerSoft:'#FBE7E2',good:'#2E7A50',goodSoft:'#E1F2E7'};
const cardShadow=Platform.select({web:{boxShadow:'0 1px 2px rgba(19,32,26,0.06), 0 6px 16px rgba(19,32,26,0.05)'} as object,default:{shadowColor:'#13201A',shadowOpacity:0.07,shadowRadius:10,shadowOffset:{width:0,height:3},elevation:2}});
const styles=StyleSheet.create({
  safe:{flex:1,backgroundColor:C.bg},container:{padding:20,paddingBottom:44,maxWidth:Platform.OS==='web'?undefined:760,width:'100%',alignSelf:'center'},
  header:{flexDirection:'row',alignItems:'center',gap:12,marginBottom:20},back:{width:42,height:42,borderRadius:14,backgroundColor:C.card,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:C.line},headerCopy:{flex:1},
  title:{fontFamily:'FraunTitle',fontSize:26,color:C.ink},subtitle:{fontFamily:'InterBody',fontSize:12,lineHeight:17,color:C.inkSoft,marginTop:2},refresh:{width:42,height:42,borderRadius:14,backgroundColor:C.primarySoft,alignItems:'center',justifyContent:'center'},
  summary:{flexDirection:'row',alignItems:'center',backgroundColor:C.primaryDark,borderRadius:22,paddingVertical:20,paddingHorizontal:20,marginBottom:18,...cardShadow},metric:{minWidth:70},metricValue:{fontFamily:'FraunTitle',fontSize:30,color:C.card},metricLabel:{fontFamily:'InterBody',fontSize:11,color:'rgba(255,255,255,0.7)',marginTop:2},divider:{width:1,height:42,backgroundColor:'rgba(255,255,255,0.2)',marginHorizontal:16},summaryIcon:{marginLeft:'auto'},
  filters:{gap:8,paddingBottom:14},filter:{flexDirection:'row',alignItems:'center',gap:8,borderWidth:1,borderColor:C.line,borderRadius:20,paddingLeft:14,paddingRight:8,paddingVertical:7,backgroundColor:C.card},filterActive:{backgroundColor:C.primary,borderColor:C.primary},filterText:{fontFamily:'InterBody',fontSize:13,color:C.inkSoft},filterTextActive:{color:C.card,fontWeight:'700'},filterCount:{minWidth:22,height:22,borderRadius:11,paddingHorizontal:6,backgroundColor:C.bg,alignItems:'center',justifyContent:'center'},filterCountText:{fontFamily:'InterBody',fontSize:11,fontWeight:'700',color:C.inkSoft},filterCountActive:{backgroundColor:C.primarySoft},
  loader:{padding:30},error:{alignItems:'center',gap:8,backgroundColor:C.dangerSoft,borderRadius:18,padding:22,marginBottom:14},errorText:{fontFamily:'InterBody',fontSize:13,color:C.danger,textAlign:'center'},retry:{marginTop:4,backgroundColor:C.danger,borderRadius:999,paddingHorizontal:18,paddingVertical:9,fontFamily:'InterBody',fontWeight:'700',color:'#FFF',fontSize:13},empty:{alignItems:'center',backgroundColor:C.card,borderRadius:20,padding:34,borderWidth:1,borderColor:C.line},emptyIcon:{width:58,height:58,borderRadius:29,backgroundColor:C.primarySoft,alignItems:'center',justifyContent:'center'},emptyTitle:{fontFamily:'InterBody',fontWeight:'700',fontSize:16,color:C.ink,marginTop:12},emptyText:{fontFamily:'InterBody',fontSize:13,lineHeight:19,color:C.inkFaint,textAlign:'center',marginTop:5},
  card:{backgroundColor:C.card,borderRadius:20,padding:16,marginBottom:14,borderWidth:1,borderColor:C.line,borderLeftWidth:5,overflow:'hidden',...cardShadow},cardHead:{flexDirection:'row',alignItems:'center',gap:12},avatar:{width:44,height:44,borderRadius:22,backgroundColor:C.primarySoft,alignItems:'center',justifyContent:'center'},avatarText:{fontFamily:'InterBody',fontWeight:'800',fontSize:14,color:C.primaryDark},name:{fontFamily:'InterBody',fontWeight:'700',fontSize:16,color:C.ink},meta:{fontFamily:'InterBody',fontSize:12,color:C.inkFaint,marginTop:2},right:{alignItems:'flex-end',gap:6},pill:{flexDirection:'row',alignItems:'center',gap:4,borderRadius:999,paddingHorizontal:9,paddingVertical:4},pillText:{fontFamily:'InterBody',fontSize:11,fontWeight:'700'},chips:{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:12},badge:{borderRadius:8,paddingHorizontal:9,paddingVertical:5,backgroundColor:C.primarySoft},badgeText:{fontFamily:'InterBody',fontWeight:'700',fontSize:11,color:C.primaryDark},
  progressTrack:{height:5,borderRadius:3,backgroundColor:'#EEF2EB',marginTop:12,overflow:'hidden'},progressFill:{height:5,borderRadius:3},grid:{flexDirection:'row',flexWrap:'wrap',gap:14,backgroundColor:'#F8FAF6',borderRadius:14,padding:14,marginTop:16},detail:{width:'47%'},detailLabel:{fontFamily:'InterBody',fontSize:11,color:C.inkFaint},detailValue:{fontFamily:'InterBody',fontSize:13,fontWeight:'600',color:C.ink,marginTop:3},section:{borderTopWidth:1,borderTopColor:C.line,marginTop:16,paddingTop:14},sectionTitle:{fontFamily:'InterBody',fontSize:13,fontWeight:'700',color:C.ink,marginBottom:8},field:{fontFamily:'InterBody',fontSize:13,lineHeight:20,color:C.inkSoft,paddingVertical:3},muted:{fontFamily:'InterBody',fontSize:13,color:C.inkFaint},doc:{borderWidth:1,borderColor:C.line,borderRadius:13,padding:12,marginTop:8},docTitle:{fontFamily:'InterBody',fontSize:13,fontWeight:'700',color:C.ink},docMeta:{fontFamily:'InterBody',fontSize:12,color:C.inkFaint,marginTop:5},image:{width:'100%',height:260,marginTop:8,backgroundColor:C.bg},note:{minHeight:92,borderWidth:1,borderColor:C.line,borderRadius:12,backgroundColor:C.bg,padding:12,fontFamily:'InterBody',fontSize:13,lineHeight:19,color:C.ink,textAlignVertical:'top'},decisionRow:{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:10},decision:{flexDirection:'row',alignItems:'center',gap:7,borderRadius:12,paddingHorizontal:14,paddingVertical:10},decisionText:{fontFamily:'InterBody',fontSize:12,fontWeight:'700',color:'#FFF'},actionsRow:{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:14,borderTopWidth:1,borderTopColor:C.line,paddingTop:14},exportButton:{flexDirection:'row',alignItems:'center',gap:8,backgroundColor:C.primarySoft,borderRadius:14,paddingVertical:11,paddingHorizontal:14},exportButtonAlt:{backgroundColor:'#E8EDE9'},exportButtonText:{fontFamily:'InterBody',fontSize:13,fontWeight:'700',color:C.primaryDark},pagination:{flexDirection:'row',justifyContent:'flex-end',gap:8,marginTop:4},pageButton:{backgroundColor:C.primarySoft,borderRadius:12,paddingVertical:10,paddingHorizontal:14},pageText:{fontFamily:'InterBody',fontSize:13,fontWeight:'700',color:C.primaryDark},categoryBadge:{borderRadius:8,paddingHorizontal:9,paddingVertical:5,backgroundColor:C.primarySoft},categoryText:{fontFamily:'InterBody',fontWeight:'700',fontSize:11,color:C.primaryDark},footer:{textAlign:'center',fontFamily:'InterBody',fontSize:11,color:C.inkFaint,marginTop:18},
  pmrfWrap:{backgroundColor:'#F8FAF6',borderWidth:1,borderColor:C.line,borderRadius:16,padding:14,gap:13},pmrfHeader:{flexDirection:'row',alignItems:'center',gap:10},pmrfIcon:{width:38,height:38,borderRadius:12,backgroundColor:C.primarySoft,alignItems:'center',justifyContent:'center'},pmrfTitle:{fontFamily:'InterBody',fontSize:16,fontWeight:'700',color:C.ink},pmrfSubtitle:{fontFamily:'InterBody',fontSize:12,color:C.inkFaint,marginTop:2},pmrfSection:{borderTopWidth:1,borderTopColor:C.line,paddingTop:12,gap:8},pmrfSectionTitle:{fontFamily:'InterBody',fontSize:13,fontWeight:'700',color:C.primaryDark},pmrfGrid:{flexDirection:'row',flexWrap:'wrap',gap:8},pmrfField:{width:'48%',minWidth:150,backgroundColor:C.card,borderWidth:1,borderColor:C.line,borderRadius:11,padding:10},pmrfLabel:{fontFamily:'InterBody',fontSize:11,color:C.inkFaint,marginBottom:4},pmrfValue:{fontFamily:'InterBody',fontSize:13,lineHeight:18,fontWeight:'600',color:C.inkSoft},dependentCard:{backgroundColor:C.card,borderWidth:1,borderColor:C.line,borderRadius:12,padding:10,gap:8,marginTop:2},dependentTitle:{fontFamily:'InterBody',fontSize:13,fontWeight:'700',color:C.ink},amendmentCard:{backgroundColor:C.card,borderWidth:1,borderColor:C.line,borderRadius:12,padding:10,gap:8},pmrfEmpty:{fontFamily:'InterBody',fontSize:12,color:C.inkFaint},
});

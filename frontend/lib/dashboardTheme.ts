import { Platform, StyleSheet } from 'react-native';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from './appTheme';

function shadow(color: string, opacity: number, radius = 14, height = 6) {
  return Platform.select({
    ios: { shadowColor: color, shadowOpacity: opacity, shadowRadius: radius, shadowOffset: { width: 0, height } },
    android: { elevation: Math.round(radius * 0.6) },
    default: {},
  });
}

export const C = {
  bg: '#F2F6F1', card: '#FFFFFF', ink: '#0F1F16', inkSoft: '#41564A', inkFaint: '#7A8E83',
  primary: '#1F5C3E', primaryDark: '#0C2E20', primaryMid: '#2E7A50', primaryBright: '#5FC28A',
  primarySoft: '#DDF1E4', gold: '#D79A35', goldDark: '#7E5417', goldSoft: '#FCF1DB',
  white: '#FFFFFF', line: '#E1EADF', lineSoft: '#EDF3EA', danger: '#B3432E',
  dangerSoft: '#FDECEA', accent: '#1F5C3E',
};
const darkColors = { ...C, ...DARK_SURFACES, danger: '#FFAB9C', dangerSoft: '#3E2925' };
type DashboardColors = Pick<typeof darkColors, keyof typeof C>;

// One rhythm everywhere: 16px gaps, 20px card corners, 1px borders.
const GAP = 16;
const R = 20;

const createStyles = (C: DashboardColors, dark: boolean) => {
  const row = { flexDirection: 'row', alignItems: 'center' } as const;
  const between = { ...row, justifyContent: 'space-between' } as const;
  const center = { alignItems: 'center', justifyContent: 'center' } as const;
  const card = { backgroundColor: C.card, borderRadius: R, borderWidth: 1, borderColor: C.line } as const;
  const box = (size: number, radius: number) => ({ width: size, height: size, borderRadius: radius, ...center });
  const body = (fontSize: number, color: string, fontWeight: '400' | '600' | '700' | '800' = '400') =>
    ({ fontFamily: 'InterBody', fontSize, color, fontWeight });
  const title = (fontSize: number, color: string) => ({ fontFamily: 'FraunTitle', fontSize, color });
  const strong = dark ? C.accent : C.primaryDark;
  const glass = 'rgba(255,255,255,0.12)';

  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    scroll: { flex: 1 },
    container: { width: '100%', maxWidth: 1200, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 },
    pressed: { opacity: 0.75, transform: [{ scale: 0.98 }] },

    // Header
    header: { ...between, backgroundColor: C.primaryDark, borderRadius: R, padding: GAP, marginTop: 4, marginBottom: GAP },
    headerMobile: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
    brand: { ...row, flex: 1 },
    brandMobile: { width: '100%', minWidth: 0 },
    logoGrad: { ...box(46, 14), marginRight: 12 },
    headerEyebrow: { ...body(10, C.gold, '700'), letterSpacing: 0.6 },
    h1: { ...title(23, C.white), lineHeight: 27 },
    brandSub: body(12, '#B8CEC0'),
    headerActions: { flexDirection: 'row', gap: 10 },
    headerActionsMobile: { alignSelf: 'flex-end' },
    iconBtn: { ...box(44, 22), backgroundColor: glass },

    // Super admin hero
    adminHero: { backgroundColor: C.primaryDark, borderRadius: R, marginTop: 4, marginBottom: GAP, overflow: 'hidden' },
    superWelcome: { padding: GAP, backgroundColor: C.primaryDark },
    superWelcomeTop: { ...row, gap: 12 },
    superWelcomeEyebrow: { ...body(10, C.gold, '700'), letterSpacing: 0.8 },
    superWelcomeTitle: { ...title(23, C.white), marginTop: 3 },
    superWelcomeSub: { ...body(12, 'rgba(255,255,255,0.7)'), marginTop: 3 },
    consoleStatus: { ...row, gap: 6, padding: 9, borderRadius: 12, backgroundColor: glass },
    statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#76D69A' },
    consoleStatusText: body(11, '#D5F1DE', '700'),
    superWelcomeFooter: { ...between, marginTop: GAP, paddingTop: 12, borderTopWidth: 1, borderTopColor: glass },
    superWelcomeFooterText: body(11, 'rgba(255,255,255,0.62)'),

    // Welcome banner
    bannerWrap: { marginBottom: GAP, borderRadius: R },
    banner: { borderRadius: R, padding: 24, overflow: 'hidden' },
    blobA: { position: 'absolute', width: 220, height: 220, borderRadius: 110, backgroundColor: 'rgba(95,194,138,0.16)', top: -90, right: -70 },
    blobB: { position: 'absolute', width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(215,154,53,0.14)', bottom: -60, left: -40 },
    bannerTop: { ...between, gap: 12 },
    bannerLeft: { flex: 1, minWidth: 0 },
    bannerArt: { alignSelf: 'flex-end', marginBottom: -24 },
    rolePill: { ...row, alignSelf: 'flex-start', gap: 5, backgroundColor: glass, borderRadius: R, paddingVertical: 5, paddingHorizontal: 11, marginBottom: GAP },
    rolePillTxt: body(11.5, C.white, '600'),
    bannerGreeting: body(13.5, 'rgba(255,255,255,0.72)'),
    bannerName: { ...title(25, C.white), lineHeight: 30, marginTop: 2 },
    bannerEmail: { ...body(12, 'rgba(255,255,255,0.6)'), marginTop: 4 },
    bannerDate: { ...body(12, C.primaryBright, '600'), marginTop: 6 },

    // Emergency
    urgentEmergencyCard: { ...card, borderColor: C.danger, padding: GAP, marginBottom: GAP },
    urgentEmergencyCardActive: { backgroundColor: C.dangerSoft },
    urgentEmergencyHeader: { ...row, gap: 12 },
    urgentEmergencyIcon: { ...box(44, 14), backgroundColor: C.dangerSoft },
    urgentEmergencyIconQuiet: { backgroundColor: C.primarySoft },
    urgentEmergencyEyebrow: { ...body(10, C.danger, '800'), letterSpacing: 0.8 },
    urgentEmergencyTitle: { ...title(20, C.ink), lineHeight: 26 },
    urgentEmergencyCount: { ...box(34, 17), backgroundColor: C.danger },
    urgentEmergencyCountText: body(15, C.white, '800'),
    urgentEmergencyList: { marginTop: 12, borderTopWidth: 1, borderTopColor: C.line },
    urgentEmergencyReport: { ...row, minHeight: 58, gap: 12, borderBottomWidth: 1, borderBottomColor: C.line },
    urgentEmergencyReportName: body(14, C.ink, '800'),
    urgentEmergencyMeta: { ...body(12, C.inkSoft), lineHeight: 18, marginTop: 5 },
    urgentEmergencyOpen: { ...row, justifyContent: 'center', minHeight: 44, gap: 9, borderRadius: 12, backgroundColor: C.danger, marginTop: 12 },
    urgentEmergencyOpenText: body(14, dark ? '#2A120D' : C.white, '800'),
    urgentEmergencyRetry: { ...body(13, C.danger, '700'), paddingTop: 12, textAlign: 'center' },

    // Pending transactions: even tile grid
    pendingServiceSection: { ...card, padding: GAP, marginBottom: GAP },
    pendingHeader: { ...between, marginBottom: GAP },
    pendingEyebrow: { ...body(10, C.inkFaint, '700'), letterSpacing: 0.8 },
    pendingTitle: { ...title(34, strong), lineHeight: 40 },
    pendingBadge: { ...row, gap: 6, borderRadius: 14, backgroundColor: C.primaryDark, paddingHorizontal: 10, paddingVertical: 8 },
    pendingBadgeText: body(11, C.white, '700'),
    pendingFilters: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    pendingFilter: { ...row, flexGrow: 1, flexBasis: 150, minHeight: 52, gap: 8, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, paddingHorizontal: 12 },
    pendingFilterActive: { backgroundColor: C.primaryDark, borderColor: C.primaryDark },
    pendingFilterText: { ...body(12, C.inkSoft, '700'), flex: 1 },
    pendingFilterTextActive: { color: C.white },
    pendingFilterCount: { ...center, minWidth: 24, height: 24, borderRadius: 12, backgroundColor: C.lineSoft },
    pendingFilterCountActive: { backgroundColor: glass },
    pendingFilterCountText: body(11, strong, '800'),
    pendingFilterCountTextActive: { color: C.white },

    // Category alert
    categoryAlert: { ...row, gap: 12, backgroundColor: C.goldSoft, borderWidth: 1, borderColor: C.gold, borderRadius: R, padding: GAP, marginBottom: GAP },
    categoryAlertIcon: { ...box(42, 14), backgroundColor: C.card },
    categoryAlertTitle: body(15, C.ink, '800'),
    categoryAlertBody: { ...body(12, C.inkSoft), marginTop: 3 },
    categoryAlertNames: { ...body(11, C.goldDark, '700'), marginTop: 6 },

    // Operations
    operationsSection: { marginBottom: GAP },
    sectionHeading: { ...between, marginBottom: 12 },
    operationsTitle: title(20, C.ink),
    operationsSub: { ...body(12, C.inkFaint), marginTop: 2 },
    actionGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 12 },
    operationCard: { ...card, ...row, flexGrow: 1, flexBasis: 260, minHeight: 88, gap: 12, padding: GAP },
    actionIcon: box(38, 12),
    actionTitle: body(13, C.ink, '700'),
    actionDesc: { ...body(11, C.inkFaint), marginTop: 3 },

    // Sections and maps
    sectionHead: { flexDirection: 'row', alignItems: 'flex-end', minHeight: 64, marginBottom: 12 },
    sectionTitle: title(21, C.ink),
    sectionSub: { ...body(12.5, C.inkSoft), lineHeight: 18, marginTop: 4 },
    mapsLayout: { gap: GAP, marginBottom: 8 },
    mapsLayoutWide: { flexDirection: 'row', alignItems: 'stretch' },
    mapSection: { flex: 1, minWidth: 0 },
    mapCard: { ...card, flexGrow: 1, overflow: 'hidden', marginBottom: GAP },
    mapFrame: { height: 400, backgroundColor: '#E3ECE1' },
    map: { height: 400, width: '100%' },
    mapLoading: { ...center, flex: 1, gap: 8 },
    mapLoadingTxt: body(12.5, C.inkSoft),
    mapBadge: { ...row, position: 'absolute', top: 12, left: 12, gap: 5, backgroundColor: C.card, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, ...shadow(C.ink, 0.15, 6, 2) },
    mapBadgeTxt: body(11.5, strong, '600'),
    rankList: { paddingHorizontal: GAP, paddingTop: GAP, gap: 12 },
    rankRow: { ...row, gap: 10 },
    rankName: { ...body(12.5, C.ink, '600'), width: 108 },
    rankTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: C.lineSoft, overflow: 'hidden' },
    rankFill: { height: 10, borderRadius: 5 },
    rankCount: { ...body(12.5, strong, '700'), width: 30, textAlign: 'right' },
    rankShare: { ...body(11, C.inkFaint), width: 36, textAlign: 'right' },
    rankToggle: { ...row, justifyContent: 'center', gap: 4, paddingVertical: 8 },
    rankToggleTxt: body(12.5, C.primary, '600'),
    mapAttribution: { ...body(10.5, C.inkFaint), paddingHorizontal: GAP, paddingBottom: GAP },

    // Category map
    categoryNavigation: { ...row, paddingHorizontal: 8 },
    categoryScroll: { flex: 1, minWidth: 0 },
    categoryArrow: { ...box(36, 18), backgroundColor: C.lineSoft },
    categoryFilters: { padding: GAP, gap: 8 },
    categoryFilter: { ...row, gap: 8, paddingLeft: 14, paddingRight: 8, paddingVertical: 8, borderRadius: R, backgroundColor: C.lineSoft },
    categoryFilterActive: { backgroundColor: C.primaryDark },
    categoryFilterText: body(12, C.ink),
    categoryFilterTextActive: { color: C.white },
    categoryCount: { ...center, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: C.card },
    categoryCountActive: { backgroundColor: glass },
    categoryCountText: body(11, strong, '700'),
    categoryCountTextActive: { color: C.white },
    categoryLegend: { padding: GAP },
    categorySummary: body(13, C.ink, '600'),
    categoryGradient: { height: 8, borderRadius: 4, marginTop: 12 },
    categoryLegendLabels: { ...between, marginBottom: 8 },

    // Verification and activity
    pendingVerificationCard: { ...row, gap: 12, padding: GAP, marginBottom: GAP, borderRadius: R, backgroundColor: C.goldSoft, borderWidth: 1, borderColor: C.gold },
    pendingVerificationIcon: { ...box(40, 12), backgroundColor: C.card },
    pendingVerificationTitle: body(14, C.ink, '700'),
    pendingVerificationSub: { ...body(11.5, C.inkSoft), marginTop: 2 },
    pendingVerificationCount: title(26, C.goldDark),
    liveActivityLayout: { gap: GAP },
    liveActivityLayoutWide: { flexDirection: 'row', alignItems: 'stretch' },
    liveMembersCard: { flex: 2, minWidth: 0 },
    liveActivitySection: { flex: 1, minWidth: 0 },
    activityCard: { minHeight: 400, padding: GAP },
    activitySummary: { ...row, gap: 12, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
    activityIcon: { ...box(38, 12), backgroundColor: C.primarySoft },
    activitySummaryLabel: body(11, C.inkFaint),
    activitySummaryValue: { ...body(15, C.ink, '700'), marginTop: 2 },
    activitySummaryCount: title(26, C.primary),
    activityChart: { height: 242, flexDirection: 'row', alignItems: 'flex-end', gap: 3, paddingTop: 8 },
    activityColumn: { flex: 1, minWidth: 0, height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
    activityValue: { ...body(9, C.inkSoft, '600'), height: 18 },
    activityBarTrack: { flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center', backgroundColor: C.lineSoft, borderRadius: 6, overflow: 'hidden' },
    activityBar: { width: '72%', maxWidth: 24, borderRadius: 5 },
    activityMonth: { ...body(9, C.inkFaint), height: 20, paddingTop: 5 },
    activityFootnote: { ...body(10.5, C.inkFaint), lineHeight: 15, paddingTop: 12 },

    // Population
    populationSection: { marginBottom: 8 },
    populationCard: { ...card, overflow: 'hidden', marginBottom: 24 },
    populationSummary: { ...row, gap: 14, padding: 20, backgroundColor: C.primaryDark },
    populationSummaryIcon: { ...box(44, 14), backgroundColor: 'rgba(95,194,138,0.22)' },
    populationSummaryCopy: { flex: 1 },
    populationEyebrow: { ...body(10, C.primaryBright, '700'), letterSpacing: 0.8 },
    populationTotal: { ...title(30, C.white), lineHeight: 34 },
    populationMeta: { ...body(12, 'rgba(255,255,255,0.7)'), marginTop: 3 },
    populationColumns: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 20, padding: GAP },
    populationPanel: { flexGrow: 1, flexShrink: 1, flexBasis: 300, minWidth: 0 },
    populationPanelHeading: { ...between, gap: 8, marginBottom: 10 },
    populationPanelTitle: body(14, C.ink, '700'),
    populationPanelCaption: body(10.5, C.inkFaint),
    ageChart: { gap: GAP, paddingVertical: 5 },
    ageChartRow: { gap: 7 },
    ageChartLabel: { ...between, gap: 8 },
    populationRowName: body(12, C.inkSoft),
    populationRowValue: body(12, strong, '700'),
    populationBarTrack: { height: 11, borderRadius: 6, backgroundColor: C.lineSoft, overflow: 'hidden' },
    populationBarFill: { height: 11, borderRadius: 6, minWidth: 8 },
    populationTable: { borderWidth: 1, borderColor: C.line, borderRadius: 12, overflow: 'hidden' },
    populationTableHeader: { ...between, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: C.lineSoft },
    populationTableHeaderText: { ...body(10, C.inkFaint, '700'), textTransform: 'uppercase' },
    populationTableRow: { ...between, paddingHorizontal: 12, paddingVertical: 8, minHeight: 34, borderTopWidth: 1, borderTopColor: C.lineSoft },
    populationTableRowAlt: { backgroundColor: dark ? C.lineSoft : '#FAFCF9' },
    populationBarangayColumn: { flex: 1, paddingRight: 10 },
    populationFooter: { flexDirection: 'row', gap: 6, paddingHorizontal: GAP, paddingVertical: 12 },
    populationSource: { ...body(10.5, C.inkFaint), flex: 1, lineHeight: 15 },

    // Lists
    listCard: { ...card, overflow: 'hidden', marginBottom: 24 },
    listHeader: { padding: GAP, gap: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
    listHeaderTxt: body(12.5, C.inkSoft, '600'),
    tableHeader: { ...row, gap: 12, paddingHorizontal: GAP, paddingVertical: 10, backgroundColor: C.lineSoft },
    tableHeaderText: { ...body(10, C.inkFaint, '700'), flex: 1, textTransform: 'uppercase' },
    listRow: { ...row, gap: 12, padding: GAP },
    seniorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: GAP },
    listRowBorder: { borderBottomWidth: 1, borderBottomColor: C.lineSoft },
    avatar: { ...box(44, 22), backgroundColor: C.primarySoft },
    avatarTxt: body(14, strong, '700'),
    listName: body(14.5, C.ink, '700'),
    listSub: { ...body(12.5, C.inkSoft), marginTop: 2 },
    listMeta: { ...body(12, C.inkFaint), lineHeight: 17, marginTop: 3 },
    roleBadge: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
    roleBadgeTxt: body(11, C.ink, '700'),
    smallAction: { borderRadius: 10, backgroundColor: C.primarySoft, paddingHorizontal: 10, paddingVertical: 7 },
    smallActionText: body(11, strong, '700'),
    statsRow: { flexDirection: 'row', gap: 8 },
    statCard: { flex: 1, backgroundColor: C.lineSoft, borderRadius: 12, padding: 12 },
    statValue: title(22, strong),
    statLabel: { ...body(11, C.inkSoft), marginTop: 2 },
    seniorHeader: { padding: GAP, gap: 12, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
    searchWrap: { ...row, gap: 8, borderRadius: 14, paddingHorizontal: 14, backgroundColor: C.bg },
    searchInput: { ...body(13.5, C.ink), flex: 1, paddingVertical: Platform.OS === 'ios' ? 12 : 9 },
    filterRow: { gap: 8, paddingRight: 4 },
    filterChip: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: C.lineSoft },
    filterChipActive: { backgroundColor: C.primaryDark },
    filterChipTxt: body(12, C.inkSoft, '600'),
    filterChipTxtActive: { color: C.white },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
    chip: { ...row, gap: 4, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 },
    chipTxt: body(11, C.ink, '600'),
    skelLine: { height: 12, borderRadius: 6, backgroundColor: C.lineSoft },

    // Empty state
    empty: { alignItems: 'center', paddingVertical: 32, paddingHorizontal: 24 },
    emptyIcon: { ...box(56, 28), backgroundColor: C.primarySoft, marginBottom: 12 },
    emptyCartoon: { width: 104, height: 104, borderRadius: 52, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'flex-end', overflow: 'hidden', marginBottom: 12 },
    emptyTitle: body(15, C.ink, '700'),
    emptyHint: { ...body(13, C.inkSoft), textAlign: 'center', marginTop: 4 },

    // Footer
    footer: { marginTop: GAP, marginHorizontal: -20, marginBottom: -40, backgroundColor: dark ? C.card : '#FAFBFA', borderTopWidth: 2, borderTopColor: C.primaryDark },
    footerColumns: { padding: 24, gap: 24 },
    footerColumnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
    footerColumn: { flex: 1, alignItems: 'center', gap: 10 },
    footerLogo: { width: 100, height: 100 },
    footerAureaLogo: { width: 160, height: 100 },
    footerBrand: { ...body(14, strong, '700'), textAlign: 'center' },
    footerOffice: { ...body(12, C.inkSoft), textAlign: 'center' },
    footerMessage: { ...body(12, C.inkSoft), lineHeight: 20, textAlign: 'center', maxWidth: 380 },
    footerCopy: { ...body(11, C.inkSoft), textAlign: 'center', paddingHorizontal: 20, paddingBottom: 20 },
    footerActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 20, backgroundColor: C.primaryDark, padding: GAP },
    footerAction: { ...row, gap: 7, minHeight: 36, paddingHorizontal: 8 },
    footerActionTxt: body(12, '#FFFFFF', '600'),

    // Pop-ups
    modalBackdrop: { ...center, flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', padding: 20 },
    modalCard: { ...card, width: '100%', maxWidth: 560, padding: 20 },
    modalHeader: { ...between, marginBottom: GAP },
    modalTitle: title(22, C.ink),
    detailName: body(17, C.ink, '700'),
    detailLine: { ...body(13, C.inkSoft), lineHeight: 20, marginTop: 5 },
    modalActions: { flexDirection: 'row', gap: 10, marginTop: 18 },
    modalButton: { alignItems: 'center', backgroundColor: C.primaryDark, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
    modalButtonText: body(12, C.white, '700'),
    modalDanger: { backgroundColor: C.dangerSoft },
    modalButtonDangerText: body(12, C.danger, '700'),
    disabledButton: { opacity: 0.6 },
    starRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 18 },
    feedbackInput: { ...body(13, C.ink), minHeight: 110, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 13, textAlignVertical: 'top', marginBottom: 14 },
  });
};

const lightTheme = { C, s: createStyles(C, false) };
const darkTheme = { C: darkColors, s: createStyles(darkColors, true) };

export function useScreenTheme() {
  const { colorScheme } = useSettings();
  const dark = colorScheme === 'dark';
  return { ...(dark ? darkTheme : lightTheme), dark };
}

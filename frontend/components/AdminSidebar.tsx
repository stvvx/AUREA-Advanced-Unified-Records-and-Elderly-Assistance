import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text as NativeText, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

type Props = {
  role: 'osca admin' | 'super admin';
  userName?: string;
  active?: string;
};

export default function AdminSidebar({ role, userName, active }: Props) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const compact = width < 900;
  const superAdmin = role === 'super admin';
  const items = superAdmin
    ? [
        { key: 'Home', label: 'Home', icon: 'grid', route: '/admin-dashboard' },
        { key: 'users', label: 'Users', icon: 'people', route: '/admin-management', params: { section: 'users' } },
        { key: 'transactions', label: 'Transactions', icon: 'swap-horizontal', route: '/admin-management', params: { section: 'transactions' } },
        { key: 'seniors', label: 'Seniors', icon: 'person', route: '/admin-senior-citizens' },
        { key: 'issues', label: 'Reports & feedback', icon: 'flag', route: '/admin-management', params: { section: 'issues' } },
        { key: 'community-reports', label: 'Community reports', icon: 'flag-outline', route: '/admin-community-reports' },
        { key: 'services', label: 'Service records', icon: 'documents', route: '/admin-records' },
        { key: 'roles', label: 'Roles & access', icon: 'shield-checkmark', route: '/admin-management', params: { section: 'roles' } },
        { key: 'audit', label: 'Audit logs', icon: 'server', route: '/admin-management', params: { section: 'audit' } },
      ]
    : [
        { key: 'Home', label: 'Home', icon: 'grid', route: '/admin-dashboard' },
        { key: 'announcements', label: 'Announcements', icon: 'megaphone', route: '/admin-announcements' },
        { key: 'seniors', label: 'Senior citizens', icon: 'people', route: '/admin-senior-citizens' },
        { key: 'birthday', label: 'Birthday benefits', icon: 'gift', route: '/osca-birthday-benefits' },
        { key: 'physical', label: 'ID requests', icon: 'card', route: '/osca-physical-id' },
        { key: 'philhealth', label: 'PhilHealth', icon: 'shield-checkmark', route: '/osca-philhealth' },
        { key: 'social_pension', label: 'Social pension', icon: 'wallet', route: '/osca-social-pension' },
        { key: 'financial_assistance', label: 'Financial assistance', icon: 'cash', route: '/osca-financial-assistance' },
        { key: 'purchase_booklet', label: 'Purchase booklet', icon: 'book', route: '/osca-purchase-booklet' },
        { key: 'transfer', label: 'OSCA transfer', icon: 'swap-horizontal', route: '/osca-transfer' },
        { key: 'checkups', label: 'Checkup appointments', icon: 'calendar', route: '/admin-checkup-appointments' },
        { key: 'emergency', label: 'Emergency reports', icon: 'warning', route: '/osca-emergency' },
        { key: 'community-reports', label: 'Community reports', icon: 'flag', route: '/admin-community-reports' },
        { key: 'services', label: 'Service records', icon: 'documents', route: '/admin-records' },
        { key: 'cinema', label: 'Movie center', icon: 'film', route: '/osca-movie-center' },
        { key: 'chat', label: 'Senior chat', icon: 'chatbubbles', route: '/chat' },
      ];

  const navigate = (item: (typeof items)[number]) => {
    if ('params' in item) {
      router.push({ pathname: item.route as any, params: item.params });
    } else {
      router.push(item.route as any);
    }
  };

  return (
    <View style={[styles.sidebar, compact && styles.sidebarCompact]}>
      <View style={styles.brandRow}>
        <View style={styles.brandMark}>
          <Ionicons name="shield-checkmark" size={20} color="#FFFFFF" />
        </View>
        {!compact && (
          <View style={{ flex: 1 }}>
            <NativeText style={styles.brandName}>AUREA</NativeText>
            <NativeText style={styles.brandRole}>{superAdmin ? 'Super admin' : 'OSCA admin'}</NativeText>
          </View>
        )}
      </View>
      {!compact && <View style={styles.search}>
        <Ionicons name="search" size={15} color="#7A8E83" />
        <NativeText style={styles.searchText}>Search menu</NativeText>
      </View>}
      <ScrollView contentContainerStyle={styles.nav} showsVerticalScrollIndicator={false}>
        {items.map((item) => {
          const selected = active === item.key || (!active && item.key === 'Home');
          return (
            <Pressable
              key={item.key}
              onPress={() => navigate(item)}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={{ selected }}
              style={({ pressed }) => [styles.navItem, compact && styles.navItemCompact, selected && styles.navItemActive, pressed && styles.pressed]}
            >
              <Ionicons name={item.icon as any} size={18} color={selected ? '#FFFFFF' : '#41564A'} />
              {!compact && <NativeText style={[styles.navText, selected && styles.navTextActive]} numberOfLines={1}>{item.label}</NativeText>}
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={[styles.profile, compact && styles.profileCompact]}>
        <View style={styles.avatar}><NativeText style={styles.avatarText}>{(userName || 'A').charAt(0).toUpperCase()}</NativeText></View>
        {!compact && <View style={{ flex: 1 }}>
          <NativeText style={styles.profileName} numberOfLines={1}>{userName || 'Administrator'}</NativeText>
          <NativeText style={styles.profileRole}>{superAdmin ? 'System Administrator' : 'OSCA Administrator'}</NativeText>
        </View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 236,
    flexShrink: 0,
    borderRightWidth: 1,
    borderRightColor: '#DCE7D8',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'web' ? 16 : 24,
    paddingBottom: 14,
  },
  sidebarCompact: { width: 68, alignItems: 'center', paddingHorizontal: 8 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  brandMark: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1F5C3E' },
  brandName: { color: '#0F3323', fontSize: 16, fontWeight: '800', letterSpacing: 1 },
  brandRole: { color: '#71857A', fontSize: 10, marginTop: 1, textTransform: 'uppercase' },
  search: { height: 38, borderRadius: 10, borderWidth: 1, borderColor: '#E1EADF', alignItems: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 10, marginBottom: 12 },
  searchText: { color: '#7A8E83', fontSize: 12 },
  nav: { gap: 5, paddingBottom: 12 },
  navItem: { minHeight: 44, borderRadius: 11, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 11 },
  navItemCompact: { width: 44, justifyContent: 'center', paddingHorizontal: 0 },
  navItemActive: { backgroundColor: '#1F5C3E' },
  navText: { flex: 1, color: '#41564A', fontSize: 13, fontWeight: '700' },
  navTextActive: { color: '#FFFFFF' },
  pressed: { opacity: 0.72 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 9, borderTopWidth: 1, borderTopColor: '#E1EADF', paddingTop: 12 },
  profileCompact: { justifyContent: 'center', width: '100%' },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#174C35', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  profileName: { color: '#0F1F16', fontSize: 12, fontWeight: '800' },
  profileRole: { color: '#7A8E83', fontSize: 10, marginTop: 2 },
});

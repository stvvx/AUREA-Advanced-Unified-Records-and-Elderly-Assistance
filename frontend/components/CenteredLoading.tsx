import React from 'react';
import { ActivityIndicator, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './AppText';

type Props = {
  message?: string;
  color?: string;
  fullScreen?: boolean;
};

export default function CenteredLoading({ message = 'Loading…', color = '#1F5C3E', fullScreen = false }: Props) {
  const { height } = useWindowDimensions();
  return (
    <View style={[styles.container, { minHeight: Math.max(360, height * 0.58) }, fullScreen && styles.fullScreen]} accessibilityRole="progressbar" accessibilityLabel={message}>
      <ActivityIndicator size="large" color={color} />
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%', flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  fullScreen: { flex: 1 },
  message: { color: '#60756A', fontSize: 14, fontWeight: '600', textAlign: 'center' },
});

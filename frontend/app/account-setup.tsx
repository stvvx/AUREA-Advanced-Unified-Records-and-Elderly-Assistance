import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text, TextInput } from '../components/AppText';
import Toast from '../components/Toast';
import { completeAdminCreatedAccountSetup } from '../lib/authApi';

export default function AccountSetupScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = Array.isArray(params.token) ? params.token[0] : params.token ?? '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ visible: boolean; message: string; type: 'success' | 'error' }>({
    visible: false, message: '', type: 'error',
  });
  const showToast = (message: string, type: 'success' | 'error') => setToast({ visible: true, message, type });

  const submit = async () => {
    if (token.length < 32) return showToast('This verification link is missing or invalid. Request a new link from the login screen.', 'error');
    if (password.length < 8) return showToast('Password must be at least 8 characters.', 'error');
    if (password !== confirmPassword) return showToast('The passwords do not match.', 'error');
    setLoading(true);
    try {
      const result = await completeAdminCreatedAccountSetup({ token, password });
      showToast(result.message || 'Your password is ready. You can now sign in.', 'success');
      setTimeout(() => router.replace('/login'), 900);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not finish account setup.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={() => setToast((current) => ({ ...current, visible: false }))} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.eyebrow}>AUREA ACCOUNT</Text>
          <Text style={styles.title}>Create your password</Text>
          <Text style={styles.description}>The verification link is valid. Set a password to finish activating your account.</Text>
          <Text style={styles.label}>Password</Text>
          <TextInput
            forceLight style={styles.input} value={password} onChangeText={setPassword}
            placeholder="At least 8 characters" placeholderTextColor="#718579"
            secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
          />
          <Text style={styles.label}>Confirm password</Text>
          <TextInput
            forceLight style={styles.input} value={confirmPassword} onChangeText={setConfirmPassword}
            placeholder="Re-enter your password" placeholderTextColor="#718579"
            secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
          />
          <Pressable style={[styles.button, loading && styles.buttonBusy]} onPress={() => void submit()} disabled={loading} accessibilityRole="button">
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Create password</Text>}
          </Pressable>
          <Pressable style={styles.backButton} onPress={() => router.replace('/login')} accessibilityRole="button">
            <Text style={styles.backText}>Back to login</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F3F7F2' },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 520, alignSelf: 'center', padding: 28, borderRadius: 24, backgroundColor: '#FFFFFF', gap: 12 },
  eyebrow: { color: '#1B5E3F', fontSize: 13, fontWeight: '700', letterSpacing: 1 },
  title: { color: '#102D20', fontSize: 26, fontWeight: '700' },
  description: { color: '#526A5C', fontSize: 15, lineHeight: 22, marginBottom: 8 },
  label: { color: '#102D20', fontSize: 14, fontWeight: '600', marginTop: 4 },
  input: { minHeight: 52, borderWidth: 1, borderColor: '#D9E5D9', borderRadius: 12, paddingHorizontal: 14, color: '#102D20', backgroundColor: '#F7F9F6' },
  button: { minHeight: 52, marginTop: 12, borderRadius: 12, backgroundColor: '#174F38', alignItems: 'center', justifyContent: 'center' },
  buttonBusy: { opacity: 0.7 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  backButton: { alignSelf: 'center', padding: 10 },
  backText: { color: '#1B5E3F', fontSize: 14, fontWeight: '600' },
});

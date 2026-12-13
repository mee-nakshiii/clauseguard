import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import type { AuthResponse } from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';

interface Props {
  apiBaseUrl: string;
  sessionNotice: string | null;
  onChangeApiBaseUrl: (url: string) => Promise<void>;
  onResetApiBaseUrl: () => Promise<void>;
  onAuthenticated: (auth: AuthResponse) => Promise<void>;
}

const DEMO_ACCOUNTS = [
  { label: 'Enterprise Admin', email: 'admin@acme-demo.local' },
  { label: 'Legal Reviewer', email: 'legal@acme-demo.local' },
  { label: 'Finance Reviewer', email: 'finance@acme-demo.local' },
  { label: 'Dept Owner', email: 'owner.engineering@acme-demo.local' },
  { label: 'Consumer (ClauseLens)', email: 'consumer@clauseguard-demo.local' },
] as const;

export const LoginScreen: React.FC<Props> = ({
  apiBaseUrl,
  sessionNotice,
  onChangeApiBaseUrl,
  onResetApiBaseUrl,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('admin@acme-demo.local');
  const [password, setPassword] = useState('DemoPassword123!');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showNetwork, setShowNetwork] = useState(false);
  const [urlDraft, setUrlDraft] = useState(apiBaseUrl);
  const [healthStatus, setHealthStatus] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    setLoading(true);
    try {
      const client = new ClauseGuardApiClient({ baseUrl: apiBaseUrl });
      const res =
        mode === 'login'
          ? await client.login(email.trim(), password)
          : await client.register(email.trim(), password, fullName.trim());
      await onAuthenticated(res);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(
          `Unable to reach BFF at ${apiBaseUrl}. Verify the backend is running and reachable from this device.`
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTestConnection = async () => {
    setHealthStatus('Testing...');
    try {
      const target = urlDraft.trim().replace(/\/+$/, '');
      if (target && target !== apiBaseUrl) {
        await onChangeApiBaseUrl(target);
      }
      const client = new ClauseGuardApiClient({ baseUrl: target || apiBaseUrl });
      const h = await client.getHealth();
      setHealthStatus(`Connected (${h.status}, AI model: ${h.ai?.model ?? 'n/a'})`);
    } catch (err) {
      setHealthStatus(
        `Connection failed: ${err instanceof Error ? err.message : 'Network error'}`
      );
    }
  };

  return (
    <KeyboardAvoidingView
      style={sharedStyles.screenContainer}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{
          padding: 18,
          paddingBottom: 40,
          maxWidth: 520,
          width: '100%',
          alignSelf: 'center',
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 8,
              backgroundColor: colors.navy,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="shield-checkmark" size={20} color="#14B8A6" />
          </View>
          <View>
            <Text style={{ fontSize: 21, fontWeight: '700', color: colors.navy }}>ClauseGuard</Text>
            <Text style={sharedStyles.mutedText}>Contract intelligence. Informed decisions.</Text>
          </View>
        </View>

        {sessionNotice && (
          <View style={sharedStyles.alertAmber}>
            <Text style={{ color: colors.amber, fontSize: 13 }}>{sessionNotice}</Text>
          </View>
        )}

        {error && (
          <View style={sharedStyles.alertRed}>
            <Text style={{ color: colors.red, fontSize: 13 }}>{error}</Text>
          </View>
        )}

        <View style={sharedStyles.panel}>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
            <Pressable
              onPress={() => {
                setMode('login');
                setError(null);
              }}
              style={[
                mode === 'login' ? sharedStyles.primaryBtn : sharedStyles.secondaryBtn,
                { flex: 1 },
              ]}
            >
              <Text style={mode === 'login' ? sharedStyles.btnTextLight : sharedStyles.btnTextDark}>
                Sign In
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMode('register');
                setError(null);
              }}
              style={[
                mode === 'register' ? sharedStyles.primaryBtn : sharedStyles.secondaryBtn,
                { flex: 1 },
              ]}
            >
              <Text
                style={mode === 'register' ? sharedStyles.btnTextLight : sharedStyles.btnTextDark}
              >
                Register Consumer
              </Text>
            </Pressable>
          </View>

          {mode === 'register' && (
            <View style={{ marginBottom: 12 }}>
              <Text style={sharedStyles.sectionSubheading}>Full Name</Text>
              <TextInput
                style={sharedStyles.input}
                placeholder="Jane Doe"
                value={fullName}
                onChangeText={setFullName}
                autoCapitalize="words"
              />
            </View>
          )}

          <View style={{ marginBottom: 12 }}>
            <Text style={sharedStyles.sectionSubheading}>Email</Text>
            <TextInput
              style={sharedStyles.input}
              placeholder="name@company.com"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={{ marginBottom: 14 }}>
            <Text style={sharedStyles.sectionSubheading}>Password</Text>
            <TextInput
              style={sharedStyles.input}
              placeholder="••••••••"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
            />
          </View>

          <Pressable
            onPress={handleSubmit}
            disabled={loading}
            style={[sharedStyles.accentBtn, loading && { opacity: 0.6 }]}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={sharedStyles.btnTextLight}>
                {mode === 'login' ? 'Sign In' : 'Create Consumer Account'}
              </Text>
            )}
          </Pressable>

          {mode === 'register' && (
            <Text style={[sharedStyles.subtleText, { marginTop: 8 }]}>
              Public registration creates a personal ClauseLens consumer account only. Enterprise
              roles are assigned by organization administrators.
            </Text>
          )}
        </View>

        <View style={sharedStyles.panel}>
          <Text style={sharedStyles.sectionSubheading}>Development Demo Accounts (Fictional)</Text>
          <Text style={[sharedStyles.subtleText, { marginBottom: 10 }]}>
            Password: DemoPassword123!
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {DEMO_ACCOUNTS.map((acc) => (
              <Pressable
                key={acc.email}
                onPress={() => {
                  setMode('login');
                  setEmail(acc.email);
                  setPassword('DemoPassword123!');
                  setError(null);
                }}
                style={sharedStyles.secondaryBtn}
              >
                <Text style={sharedStyles.btnTextDark}>{acc.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={sharedStyles.panel}>
          <Pressable
            onPress={() => setShowNetwork((v) => !v)}
            style={sharedStyles.rowBetween}
          >
            <View>
              <Text style={sharedStyles.sectionSubheading}>BFF Connection</Text>
              <Text style={sharedStyles.subtleText}>{apiBaseUrl}</Text>
            </View>
            <Ionicons
              name={showNetwork ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.textMuted}
            />
          </Pressable>

          {showNetwork && (
            <View style={{ marginTop: 12 }}>
              <Text style={[sharedStyles.subtleText, { marginBottom: 6 }]}>
                Use http://&lt;laptop-LAN-IP&gt;:4000 when testing from a physical Android or iOS
                device on the same Wi-Fi, or http://10.0.2.2:4000 for Android Emulator.
              </Text>
              <TextInput
                style={[sharedStyles.input, { marginBottom: 10 }]}
                value={urlDraft}
                onChangeText={setUrlDraft}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://192.168.1.x:4000"
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable onPress={handleTestConnection} style={[sharedStyles.secondaryBtn, { flex: 1 }]}>
                  <Text style={sharedStyles.btnTextDark}>Save &amp; Test</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    await onResetApiBaseUrl();
                    setHealthStatus('Reset to default environment URL.');
                  }}
                  style={sharedStyles.secondaryBtn}
                >
                  <Text style={sharedStyles.btnTextDark}>Reset</Text>
                </Pressable>
              </View>
              {healthStatus && (
                <Text style={[sharedStyles.mutedText, { marginTop: 8 }]}>{healthStatus}</Text>
              )}
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

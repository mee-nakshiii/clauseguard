import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type { AuthResponse, AuthUser } from '@clauseguard/domain';
import { getDefaultApiBaseUrl } from './src/config/api';
import { ClauseLensScreen } from './src/screens/ClauseLensScreen';
import { ContractDetailScreen } from './src/screens/ContractDetailScreen';
import { ContractVaultScreen } from './src/screens/ContractVaultScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { RenewalCenterScreen } from './src/screens/RenewalCenterScreen';
import { ReviewApprovalsScreen } from './src/screens/ReviewApprovalsScreen';
import { VendorsScreen } from './src/screens/VendorsScreen';
import { mobileStorage } from './src/storage/tokenStorage';
import { colors } from './src/theme';
import { formatRoleLabel } from './src/utils/formatters';

type MobileTab = 'dashboard' | 'vault' | 'approvals' | 'renewals' | 'vendors' | 'clauselens';

const ENTERPRISE_TABS: Array<{
  key: MobileTab;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'dashboard', label: 'Home', icon: 'grid-outline' },
  { key: 'vault', label: 'Vault', icon: 'folder-outline' },
  { key: 'approvals', label: 'Approve', icon: 'checkbox-outline' },
  { key: 'renewals', label: 'Renew', icon: 'calendar-outline' },
  { key: 'vendors', label: 'Vendors', icon: 'business-outline' },
  { key: 'clauselens', label: 'Lens', icon: 'document-text-outline' },
];

const SCREEN_TITLES: Record<MobileTab, string> = {
  dashboard: 'Overview',
  vault: 'Contract Vault',
  approvals: 'Approvals',
  renewals: 'Renewals',
  vendors: 'Vendors',
  clauselens: 'ClauseLens',
};

function MainShell() {
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => getDefaultApiBaseUrl());
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MobileTab>('dashboard');
  const [detailContractId, setDetailContractId] = useState<string | null>(null);

  // Restore saved API override & JWT session on boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const override = await mobileStorage.getApiBaseUrlOverride();
      const effectiveUrl = override || getDefaultApiBaseUrl();
      if (!cancelled && override) {
        setApiBaseUrl(override);
      }

      const savedToken = await mobileStorage.getToken();
      if (!savedToken) {
        if (!cancelled) setBooting(false);
        return;
      }

      const savedOrgId = await mobileStorage.getOrgId();
      try {
        const client = new ClauseGuardApiClient({
          baseUrl: effectiveUrl,
          getToken: () => savedToken,
        });
        const me = await client.me();
        if (cancelled) return;
        setToken(savedToken);
        setUser(me.user);
        const resolvedOrg =
          (savedOrgId && me.user.memberships.some((m) => m.organizationId === savedOrgId)
            ? savedOrgId
            : me.user.memberships[0]?.organizationId) ?? null;
        setOrgId(resolvedOrg);
        setActiveTab(resolvedOrg ? 'dashboard' : 'clauselens');
      } catch {
        await mobileStorage.clearToken();
        await mobileStorage.clearOrgId();
        if (!cancelled) {
          setSessionNotice('Your previous session expired. Please sign in again.');
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleUnauthorized = useCallback(async () => {
    await mobileStorage.clearToken();
    await mobileStorage.clearOrgId();
    setToken(null);
    setUser(null);
    setOrgId(null);
    setDetailContractId(null);
    setSessionNotice('Your session expired or was revoked. Please sign in again.');
  }, []);

  const handleAuthenticated = async (auth: AuthResponse) => {
    await mobileStorage.setToken(auth.token);
    const firstOrg = auth.user.memberships[0]?.organizationId ?? null;
    if (firstOrg) await mobileStorage.setOrgId(firstOrg);
    else await mobileStorage.clearOrgId();
    setToken(auth.token);
    setUser(auth.user);
    setOrgId(firstOrg);
    setDetailContractId(null);
    setSessionNotice(null);
    setActiveTab(firstOrg ? 'dashboard' : 'clauselens');
  };

  const handleLogout = async () => {
    await mobileStorage.clearToken();
    await mobileStorage.clearOrgId();
    setToken(null);
    setUser(null);
    setOrgId(null);
    setDetailContractId(null);
    setSessionNotice(null);
  };

  const handleChangeApiBaseUrl = async (url: string) => {
    await mobileStorage.setApiBaseUrlOverride(url);
    setApiBaseUrl(url);
  };

  const handleResetApiBaseUrl = async () => {
    await mobileStorage.clearApiBaseUrlOverride();
    setApiBaseUrl(getDefaultApiBaseUrl());
  };

  const enterpriseClient = useMemo(
    () =>
      new ClauseGuardApiClient({
        baseUrl: apiBaseUrl,
        getToken: () => token,
        getOrganizationId: () => orgId,
        onUnauthorized: () => void handleUnauthorized(),
      }),
    [apiBaseUrl, token, orgId, handleUnauthorized]
  );

  const personalClient = useMemo(
    () =>
      new ClauseGuardApiClient({
        baseUrl: apiBaseUrl,
        getToken: () => token,
        onUnauthorized: () => void handleUnauthorized(),
      }),
    [apiBaseUrl, token, handleUnauthorized]
  );

  if (booting) {
    return (
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <ActivityIndicator size="large" color={colors.teal} />
        <Text style={{ marginTop: 10, color: colors.textMuted, fontWeight: '600' }}>
          Restoring ClauseGuard session...
        </Text>
      </SafeAreaView>
    );
  }

  if (!token || !user) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="dark" />
        <LoginScreen
          apiBaseUrl={apiBaseUrl}
          sessionNotice={sessionNotice}
          onChangeApiBaseUrl={handleChangeApiBaseUrl}
          onResetApiBaseUrl={handleResetApiBaseUrl}
          onAuthenticated={handleAuthenticated}
        />
      </SafeAreaView>
    );
  }

  const isEnterpriseUser = user.memberships.length > 0;
  const activeMembership =
    user.memberships.find((m) => m.organizationId === orgId) ?? user.memberships[0];
  const displayRole = activeMembership?.role ?? user.defaultRole;
  const visibleTabs = isEnterpriseUser
    ? ENTERPRISE_TABS
    : ENTERPRISE_TABS.filter((t) => t.key === 'clauselens');

  const openContractDetail = (id: string) => {
    setDetailContractId(id);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.navy }} edges={['top', 'bottom']}>
      <StatusBar style="light" />

      {/* Top App Bar */}
      <View
        style={{
          backgroundColor: colors.navy,
          paddingHorizontal: 16,
          paddingVertical: 11,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 16 }}>
            {detailContractId ? 'Contract Details' : SCREEN_TITLES[activeTab]}
          </Text>
          <Text style={{ color: '#CBD5E1', fontSize: 11.5 }} numberOfLines={1}>
            {formatRoleLabel(displayRole)}
            {activeMembership ? ` · ${activeMembership.organizationName}` : ' · Personal Workspace'}
          </Text>
        </View>
        <Pressable
          onPress={() => void handleLogout()}
          style={{
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.22)',
            backgroundColor: 'rgba(255,255,255,0.08)',
          }}
        >
          <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '600' }}>Sign Out</Text>
        </Pressable>
      </View>

      {/* Main Content */}
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {detailContractId && isEnterpriseUser ? (
          <ContractDetailScreen
            client={enterpriseClient}
            contractId={detailContractId}
            userRole={displayRole}
            onBack={() => setDetailContractId(null)}
          />
        ) : activeTab === 'clauselens' || !isEnterpriseUser ? (
          <ClauseLensScreen client={personalClient} />
        ) : activeTab === 'dashboard' ? (
          <DashboardScreen
            client={enterpriseClient}
            onOpenContract={openContractDetail}
            onSwitchTab={(t) => {
              setDetailContractId(null);
              setActiveTab(t);
            }}
          />
        ) : activeTab === 'vault' ? (
          <ContractVaultScreen client={enterpriseClient} onOpenContract={openContractDetail} />
        ) : activeTab === 'approvals' ? (
          <ReviewApprovalsScreen
            client={enterpriseClient}
            activeRole={displayRole}
            onOpenContract={openContractDetail}
          />
        ) : activeTab === 'renewals' ? (
          <RenewalCenterScreen client={enterpriseClient} onOpenContract={openContractDetail} />
        ) : (
          <VendorsScreen client={enterpriseClient} onOpenContract={openContractDetail} />
        )}
      </View>

      {/* Bottom Tab Navigation */}
      <View
        style={{
          flexDirection: 'row',
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingVertical: 6,
        }}
      >
        {visibleTabs.map((t) => {
          const active = !detailContractId && activeTab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => {
                setDetailContractId(null);
                setActiveTab(t.key);
              }}
              style={{
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                paddingVertical: 4,
                minHeight: 44,
              }}
            >
              <Ionicons
                name={t.icon}
                size={20}
                color={active ? colors.teal : colors.textSubtle}
              />
              <Text
                style={{
                  fontSize: 10.5,
                  marginTop: 2,
                  fontWeight: active ? '700' : '500',
                  color: active ? colors.navy : colors.textSubtle,
                }}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MainShell />
    </SafeAreaProvider>
  );
}

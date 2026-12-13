import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type { Contract } from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import { formatContractStatus, formatMoney } from '../utils/formatters';

interface Props {
  client: ClauseGuardApiClient;
  onOpenContract: (contractId: string) => void;
}

const STATUS_FILTERS = [
  { key: '', label: 'All' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'IN_REVIEW', label: 'In Review' },
  { key: 'DRAFT', label: 'Draft' },
] as const;

export const ContractVaultScreen: React.FC<Props> = ({ client, onOpenContract }) => {
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadContracts = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await client.listContracts({
          search: search.trim() || undefined,
          status: statusFilter || undefined,
        });
        setContracts(res.contracts);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load contracts.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, search, statusFilter]
  );

  useEffect(() => {
    void loadContracts();
  }, [loadContracts]);

  return (
    <View style={sharedStyles.screenContainer}>
      <View
        style={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 10,
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <TextInput
          style={sharedStyles.input}
          placeholder="Search contract title, number, or vendor..."
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
        />
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.key;
            return (
              <Pressable
                key={f.key || 'all'}
                onPress={() => setStatusFilter(f.key)}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: active ? colors.teal : colors.borderStrong,
                  backgroundColor: active ? colors.tealSoft : colors.surface,
                }}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: '600',
                    color: active ? colors.tealHover : colors.textMuted,
                  }}
                >
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={sharedStyles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadContracts(true)} />
        }
      >
        {error && (
          <View style={sharedStyles.alertRed}>
            <Text style={{ color: colors.red }}>{error}</Text>
          </View>
        )}

        {loading ? (
          <ActivityIndicator size="large" color={colors.teal} style={{ marginTop: 28 }} />
        ) : contracts.length === 0 ? (
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.mutedText}>No contracts matched your filter.</Text>
          </View>
        ) : (
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>Agreements ({contracts.length})</Text>
            {contracts.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => onOpenContract(c.id)}
                style={sharedStyles.dividerRow}
              >
                <View style={sharedStyles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 14 }}>
                      {c.title}
                    </Text>
                    <Text style={[sharedStyles.subtleText, { marginTop: 2 }]}>
                      {c.contractNumber} · {c.vendorName || 'Vendor'} · {c.department}
                    </Text>
                    <Text style={[sharedStyles.mutedText, { marginTop: 4 }]}>
                      {formatMoney(c.annualizedValue, c.currency)}/yr · Notice cutoff:{' '}
                      <Text style={{ color: colors.amber, fontWeight: '600' }}>
                        {c.cancellationNoticeDeadline}
                      </Text>{' '}
                      · Expiry: {c.expiryDate}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 6 }}>
                    <View style={sharedStyles.badge}>
                      <Text style={sharedStyles.badgeText}>{formatContractStatus(c.status)}</Text>
                    </View>
                    <Text style={{ color: colors.teal, fontWeight: '600', fontSize: 12.5 }}>
                      Open
                    </Text>
                  </View>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
};

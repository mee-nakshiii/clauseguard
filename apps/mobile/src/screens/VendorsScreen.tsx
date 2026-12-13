import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import type { Contract, Vendor } from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import { formatMoney } from '../utils/formatters';

interface Props {
  client: ClauseGuardApiClient;
  onOpenContract: (contractId: string) => void;
}

export const VendorsScreen: React.FC<Props> = ({ client, onOpenContract }) => {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [vRes, cRes] = await Promise.all([client.listVendors(), client.listContracts()]);
        setVendors(vRes.vendors);
        setContracts(cRes.contracts);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load vendors.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client]
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const contractsByVendor = useMemo(() => {
    const map = new Map<string, { spend: number; list: Contract[] }>();
    for (const c of contracts) {
      const entry = map.get(c.vendorId) ?? { spend: 0, list: [] };
      if (c.status === 'ACTIVE' || c.status === 'IN_REVIEW') {
        entry.spend += c.annualizedValue;
      }
      entry.list.push(c);
      map.set(c.vendorId, entry);
    }
    return map;
  }, [contracts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        (v.contactEmail || '').toLowerCase().includes(q)
    );
  }, [vendors, search]);

  return (
    <View style={sharedStyles.screenContainer}>
      <View
        style={{
          padding: 14,
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <TextInput
          style={sharedStyles.input}
          placeholder="Search vendors by name or category..."
          value={search}
          onChangeText={setSearch}
        />
      </View>

      <ScrollView
        contentContainerStyle={sharedStyles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} />
        }
      >
        {error && (
          <View style={sharedStyles.alertRed}>
            <Text style={{ color: colors.red }}>{error}</Text>
          </View>
        )}

        {loading ? (
          <ActivityIndicator size="large" color={colors.teal} style={{ marginTop: 28 }} />
        ) : filtered.length === 0 ? (
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.mutedText}>No vendors found.</Text>
          </View>
        ) : (
          filtered.map((v) => {
            const stats = contractsByVendor.get(v.id);
            return (
              <View key={v.id} style={sharedStyles.panel}>
                <View style={sharedStyles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700', fontSize: 15, color: colors.navy }}>
                      {v.name}
                    </Text>
                    <Text style={sharedStyles.subtleText}>
                      {v.category} · {v.contactEmail || 'No email'}
                    </Text>
                  </View>
                  <View style={sharedStyles.badge}>
                    <Text style={sharedStyles.badgeText}>{v.status}</Text>
                  </View>
                </View>

                <Text style={[sharedStyles.mutedText, { marginTop: 8, fontWeight: '600' }]}>
                  {stats?.list.length ?? 0} contract(s) · Active/In-Review Spend:{' '}
                  {formatMoney(stats?.spend ?? 0)}/yr
                </Text>

                {stats && stats.list.length > 0 && (
                  <View style={{ marginTop: 8 }}>
                    {stats.list.map((c) => (
                      <Pressable
                        key={c.id}
                        onPress={() => onOpenContract(c.id)}
                        style={sharedStyles.dividerRow}
                      >
                        <View style={sharedStyles.rowBetween}>
                          <Text style={{ fontWeight: '600', color: colors.navy, flex: 1 }}>
                            {c.title}
                          </Text>
                          <Text style={{ color: colors.teal, fontWeight: '600', fontSize: 12.5 }}>
                            Open Contract
                          </Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Edit3, Plus, Search, X } from 'lucide-react';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type { Contract, Vendor, VendorStatus } from '@clauseguard/domain';

interface Props {
  client: ClauseGuardApiClient;
  onOpenContract: (contractId: string) => void;
}

export const VendorDirectoryView: React.FC<Props> = ({ client, onOpenContract }) => {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedVendor, setSelectedVendor] = useState<Vendor | null>(null);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [formState, setFormState] = useState<{
    name: string;
    category: string;
    contactEmail: string;
    status: VendorStatus;
    notes: string;
  }>({
    name: '',
    category: '',
    contactEmail: '',
    status: 'ACTIVE',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [vRes, cRes] = await Promise.all([client.listVendors(), client.listContracts()]);
      setVendors(vRes.vendors);
      setContracts(cRes.contracts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load vendors.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const spendByVendor = useMemo(() => {
    const map = new Map<string, { count: number; spend: number; contracts: Contract[] }>();
    for (const c of contracts) {
      const entry = map.get(c.vendorId) ?? { count: 0, spend: 0, contracts: [] };
      entry.count += 1;
      if (c.status === 'ACTIVE' || c.status === 'IN_REVIEW') {
        entry.spend += c.annualizedValue;
      }
      entry.contracts.push(c);
      map.set(c.vendorId, entry);
    }
    return map;
  }, [contracts]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        (v.contactEmail || '').toLowerCase().includes(q)
    );
  }, [vendors, search]);

  const openCreate = () => {
    setFormState({ name: '', category: '', contactEmail: '', status: 'ACTIVE', notes: '' });
    setModalMode('create');
  };

  const openEdit = (v: Vendor) => {
    setSelectedVendor(v);
    setFormState({
      name: v.name,
      category: v.category,
      contactEmail: v.contactEmail || '',
      status: v.status,
      notes: v.notes || '',
    });
    setModalMode('edit');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (modalMode === 'create') {
        const res = await client.createVendor({
          name: formState.name,
          category: formState.category,
          contactEmail: formState.contactEmail || null,
          status: formState.status,
          notes: formState.notes || null,
        });
        setSelectedVendor(res.vendor);
      } else if (modalMode === 'edit' && selectedVendor) {
        const res = await client.updateVendor(selectedVendor.id, {
          name: formState.name,
          category: formState.category,
          contactEmail: formState.contactEmail || null,
          status: formState.status,
          notes: formState.notes || null,
        });
        setSelectedVendor(res.vendor);
      }
      setModalMode(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save vendor.');
    } finally {
      setSaving(false);
    }
  };

  const selectedMetrics = selectedVendor ? spendByVendor.get(selectedVendor.id) : undefined;

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Vendor Directory & Spend Analytics</h1>
          <p className="cg-page-subtitle">
            Manage vendor profiles and inspect aggregated annualized contract spend.
          </p>
        </div>
        <button type="button" className="cg-btn cg-btn-accent" onClick={openCreate}>
          <Plus size={14} /> Add Vendor
        </button>
      </div>

      {error && (
        <div className="cg-alert cg-alert-red" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      <div className="cg-card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Search size={16} color="var(--cg-text-subtle)" />
          <input
            className="cg-input"
            placeholder="Search vendors by name, category, or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="cg-split-pane">
        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Building2 size={16} color="var(--cg-navy)" /> Vendors ({filteredVendors.length})
            </span>
          </h2>
          {loading ? (
            <div className="cg-skeleton" style={{ height: 120 }} />
          ) : filteredVendors.length === 0 ? (
            <div className="cg-empty">No vendors match your search.</div>
          ) : (
            <div className="cg-table-wrap">
              <table className="cg-table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Category</th>
                    <th>Contracts</th>
                    <th>Annualized Spend</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredVendors.map((v) => {
                    const stats = spendByVendor.get(v.id);
                    return (
                      <tr
                        key={v.id}
                        onClick={() => setSelectedVendor(v)}
                        style={{
                          cursor: 'pointer',
                          background: selectedVendor?.id === v.id ? 'var(--cg-teal-soft)' : undefined,
                        }}
                      >
                        <td>
                          <strong>{v.name}</strong>
                          <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                            {v.contactEmail || 'No email'}
                          </div>
                        </td>
                        <td>{v.category}</td>
                        <td>{stats?.count ?? 0}</td>
                        <td>
                          ${(stats?.spend ?? 0).toLocaleString()}
                        </td>
                        <td>
                          <span
                            className={`cg-badge ${
                              v.status === 'ACTIVE'
                                ? 'cg-badge-green'
                                : v.status === 'ON_HOLD'
                                  ? 'cg-badge-amber'
                                  : 'cg-badge-red'
                            }`}
                          >
                            {v.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="cg-card">
          {!selectedVendor ? (
            <div className="cg-empty">Select a vendor to inspect associated contracts and spend.</div>
          ) : (
            <div>
              <div className="cg-card-title">
                <span>{selectedVendor.name}</span>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary cg-btn-sm"
                  onClick={() => openEdit(selectedVendor)}
                >
                  <Edit3 size={13} /> Edit
                </button>
              </div>
              <div style={{ fontSize: 13, color: 'var(--cg-text-muted)', marginBottom: 14 }}>
                <div><strong>Category:</strong> {selectedVendor.category}</div>
                <div><strong>Contact:</strong> {selectedVendor.contactEmail || '—'}</div>
                <div><strong>Notes:</strong> {selectedVendor.notes || '—'}</div>
                <div>
                  <strong>Active/In-Review Spend:</strong> $
                  {(selectedMetrics?.spend ?? 0).toLocaleString()}/yr
                </div>
              </div>
              <h3 style={{ fontSize: 13, margin: '14px 0 8px', color: 'var(--cg-navy)' }}>
                Associated Contracts ({selectedMetrics?.contracts.length ?? 0})
              </h3>
              {!selectedMetrics || selectedMetrics.contracts.length === 0 ? (
                <div className="cg-empty" style={{ padding: 16 }}>No contracts linked yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {selectedMetrics.contracts.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        border: '1px solid var(--cg-border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{c.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                          {c.contractNumber} · ${c.annualizedValue.toLocaleString()}/yr · {c.status}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="cg-btn cg-btn-primary cg-btn-sm"
                        onClick={() => onOpenContract(c.id)}
                      >
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {modalMode && (
        <div className="cg-modal-backdrop">
          <div className="cg-modal">
            <div className="cg-card-title">
              <span>{modalMode === 'create' ? 'Add Vendor' : 'Edit Vendor'}</span>
              <button
                type="button"
                className="cg-btn cg-btn-secondary cg-btn-sm"
                onClick={() => setModalMode(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="cg-field">
                <label className="cg-label">Vendor Name</label>
                <input
                  className="cg-input"
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                  required
                />
              </div>
              <div className="cg-field">
                <label className="cg-label">Category</label>
                <input
                  className="cg-input"
                  value={formState.category}
                  onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                  placeholder="Cloud Infrastructure"
                  required
                />
              </div>
              <div className="cg-field">
                <label className="cg-label">Contact Email</label>
                <input
                  type="email"
                  className="cg-input"
                  value={formState.contactEmail}
                  onChange={(e) => setFormState({ ...formState, contactEmail: e.target.value })}
                />
              </div>
              <div className="cg-field">
                <label className="cg-label">Status</label>
                <select
                  className="cg-select"
                  value={formState.status}
                  onChange={(e) =>
                    setFormState({ ...formState, status: e.target.value as VendorStatus })
                  }
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="ON_HOLD">ON_HOLD</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
              <div className="cg-field">
                <label className="cg-label">Notes</label>
                <textarea
                  className="cg-textarea"
                  rows={3}
                  value={formState.notes}
                  onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary"
                  onClick={() => setModalMode(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="cg-btn cg-btn-accent" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Vendor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

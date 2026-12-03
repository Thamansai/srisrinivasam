import React, { useEffect, useState } from 'react';
import { Eye, FileClock, RotateCcw } from 'lucide-react';
import { databaseService } from '../services/database.service.ts';
import { formatDateTime } from '../lib/format.ts';
import { ConfirmDialog, DetailDrawer, EmptyState, PageHeader, StatusTag } from '../components/ui/Primitives.tsx';
import type { ImportBatch } from '../types/domain.ts';

interface AuditEntry {
  id: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  created_at: string;
}

interface BatchRowDetail {
  id: string;
  sheet_name: string;
  row_number: number;
  destination_category: string;
  status: string;
  message: string;
}

export function ImportHistoryPage({
  onToast,
}: {
  onToast: (t: { type: 'success' | 'warning' | 'error'; message: string }) => void;
}) {
  const [tab, setTab] = useState<'batches' | 'audit'>('batches');
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ batch: ImportBatch; rows: BatchRowDetail[] } | null>(null);
  const [reversing, setReversing] = useState<ImportBatch | null>(null);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await databaseService.listImportsAndAudit();
      setBatches(data.batches);
      setAuditLogs(data.auditLogs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load import history';
      setLoadError(msg);
      onToast({ type: 'error', message: msg });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openBatch = async (id: string) => {
    try {
      const detail = await databaseService.getImportBatchDetail(id);
      setViewing({ batch: detail.batch, rows: detail.rows as BatchRowDetail[] });
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to load batch detail' });
    }
  };

  const handleReverse = async () => {
    if (!reversing) return;
    try {
      await databaseService.reverseImportBatch(reversing.id);
      onToast({ type: 'success', message: `Batch #${reversing.id.slice(0, 8)} reversed cleanly with compensating ledger movements.` });
      setReversing(null);
      await loadData();
    } catch (err) {
      onToast({ type: 'error', message: err instanceof Error ? err.message : 'Failed to reverse batch' });
    }
  };

  return (
    <div>
      <PageHeader
        title="Import & Transaction History"
        description="Full workbook traceability, row-level outcomes, duplicate hashes, safe batch reversal, and audit trail."
        tabs={
          <div className="inline-flex items-center gap-1 rounded-lg border border-[#D9DEE7] bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('batches')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'batches' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              Excel Import Batches ({batches.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'audit' ? 'bg-[#1D4ED8] text-white' : 'text-[#3D4A63] hover:bg-[#F4F6F8]'
              }`}
            >
              System Audit Log ({auditLogs.length})
            </button>
          </div>
        }
      />

      {loadError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <span>{loadError}</span>
          <button type="button" onClick={loadData} className="rounded-lg border border-[#FECACA] bg-white px-3 py-1 text-xs font-semibold">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="h-56 animate-pulse rounded-xl border border-[#D9DEE7] bg-white" />
      ) : tab === 'batches' ? (
        batches.length === 0 ? (
          <EmptyState
            icon={FileClock}
            title="No Excel imports yet"
            description="Uploaded and committed workbooks from the AI Excel Agent will appear here with full audit history."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                    <th className="px-4 py-3">Batch</th>
                    <th className="px-4 py-3">Workbook & Hash</th>
                    <th className="px-4 py-3 text-right">Imported</th>
                    <th className="px-4 py-3 text-right">Duplicates</th>
                    <th className="px-4 py-3 text-right">Rejected</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D9DEE7]/70">
                  {batches.map((b) => (
                    <tr key={b.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold">#{b.id.slice(0, 8)}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#172033]">{b.filename}</div>
                        <div className="text-xs font-mono text-[#667085]">
                          {b.file_hash.slice(0, 14)}… · {formatDateTime(b.created_at)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#166534] tabular-nums">{b.imported_rows}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[#1D4ED8] tabular-nums">{b.skipped_duplicates}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[#B42318] tabular-nums">{b.rejected_rows}</td>
                      <td className="px-4 py-3">
                        <StatusTag
                          status={b.status === 'IMPORTED' ? 'success' : b.status === 'REVERSED' ? 'neutral' : 'warning'}
                          label={b.status}
                        />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openBatch(b.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D9DEE7] px-2.5 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Rows</span>
                          </button>
                          {b.status !== 'REVERSED' && (
                            <button
                              type="button"
                              onClick={() => setReversing(b)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#FECACA] bg-[#FEF3F2] px-2.5 text-xs font-medium text-[#B42318] hover:bg-[#FEE2E2]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Reverse</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#D9DEE7] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#D9DEE7] bg-[#F4F6F8]/70 text-xs font-semibold text-[#667085]">
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/70">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-[#667085]">
                      No audit events logged yet.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((a) => (
                    <tr key={a.id} className="hover:bg-[#F4F6F8]/50">
                      <td className="px-4 py-3 text-xs text-[#667085] whitespace-nowrap">{formatDateTime(a.created_at)}</td>
                      <td className="px-4 py-3 text-xs font-medium text-[#3D4A63]">{a.actor}</td>
                      <td className="px-4 py-3 font-mono text-xs text-[#1D4ED8]">{a.action}</td>
                      <td className="px-4 py-3 text-xs text-[#172033]">{a.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DetailDrawer
        open={!!viewing}
        title={viewing ? `Import Batch #${viewing.batch.id.slice(0, 8)}` : ''}
        subtitle={viewing ? `${viewing.batch.filename} · ${viewing.rows.length} rows` : ''}
        onClose={() => setViewing(null)}
        widthClass="max-w-2xl"
      >
        {viewing && (
          <div className="space-y-3">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D9DEE7] text-[#667085]">
                  <th className="py-2">Sheet / Row</th>
                  <th className="py-2">Destination</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9DEE7]/60">
                {viewing.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 font-medium">{r.sheet_name} #{r.row_number}</td>
                    <td className="py-2 text-[#667085]">{r.destination_category}</td>
                    <td className="py-2">
                      <StatusTag
                        status={r.status === 'IMPORTED' ? 'success' : r.status === 'DUPLICATE_SKIPPED' ? 'info' : r.status === 'REVERSED' ? 'neutral' : 'danger'}
                        label={r.status}
                      />
                    </td>
                    <td className="py-2 text-[#3D4A63]">{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={!!reversing}
        title="Reverse Import Batch"
        description={
          reversing
            ? `Reversing Batch #${reversing.id.slice(0, 8)} (${reversing.filename}) will write compensating REVERSAL stock movements to restore pre-import godown balances and mark imported sales/purchases cancelled.`
            : ''
        }
        confirmLabel="Confirm Batch Reversal"
        tone="danger"
        onConfirm={handleReverse}
        onCancel={() => setReversing(null)}
      />
    </div>
  );
}

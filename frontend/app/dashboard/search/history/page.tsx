'use client';

import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { getWebSocketUrl } from '@/src/lib/wsUrl';
import { Loader2, ArrowLeft, Download, Trash2, Search, Filter, ChevronLeft, ChevronRight, CheckSquare, Square } from 'lucide-react';
import Link from 'next/link';

export default function SearchHistoryPage() {
  const queryClient = useQueryClient();
  
  // State for advanced table
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('ALL');
  const [sortBy, setSortBy] = useState('started_at');
  const [sortOrder, setSortOrder] = useState(-1);
  
  const [selectedJobs, setSelectedJobs] = useState<Set<string>>(new Set());
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['searchHistory', page, pageSize, keyword, status, sortBy, sortOrder],
    queryFn: async () => {
      const res = await api.get('/search/history', {
        params: {
          skip: page * pageSize,
          limit: pageSize,
          keyword: keyword || undefined,
          status: status || undefined,
          sort_by: sortBy,
          sort_order: sortOrder,
        }
      });
      return res.data;
    }
  });

  const jobs = data?.data || [];
  const total = data?.total || 0;
  const totalPages = Math.ceil(total / pageSize);

  // Phase 5: Real-time UI updates for active jobs without polling
  useEffect(() => {
    const activeJobs = jobs.filter((j: any) => ['RUNNING', 'PENDING'].includes(j.status));
    if (activeJobs.length === 0) return;

    const sockets: WebSocket[] = [];

    activeJobs.forEach((job: any) => {
      const jobId = job._id || job.id;
      if (!jobId) return;
      
      const finalWsUrl = getWebSocketUrl(`/api/v1/ws/search/${jobId}`);
      const ws = new WebSocket(finalWsUrl);
      
      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          const type = payload.event_type || payload.type;
          
          if (!type || type === 'heartbeat' || type === 'LOG') return;

          queryClient.setQueryData(
            ['searchHistory', page, pageSize, keyword, status, sortBy, sortOrder],
            (oldData: any) => {
              if (!oldData || !oldData.data) return oldData;
              
              let changed = false;
              const newJobs = oldData.data.map((j: any) => {
                if ((j._id || j.id) === jobId) {
                  const updated = { ...j };
                  if (type === 'new_lead' && payload.total_saved !== undefined) {
                    updated.total_leads = payload.total_saved;
                    changed = true;
                  }
                  if (type === 'SEARCH_PROGRESS' && payload.data) {
                    if (payload.data.status !== undefined) updated.status = payload.data.status;
                    if (payload.data.elapsed_time !== undefined) updated.duration_seconds = Math.floor(payload.data.elapsed_time);
                    if (payload.data.businesses_found !== undefined) updated.total_leads = payload.data.businesses_found;
                    changed = true;
                  }
                  if (type === 'SEARCH_COMPLETED') {
                    updated.status = 'COMPLETED';
                    if (payload.data?.actual_collected !== undefined) updated.actual_collected = payload.data.actual_collected;
                    if (payload.data?.requested_target !== undefined) updated.requested_target = payload.data.requested_target;
                    if (payload.data?.businesses_found !== undefined) updated.total_leads = payload.data.businesses_found;
                    changed = true;
                    // API invalidation to lock in the final state
                    setTimeout(() => queryClient.invalidateQueries({ queryKey: ['searchHistory'] }), 1000);
                  }
                  if (type === 'SEARCH_FAILED') {
                    updated.status = 'FAILED';
                    changed = true;
                  }
                  return updated;
                }
                return j;
              });
              
              return changed ? { ...oldData, data: newJobs } : oldData;
            }
          );
        } catch (err) {
          // ignore parse errors
        }
      };
      
      sockets.push(ws);
    });

    return () => {
      sockets.forEach(ws => ws.close());
    };
  }, [jobs.map((j: any) => `${j._id}-${j.status}`).join(','), page, pageSize, keyword, status, sortBy, sortOrder, queryClient]);

  const deleteMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.delete(`/search/${jobId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
      setDeletingJobId(null);
    },
    onError: () => {
      setDeletingJobId(null);
      alert('Failed to delete job.');
    }
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (jobIds: string[]) => {
      await api.post('/search/bulk-delete', { job_ids: jobIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
      setSelectedJobs(new Set());
    }
  });

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 1 ? -1 : 1);
    } else {
      setSortBy(column);
      setSortOrder(-1);
    }
  };

  const handleSelect = (id: string) => {
    const newSelected = new Set(selectedJobs);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedJobs(newSelected);
  };

  const handleSelectAll = () => {
    if (selectedJobs.size === jobs.length) {
      setSelectedJobs(new Set());
    } else {
      setSelectedJobs(new Set(jobs.map((j: any) => j._id)));
    }
  };

  const exportExcelAndDownload = async (jobId: string) => {
    const res = await api.get(`/search/${jobId}/export`, { responseType: 'blob' });
    const blob = new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leads_job_${jobId}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDeleteWithExport = async (jobId: string) => {
    setDeletingJobId(jobId);
    try {
      // Step 1 & 2: Generate and Download Excel Backup automatically
      await exportExcelAndDownload(jobId);
      
      // Step 3: Show confirmation dialog AFTER backup is secured
      setTimeout(() => {
        if (window.confirm("This action will permanently delete the selected data and cannot be undone.")) {
          // Delete MongoDB records only after confirmation
          deleteMutation.mutate(jobId);
        } else {
          setDeletingJobId(null);
        }
      }, 500); // Small timeout to allow the browser download to start before blocking the thread with confirm()
      
    } catch (e) {
      alert("Failed to export backup. Job was not deleted.");
      setDeletingJobId(null);
    }
  };

  const handleBulkDelete = () => {
    if (!window.confirm(`Are you sure you want to permanently delete ${selectedJobs.size} jobs and their leads?`)) return;
    bulkDeleteMutation.mutate(Array.from(selectedJobs));
  };

  return (
    <div className="w-full space-y-6 flex flex-col pb-12">
      {/* Header Card */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Link
            href="/dashboard/search"
            className="w-10 h-10 rounded-full bg-blue-50 hover:bg-blue-100/80 border border-blue-100/80 text-blue-600 flex items-center justify-center transition-all group shrink-0"
            title="Back to Search"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
          </Link>
          <div>
            <h1 className="text-lg lg:text-xl font-bold tracking-tight text-slate-900">Search History</h1>
            <p className="text-xs text-slate-500 mt-0.5">Review, export, and manage past lead generation jobs.</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {selectedJobs.size > 0 && (
            <button
              onClick={handleBulkDelete}
              disabled={bulkDeleteMutation.isPending}
              className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-full text-xs font-semibold flex items-center gap-1.5 border border-rose-200/80 transition-colors cursor-pointer disabled:opacity-50"
            >
              {bulkDeleteMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Bulk Delete ({selectedJobs.size})
            </button>
          )}
          <Link
            href="/dashboard/search"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm shadow-blue-600/20 transition-all"
          >
            <Search className="w-3.5 h-3.5" />
            New Search
          </Link>
        </div>
      </div>

      {/* Main History Table Card */}
      <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex-1 flex flex-col overflow-hidden">
        {/* Filter Toolbar */}
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row gap-3 flex-1">
            <div className="relative flex-1 max-w-xs">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search keywords..."
                value={keyword}
                onChange={(e) => { setKeyword(e.target.value); setPage(0); }}
                className="w-full h-10 pl-10 pr-3.5 bg-slate-50/70 focus:bg-white border border-slate-200/80 rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 transition-all"
              />
            </div>
            <div className="relative sm:w-48">
              <Filter className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <select
                value={status}
                onChange={(e) => { setStatus(e.target.value); setPage(0); }}
                className="w-full h-10 pl-9 pr-8 bg-slate-50/70 hover:bg-slate-50 focus:bg-white border border-slate-200/80 rounded-xl text-[13.5px] text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 appearance-none cursor-pointer transition-all"
              >
                <option value="ALL">All Statuses</option>
                <option value="COMPLETED">Completed</option>
                <option value="RUNNING">Running</option>
                <option value="PENDING">Pending</option>
                <option value="FAILED">Failed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          </div>

          <span className="px-3 py-1 rounded-full bg-slate-50 border border-slate-200/70 text-xs font-semibold text-slate-500 self-start sm:self-center">
            {total} {total === 1 ? 'job' : 'jobs'}
          </span>
        </div>

        {isLoading ? (
          <div className="flex-1 flex flex-col justify-center items-center py-16 gap-2.5 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
            <span className="text-xs font-medium">Loading search history...</span>
          </div>
        ) : (
          <div className="flex-1 overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/60 border-b border-slate-100">
                <tr>
                  <th className="px-5 py-3.5">
                    <button onClick={handleSelectAll} className="text-slate-400 hover:text-slate-800 cursor-pointer">
                      {selectedJobs.size === jobs.length && jobs.length > 0 ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4" />}
                    </button>
                  </th>
                  <th className="px-5 py-3.5 cursor-pointer hover:text-slate-700" onClick={() => handleSort('keyword')}>
                    Search ID
                  </th>
                  <th className="px-5 py-3.5 cursor-pointer hover:text-slate-700" onClick={() => handleSort('keyword')}>
                    Keyword / Location {sortBy === 'keyword' && (sortOrder === 1 ? '↑' : '↓')}
                  </th>
                  <th className="px-5 py-3.5 cursor-pointer hover:text-slate-700" onClick={() => handleSort('status')}>
                    Status {sortBy === 'status' && (sortOrder === 1 ? '↑' : '↓')}
                  </th>
                  <th className="px-5 py-3.5 cursor-pointer hover:text-slate-700" onClick={() => handleSort('total_leads')}>
                    Collected / Target {sortBy === 'total_leads' && (sortOrder === 1 ? '↑' : '↓')}
                  </th>
                  <th className="px-5 py-3.5 cursor-pointer hover:text-slate-700" onClick={() => handleSort('duration_seconds')}>
                    Duration {sortBy === 'duration_seconds' && (sortOrder === 1 ? '↑' : '↓')}
                  </th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((job: any) => {
                  const jobId = job._id || job.id || job.job_id;
                  return (
                    <tr key={jobId} className={`transition-colors ${selectedJobs.has(jobId) ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}`}>
                      <td className="px-5 py-3.5">
                        <button onClick={() => handleSelect(jobId)} className="text-slate-400 hover:text-slate-800 cursor-pointer">
                          {selectedJobs.has(jobId) ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4" />}
                        </button>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <Link
                          href={`/dashboard/search/job/detail?id=${jobId}`}
                          className="font-mono text-xs text-slate-400 hover:text-blue-600 transition-colors"
                        >
                          {String(jobId).slice(-8)}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <Link
                          href={`/dashboard/search/job/detail?id=${jobId}`}
                          className="text-slate-900 font-semibold hover:text-blue-600 transition-colors"
                        >
                          {job.keyword}
                        </Link>
                        <div className="text-xs mt-0.5 text-slate-500">
                          {[job.city, job.state, job.country].filter(Boolean).join(', ') || 'Any Location'}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border
                          ${job.status === 'RUNNING' ? 'bg-blue-50 text-blue-700 border-blue-200/80' : ''}
                          ${job.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80' : ''}
                          ${job.status === 'PARTIALLY_COMPLETED' ? 'bg-amber-50 text-amber-700 border-amber-200/80' : ''}
                          ${job.status === 'FAILED' ? 'bg-rose-50 text-rose-700 border-rose-200/80' : ''}
                          ${job.status === 'STOPPED' ? 'bg-amber-50 text-amber-700 border-amber-200/80' : ''}
                          ${job.status === 'CANCELLED' ? 'bg-slate-100 text-slate-600 border-slate-200/80' : ''}
                          ${job.status === 'PENDING' ? 'bg-amber-50 text-amber-700 border-amber-200/80' : ''}
                        `}>
                          {job.status === 'PARTIALLY_COMPLETED' ? 'PARTIALLY COMPLETED' : job.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap tabular-nums">
                        <span className="font-bold text-slate-900">
                          {job.actual_collected ?? job.completed_leads ?? job.total_leads ?? 0}
                        </span>
                        <span className="text-slate-400"> / {job.requested_target ?? job.limit ?? job.max_leads ?? '—'}</span>
                        {job.source_exhausted && job.status === 'COMPLETED' && (
                          <span className="ml-2 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-amber-50 text-amber-700 border border-amber-200/80" title="Source exhausted before target was reached">
                            partial
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap font-mono text-xs text-slate-600 tabular-nums">
                        {job.duration_seconds ?? 0}s
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/dashboard/search/job/detail?id=${jobId}`}
                            className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200/70 text-[11px] font-semibold transition-colors"
                          >
                            View
                          </Link>
                          {job.total_leads > 0 && (
                            <button
                              onClick={() => exportExcelAndDownload(jobId)}
                              className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-full transition-colors cursor-pointer"
                              title="Export Excel"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => handleDeleteWithExport(jobId)}
                            disabled={deletingJobId === jobId}
                            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors disabled:opacity-50 cursor-pointer"
                            title="Delete (Downloads backup first)"
                          >
                            {deletingJobId === jobId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {jobs.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-6 py-14 text-center text-slate-400 text-sm">
                      No search history found matching your filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {total > 0 && (
          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/40 flex items-center justify-between">
            <span className="text-xs text-slate-500">
              Showing <strong className="text-slate-800">{page * pageSize + 1}</strong> to <strong className="text-slate-800">{Math.min((page + 1) * pageSize, total)}</strong> of <strong className="text-slate-800">{total}</strong> entries
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage(p => Math.max(0, p - 1))}
                disabled={page === 0}
                className="w-8 h-8 rounded-full bg-white hover:bg-slate-50 border border-slate-200/80 flex items-center justify-center disabled:opacity-40 text-slate-700 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
                className="w-8 h-8 rounded-full bg-white hover:bg-slate-50 border border-slate-200/80 flex items-center justify-center disabled:opacity-40 text-slate-700 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAdminSession, getAdminTrackerData } from '@/lib/store';
import { AdminTrackerData } from '@/lib/types';
import {
  computeTrackerSummary,
  formatUtcTimestampLocal,
  getRecordActivityDate,
  getRecordDurationSeconds,
  formatDurationSeconds,
  formatDateDDMMYYYY,
  PeriodRollupRow,
  TrackerTimeRange,
} from '@/lib/trackerUtils';
import { formatExamScheduleDateTime } from '@/lib/dateUtils';
import { exportAdminTrackerToExcel } from '@/lib/excelUtils';
import { exportAdminTrackerPdf } from '@/lib/pdfUtils';
import Header from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { toast } from 'sonner';

const AdminTracker = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<AdminTrackerData>({ exams: [], records: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const [range, setRange] = useState<TrackerTimeRange>('week');
  const todayIso = new Date().toLocaleDateString('en-CA');
  const [customStart, setCustomStart] = useState<string>(todayIso);
  const [customEnd, setCustomEnd] = useState<string>(todayIso);
  const [selectedExamId, setSelectedExamId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeDaysOnly, setActiveDaysOnly] = useState<boolean>(false);
  const [chartGranularity, setChartGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [activeTab, setActiveTab] = useState<'daily' | 'weekly' | 'monthly' | 'exams' | 'students'>('daily');
  const [studentPage, setStudentPage] = useState<number>(1);
  const [studentPageSize, setStudentPageSize] = useState<number>(25);

  const loadTracker = async (manual = false) => {
    if (manual) setIsRefreshing(true);
    try {
      const res = await getAdminTrackerData();
      setData(res);
      if (manual) toast.success('Tracker data refreshed');
    } catch (err) {
      console.error('Failed to load tracker data:', err);
      toast.error('Failed to load tracker data');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    if (!getAdminSession()) {
      navigate('/admin');
      return;
    }
    loadTracker(false);
  }, [navigate]);

  const summary = useMemo(
    () =>
      computeTrackerSummary({
        exams: data.exams,
        records: data.records,
        range,
        customStart,
        customEnd,
        selectedExamId,
        searchQuery,
      }),
    [data.exams, data.records, range, customStart, customEnd, selectedExamId, searchQuery]
  );

  const displayedDailyRows = useMemo(() => {
    if (!activeDaysOnly) return summary.dailyRows;
    return summary.dailyRows.filter(
      (d) =>
        d.examsCreated > 0 ||
        d.examsConducted > 0 ||
        d.studentsRegistered > 0 ||
        d.attemptsStarted > 0 ||
        d.submissionsCompleted > 0
    );
  }, [summary.dailyRows, activeDaysOnly]);

  const chartData = useMemo(() => {
    if (chartGranularity === 'weekly') {
      return [...summary.weeklyRows].reverse().map((w) => ({
        label: w.periodLabel,
        registered: w.studentsRegistered,
        attempted: w.attemptsStarted,
        submitted: w.submissionsCompleted,
        examsConducted: w.examsConducted,
        avgScore: w.avgPercentage ?? 0,
        passRate: w.passRate ?? 0,
      }));
    }
    if (chartGranularity === 'monthly') {
      return [...summary.monthlyRows].reverse().map((m) => ({
        label: m.periodLabel,
        registered: m.studentsRegistered,
        attempted: m.attemptsStarted,
        submitted: m.submissionsCompleted,
        examsConducted: m.examsConducted,
        avgScore: m.avgPercentage ?? 0,
        passRate: m.passRate ?? 0,
      }));
    }
    return [...summary.dailyRows].reverse().map((d) => ({
      label: d.displayDate.slice(0, 5),
      registered: d.studentsRegistered,
      attempted: d.attemptsStarted,
      submitted: d.submissionsCompleted,
      examsConducted: d.examsConducted,
      avgScore: d.avgPercentage ?? 0,
      passRate: d.passRate ?? 0,
    }));
  }, [chartGranularity, summary.dailyRows, summary.weeklyRows, summary.monthlyRows]);

  const totalStudentPages = Math.max(1, Math.ceil(summary.filteredRecords.length / studentPageSize));
  const paginatedStudents = useMemo(() => {
    const startIdx = (studentPage - 1) * studentPageSize;
    return summary.filteredRecords.slice(startIdx, startIdx + studentPageSize);
  }, [summary.filteredRecords, studentPage, studentPageSize]);

  useEffect(() => {
    setStudentPage(1);
  }, [range, customStart, customEnd, selectedExamId, searchQuery, studentPageSize]);

  const getRangeTag = (): string => {
    const map: Record<TrackerTimeRange, string> = {
      day: 'Today',
      week: '1_Week',
      month: '1_Month',
      all: 'All_Time',
      custom: 'Custom_Range',
    };
    return map[range];
  };

  const handleDownloadExcel = async () => {
    setIsExportingExcel(true);
    const toastId = toast.loading('Generating complete Excel Track Record...');
    try {
      await exportAdminTrackerToExcel(summary, getRangeTag());
      toast.success('Excel Track Record downloaded!', { id: toastId });
    } catch (error: any) {
      console.error('Tracker Excel export error:', error);
      toast.error('Failed to export Excel: ' + (error?.message || 'Unknown error'), { id: toastId });
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleDownloadPdf = async () => {
    setIsExportingPdf(true);
    const toastId = toast.loading('Generating branded PDF Track Record...');
    try {
      await exportAdminTrackerPdf(summary, getRangeTag());
      toast.success('PDF Track Record downloaded!', { id: toastId });
    } catch (error: any) {
      console.error('Tracker PDF export error:', error);
      toast.error('Failed to export PDF: ' + (error?.message || 'Unknown error'), { id: toastId });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const renderRollupTable = (
    title: string,
    periodHeader: string,
    rows: PeriodRollupRow[],
    unitLabel: string
  ) => (
    <Card className="border-emerald-200 shadow-sm overflow-hidden">
      <CardHeader className="bg-emerald-50/60 border-b border-emerald-100 py-3 px-4">
        <CardTitle className="text-sm font-bold text-emerald-950 flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-[#008037]" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {rows.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            No activity found for this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full w-full text-sm">
              <thead>
                <tr className="bg-emerald-100/80 border-b border-emerald-200">
                  <th className="px-4 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">{periodHeader}</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Exams Created</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Exams Conducted</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Registered</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Attempted</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Submitted</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Pending</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Avg %</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Pass %</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Avg Time</th>
                  <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Tab Switches</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-100">
                {rows.map((p, idx) => (
                  <tr
                    key={p.periodKey}
                    className={idx % 2 === 0 ? 'bg-white hover:bg-emerald-50/50' : 'bg-emerald-50/20 hover:bg-emerald-50/50'}
                  >
                    <td className="px-4 py-2.5 font-semibold text-gray-900 whitespace-nowrap">{p.periodLabel}</td>
                    <td className="px-4 py-2.5 text-center font-medium">{p.examsCreated}</td>
                    <td className="px-4 py-2.5 text-center font-bold text-[#008037]">{p.examsConducted}</td>
                    <td className="px-4 py-2.5 text-center font-semibold">{p.studentsRegistered}</td>
                    <td className="px-4 py-2.5 text-center font-semibold">{p.attemptsStarted}</td>
                    <td className="px-4 py-2.5 text-center font-bold text-emerald-700">{p.submissionsCompleted}</td>
                    <td className="px-4 py-2.5 text-center text-amber-700 font-medium">{p.pendingCount}</td>
                    <td className="px-4 py-2.5 text-center font-bold">
                      {p.avgPercentage !== null ? `${p.avgPercentage}%` : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-center font-semibold text-emerald-800">
                      {p.passRate !== null ? `${p.passRate}%` : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-center font-mono text-xs whitespace-nowrap">
                      {formatDurationSeconds(p.avgTimeSeconds)}
                    </td>
                    <td className="px-4 py-2.5 text-center font-medium text-amber-700">{p.tabSwitches}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-emerald-100/70 border-t-2 border-emerald-200 font-bold text-emerald-950">
                  <td className="px-4 py-3">TOTAL ({rows.length} {unitLabel})</td>
                  <td className="px-4 py-3 text-center">{rows.reduce((s, r) => s + r.examsCreated, 0)}</td>
                  <td className="px-4 py-3 text-center">{summary.kpis.examsConducted}</td>
                  <td className="px-4 py-3 text-center">{rows.reduce((s, r) => s + r.studentsRegistered, 0)}</td>
                  <td className="px-4 py-3 text-center">{rows.reduce((s, r) => s + r.attemptsStarted, 0)}</td>
                  <td className="px-4 py-3 text-center">{rows.reduce((s, r) => s + r.submissionsCompleted, 0)}</td>
                  <td className="px-4 py-3 text-center">{rows.reduce((s, r) => s + r.pendingCount, 0)}</td>
                  <td className="px-4 py-3 text-center">
                    {summary.kpis.avgPercentage !== null ? `${summary.kpis.avgPercentage}%` : '-'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {summary.kpis.passRate !== null ? `${summary.kpis.passRate}%` : '-'}
                  </td>
                  <td className="px-4 py-3 text-center font-mono text-xs">
                    {formatDurationSeconds(summary.kpis.avgTimeSeconds)}
                  </td>
                  <td className="px-4 py-3 text-center">{rows.reduce((s, r) => s + r.tabSwitches, 0)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="min-h-screen pt-4 bg-background">
      <Header title="Exam & Student Activity Tracker">
        <Button
          variant="outline"
          size="sm"
          onClick={() => navigate('/admin/dashboard')}
          className="bg-white text-gray-800 border-gray-300 hover:bg-gray-100 hover:text-gray-900 focus:bg-white focus:text-gray-800 gap-1.5"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Dashboard</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => loadTracker(true)}
          disabled={isRefreshing}
          className="bg-white text-[#008037] border-emerald-300 hover:bg-emerald-50 hover:text-[#008037] focus:bg-white focus:text-[#008037] gap-1.5"
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
        <Button
          size="sm"
          onClick={handleDownloadPdf}
          disabled={isLoading || isExportingPdf}
          className="bg-[#008037] hover:bg-black text-white font-bold gap-1.5 shadow-sm"
        >
          <FileText className="h-4 w-4" />
          <span>{isExportingPdf ? 'Exporting PDF...' : 'Download PDF Track Record'}</span>
        </Button>
        <Button
          size="sm"
          onClick={handleDownloadExcel}
          disabled={isLoading || isExportingExcel}
          className="bg-[#008037] hover:bg-black text-white font-bold gap-1.5 shadow-sm"
        >
          <Download className="h-4 w-4" />
          <span>{isExportingExcel ? 'Exporting Excel...' : 'Download Excel Track Record'}</span>
        </Button>
      </Header>

      <main className="container max-w-[1600px] py-6 space-y-6 animate-fade-in">
        {/* Time Range & Filters */}
        <Card className="border-emerald-200 shadow-sm">
          <CardContent className="p-4 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-900 flex items-center gap-1.5 mr-1">
                  <Calendar className="h-4 w-4 text-[#008037]" />
                  Track Period:
                </span>
                {[
                  { id: 'day' as const, label: 'Today (1 Day)' },
                  { id: 'week' as const, label: '1 Week (7 Days)' },
                  { id: 'month' as const, label: '1 Month (30 Days)' },
                  { id: 'all' as const, label: 'All Time' },
                  { id: 'custom' as const, label: 'Custom Range' },
                ].map((opt) => (
                  <Button
                    key={opt.id}
                    type="button"
                    size="sm"
                    variant={range === opt.id ? 'default' : 'outline'}
                    onClick={() => setRange(opt.id)}
                    className={
                      range === opt.id
                        ? 'h-8 px-3 text-xs font-bold bg-[#008037] text-white hover:bg-black'
                        : 'h-8 px-3 text-xs font-semibold bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-50 hover:text-emerald-950 focus:bg-white focus:text-emerald-900'
                    }
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>

              <div className="text-xs font-medium text-muted-foreground bg-emerald-50/70 border border-emerald-200 px-3 py-1.5 rounded-lg">
                Showing: <span className="font-bold text-emerald-950">{summary.rangeLabel}</span>
              </div>
            </div>

            {range === 'custom' && (
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-emerald-100">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-gray-700">From:</span>
                  <Input
                    type="date"
                    value={customStart}
                    max={customEnd || todayIso}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-gray-700">To:</span>
                  <Input
                    type="date"
                    value={customEnd}
                    min={customStart}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </div>
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-600 pointer-events-none" />
                <Input
                  placeholder="Search exam name/code, student name, USN, email, college, department..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 pr-8 h-9 text-sm"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                    title="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter by exam"
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="all">All Exams ({data.exams.length})</option>
                  {data.exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name} ({ex.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* KPI Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Card className="border-emerald-200/80">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-emerald-100 text-[#008037] flex items-center justify-center shrink-0">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium">Exams Conducted</p>
                <p className="text-xl font-bold text-gray-900">
                  {summary.kpis.examsConducted}{' '}
                  <span className="text-xs font-normal text-muted-foreground">/ {summary.kpis.totalExams}</span>
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-emerald-200/80">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium">Registered</p>
                <p className="text-xl font-bold text-gray-900">{summary.kpis.totalRegistered}</p>
                <p className="text-[11px] text-muted-foreground">{summary.kpis.totalAttempted} started</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-emerald-200/80">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium">Submissions</p>
                <p className="text-xl font-bold text-gray-900">{summary.kpis.totalSubmitted}</p>
                <p className="text-[11px] text-muted-foreground">{summary.kpis.inProgressOrPending} pending</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-emerald-200/80">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                <TrendingUp className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium">Avg Score / Pass</p>
                <p className="text-xl font-bold text-gray-900">
                  {summary.kpis.avgPercentage !== null ? `${summary.kpis.avgPercentage}%` : 'N/A'}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {summary.kpis.passRate !== null ? `${summary.kpis.passRate}% passed` : 'No submissions'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-emerald-200/80">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium">Avg Time Taken</p>
                <p className="text-lg font-bold text-gray-900">
                  {formatDurationSeconds(summary.kpis.avgTimeSeconds)}
                </p>
                <p className="text-[11px] text-muted-foreground">Start to submit</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-emerald-200/80">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium">Tab Switches</p>
                <p className="text-xl font-bold text-gray-900">{summary.kpis.totalTabSwitches}</p>
                <p className="text-[11px] text-muted-foreground">Logged in period</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Interactive Trend Charts (Recharts) */}
        {!isLoading && chartData.length > 0 && (
          <Card className="border-emerald-200 shadow-sm">
            <CardHeader className="bg-emerald-50/50 border-b border-emerald-100 py-3 px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-[#008037]" />
                Interactive Activity &amp; Performance Trends
              </CardTitle>
              <div className="flex items-center gap-1.5">
                {(['daily', 'weekly', 'monthly'] as const).map((g) => (
                  <Button
                    key={g}
                    type="button"
                    size="sm"
                    variant={chartGranularity === g ? 'default' : 'outline'}
                    onClick={() => setChartGranularity(g)}
                    className={
                      chartGranularity === g
                        ? 'h-7 px-2.5 text-xs font-bold bg-[#008037] text-white hover:bg-black capitalize'
                        : 'h-7 px-2.5 text-xs font-semibold bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-50 focus:bg-white focus:text-emerald-900 capitalize'
                    }
                  >
                    {g}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="p-4 grid gap-6 lg:grid-cols-2">
              {/* Chart 1: Registrations vs Submissions & Exams Conducted */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-900">
                  Registrations, Submissions &amp; Exams Conducted
                </h4>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="registered" name="Registered" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="submitted" name="Submitted" fill="#008037" radius={[4, 4, 0, 0]} />
                      <Line
                        type="monotone"
                        dataKey="examsConducted"
                        name="Exams Conducted"
                        stroke="#f59e0b"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Chart 2: Average Score % & Pass Rate % Trend */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-900">
                  Average Score % &amp; Pass Rate % Trend
                </h4>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                      <Tooltip formatter={(val: any) => `${val}%`} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area
                        type="monotone"
                        dataKey="avgScore"
                        name="Avg Score %"
                        stroke="#008037"
                        fill="#bbf7d0"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="passRate"
                        name="Pass Rate %"
                        stroke="#6366f1"
                        fill="#e0e7ff"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Tracker Sheet Tabs */}
        {isLoading ? (
          <Card>
            <CardContent className="py-16 text-center text-muted-foreground">
              Loading complete activity tracker...
            </CardContent>
          </Card>
        ) : (
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <TabsList className="bg-emerald-50/90 border-2 border-emerald-200 p-1 rounded-xl h-auto flex flex-wrap gap-1.5">
                <TabsTrigger
                  value="daily"
                  className="px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white data-[state=inactive]:text-emerald-950 cursor-pointer"
                >
                  Day-by-Day ({displayedDailyRows.length})
                </TabsTrigger>
                <TabsTrigger
                  value="weekly"
                  className="px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white data-[state=inactive]:text-emerald-950 cursor-pointer"
                >
                  Week-by-Week ({summary.weeklyRows.length})
                </TabsTrigger>
                <TabsTrigger
                  value="monthly"
                  className="px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white data-[state=inactive]:text-emerald-950 cursor-pointer"
                >
                  Month-by-Month ({summary.monthlyRows.length})
                </TabsTrigger>
                <TabsTrigger
                  value="exams"
                  className="px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white data-[state=inactive]:text-emerald-950 cursor-pointer"
                >
                  Exam-Wise ({summary.examRows.length})
                </TabsTrigger>
                <TabsTrigger
                  value="students"
                  className="px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg data-[state=active]:bg-primary data-[state=active]:text-white data-[state=inactive]:text-emerald-950 cursor-pointer"
                >
                  Student Track ({summary.filteredRecords.length})
                </TabsTrigger>
              </TabsList>

              {activeTab === 'daily' && (
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer bg-white border border-emerald-200 px-3 py-1.5 rounded-lg">
                  <input
                    type="checkbox"
                    checked={activeDaysOnly}
                    onChange={(e) => setActiveDaysOnly(e.target.checked)}
                    className="accent-[#008037]"
                  />
                  <span>Show active days only</span>
                </label>
              )}
            </div>

            {/* TAB 1: DAY-BY-DAY TRACKER */}
            <TabsContent value="daily">
              <Card className="border-emerald-200 shadow-sm overflow-hidden">
                <CardHeader className="bg-emerald-50/60 border-b border-emerald-100 py-3 px-4 flex flex-row items-center justify-between">
                  <CardTitle className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-[#008037]" />
                    Day-by-Day Exam &amp; Student Track Record
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {displayedDailyRows.length === 0 ? (
                    <div className="py-12 text-center text-sm text-muted-foreground">
                      No daily activity found for this period.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full w-full text-sm">
                        <thead>
                          <tr className="bg-emerald-100/80 border-b border-emerald-200">
                            <th className="px-4 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Date</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Day</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Exams Created</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Exams Conducted</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Registered</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Attempted</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Submitted</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Pending</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Avg %</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Highest %</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Avg Time</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Tab Switches</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-emerald-100">
                          {displayedDailyRows.map((d, idx) => (
                            <tr
                              key={d.dateKey}
                              className={idx % 2 === 0 ? 'bg-white hover:bg-emerald-50/50' : 'bg-emerald-50/20 hover:bg-emerald-50/50'}
                            >
                              <td className="px-4 py-2.5 font-semibold text-gray-900 whitespace-nowrap">{d.displayDate}</td>
                              <td className="px-4 py-2.5 text-center text-gray-600 whitespace-nowrap">{d.dayName}</td>
                              <td className="px-4 py-2.5 text-center font-medium">{d.examsCreated}</td>
                              <td className="px-4 py-2.5 text-center font-bold text-[#008037]">{d.examsConducted}</td>
                              <td className="px-4 py-2.5 text-center font-semibold">{d.studentsRegistered}</td>
                              <td className="px-4 py-2.5 text-center font-semibold">{d.attemptsStarted}</td>
                              <td className="px-4 py-2.5 text-center font-bold text-emerald-700">{d.submissionsCompleted}</td>
                              <td className="px-4 py-2.5 text-center text-amber-700 font-medium">{d.pendingCount}</td>
                              <td className="px-4 py-2.5 text-center font-bold">
                                {d.avgPercentage !== null ? `${d.avgPercentage}%` : '-'}
                              </td>
                              <td className="px-4 py-2.5 text-center font-semibold text-emerald-800">
                                {d.highestPercentage !== null ? `${d.highestPercentage}%` : '-'}
                              </td>
                              <td className="px-4 py-2.5 text-center font-mono text-xs whitespace-nowrap">
                                {formatDurationSeconds(d.avgTimeSeconds)}
                              </td>
                              <td className="px-4 py-2.5 text-center font-medium text-amber-700">{d.tabSwitches}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-emerald-100/70 border-t-2 border-emerald-200 font-bold text-emerald-950">
                            <td className="px-4 py-3">TOTAL</td>
                            <td className="px-4 py-3 text-center">{displayedDailyRows.length} Day(s)</td>
                            <td className="px-4 py-3 text-center">
                              {displayedDailyRows.reduce((s, d) => s + d.examsCreated, 0)}
                            </td>
                            <td className="px-4 py-3 text-center">{summary.kpis.examsConducted}</td>
                            <td className="px-4 py-3 text-center">
                              {displayedDailyRows.reduce((s, d) => s + d.studentsRegistered, 0)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {displayedDailyRows.reduce((s, d) => s + d.attemptsStarted, 0)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {displayedDailyRows.reduce((s, d) => s + d.submissionsCompleted, 0)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {displayedDailyRows.reduce((s, d) => s + d.pendingCount, 0)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {summary.kpis.avgPercentage !== null ? `${summary.kpis.avgPercentage}%` : '-'}
                            </td>
                            <td className="px-4 py-3 text-center">-</td>
                            <td className="px-4 py-3 text-center font-mono text-xs">
                              {formatDurationSeconds(summary.kpis.avgTimeSeconds)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {displayedDailyRows.reduce((s, d) => s + d.tabSwitches, 0)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* TAB 2: WEEK-BY-WEEK ROLLUP */}
            <TabsContent value="weekly">
              {renderRollupTable(
                'Week-by-Week Exam & Student Rollup',
                'Week Period',
                summary.weeklyRows,
                'Week(s)'
              )}
            </TabsContent>

            {/* TAB 3: MONTH-BY-MONTH ROLLUP */}
            <TabsContent value="monthly">
              {renderRollupTable(
                'Month-by-Month Exam & Student Rollup',
                'Month',
                summary.monthlyRows,
                'Month(s)'
              )}
            </TabsContent>

            {/* TAB 4: EXAM-WISE SUMMARY */}
            <TabsContent value="exams">
              <Card className="border-emerald-200 shadow-sm overflow-hidden">
                <CardContent className="p-0">
                  {summary.examRows.length === 0 ? (
                    <div className="py-12 text-center text-sm text-muted-foreground">
                      No exams match the current filter.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full w-full text-sm">
                        <thead>
                          <tr className="bg-emerald-100/80 border-b border-emerald-200">
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Sl No</th>
                            <th className="px-4 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Exam Name</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Code</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Status</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Questions</th>
                            <th className="px-4 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Schedule Window</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Registered</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Attempted</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Submitted</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Avg %</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Highest %</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Passed</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Avg Time</th>
                            <th className="px-4 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Open</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-emerald-100">
                          {summary.examRows.map((er, idx) => (
                            <tr
                              key={er.exam.id}
                              className={idx % 2 === 0 ? 'bg-white hover:bg-emerald-50/50' : 'bg-emerald-50/20 hover:bg-emerald-50/50'}
                            >
                              <td className="px-4 py-2.5 text-center font-bold text-emerald-800">{idx + 1}</td>
                              <td className="px-4 py-2.5 font-semibold text-gray-900 whitespace-nowrap">{er.exam.name}</td>
                              <td className="px-4 py-2.5 text-center font-mono text-xs font-bold">{er.exam.code}</td>
                              <td className="px-4 py-2.5 text-center whitespace-nowrap">
                                <Badge
                                  variant={
                                    er.status === 'Active'
                                      ? 'default'
                                      : er.status === 'Not Started'
                                      ? 'secondary'
                                      : 'destructive'
                                  }
                                  className="text-xs"
                                >
                                  {er.status}
                                </Badge>
                              </td>
                              <td className="px-4 py-2.5 text-center">{er.exam.questionCount}</td>
                              <td className="px-4 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                                <div>Start: {formatExamScheduleDateTime(er.exam.startDateTime)}</div>
                                <div>End: {formatExamScheduleDateTime(er.exam.endDateTime)}</div>
                              </td>
                              <td className="px-4 py-2.5 text-center font-semibold">{er.registeredCount}</td>
                              <td className="px-4 py-2.5 text-center font-semibold">{er.attemptedCount}</td>
                              <td className="px-4 py-2.5 text-center font-bold text-emerald-700">{er.submittedCount}</td>
                              <td className="px-4 py-2.5 text-center font-bold">
                                {er.avgPercentage !== null ? `${er.avgPercentage}%` : 'N/A'}
                              </td>
                              <td className="px-4 py-2.5 text-center font-semibold text-emerald-800">
                                {er.highestPercentage !== null ? `${er.highestPercentage}%` : 'N/A'}
                              </td>
                              <td className="px-4 py-2.5 text-center font-semibold">{er.passedCount}</td>
                              <td className="px-4 py-2.5 text-center font-mono text-xs whitespace-nowrap">
                                {formatDurationSeconds(er.avgTimeSeconds)}
                              </td>
                              <td className="px-4 py-2.5 text-center">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => navigate(`/admin/exam/${er.exam.id}`)}
                                  className="h-7 px-2.5 text-xs bg-white text-[#008037] border-emerald-300 hover:bg-emerald-50 hover:text-[#008037] focus:bg-white focus:text-[#008037] gap-1"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Manage</span>
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* TAB 5: COMPLETE STUDENT TRACK RECORD */}
            <TabsContent value="students" className="space-y-4">
              <Card className="border-emerald-200 shadow-sm overflow-hidden">
                <CardContent className="p-0">
                  {summary.filteredRecords.length === 0 ? (
                    <div className="py-12 text-center text-sm text-muted-foreground">
                      No student records found for this period.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full w-full text-xs sm:text-sm">
                        <thead>
                          <tr className="bg-emerald-100/80 border-b border-emerald-200">
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Sl No</th>
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Date</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Exam</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Student Name</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">USN</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Email</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Phone</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">College</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Dept / Sec</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Registered At</th>
                            <th className="px-3 py-3 text-left font-bold text-emerald-950 whitespace-nowrap">Submitted At</th>
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Time Taken</th>
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Status</th>
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Tab Switches</th>
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">Score</th>
                            <th className="px-3 py-3 text-center font-bold text-emerald-950 whitespace-nowrap">%</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-emerald-100">
                          {paginatedStudents.map((r, idx) => {
                            const actualNo = (studentPage - 1) * studentPageSize + idx + 1;
                            const actDate = getRecordActivityDate(r);
                            const statusLabel = r.isSubmitted
                              ? 'Submitted'
                              : r.attemptId
                              ? 'In Progress'
                              : 'Registered Only';

                            return (
                              <tr
                                key={`${r.candidateId}_${r.examId}`}
                                className={idx % 2 === 0 ? 'bg-white hover:bg-emerald-50/50' : 'bg-emerald-50/20 hover:bg-emerald-50/50'}
                              >
                                <td className="px-3 py-2.5 text-center font-bold text-emerald-800">{actualNo}</td>
                                <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                  {actDate ? formatDateDDMMYYYY(actDate) : '-'}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-semibold text-gray-900">{r.examName}</div>
                                  <div className="text-[11px] font-mono text-muted-foreground">{r.examCode}</div>
                                </td>
                                <td className="px-3 py-2.5 font-semibold text-gray-900 whitespace-nowrap">{r.candidateName}</td>
                                <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{r.usn}</td>
                                <td className="px-3 py-2.5 max-w-[180px] truncate" title={r.email}>{r.email}</td>
                                <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{r.phone || '-'}</td>
                                <td className="px-3 py-2.5 max-w-[150px] truncate" title={r.college}>{r.college || '-'}</td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  {r.department || '-'}{r.section ? ` / ${r.section}` : ''}
                                </td>
                                <td className="px-3 py-2.5 text-xs whitespace-nowrap">{formatUtcTimestampLocal(r.registeredAt)}</td>
                                <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                                  {r.submittedAt ? formatUtcTimestampLocal(r.submittedAt) : '-'}
                                </td>
                                <td className="px-3 py-2.5 text-center font-mono text-xs whitespace-nowrap">
                                  {formatDurationSeconds(getRecordDurationSeconds(r))}
                                </td>
                                <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                  <Badge
                                    variant={
                                      r.isSubmitted ? 'default' : r.attemptId ? 'secondary' : 'outline'
                                    }
                                    className={
                                      !r.isSubmitted && !r.attemptId
                                        ? 'bg-white text-gray-700 border-gray-300 text-xs'
                                        : 'text-xs'
                                    }
                                  >
                                    {statusLabel}
                                  </Badge>
                                </td>
                                <td className="px-3 py-2.5 text-center font-semibold">
                                  <span className={r.tabSwitches > 0 ? 'text-amber-700 font-bold' : ''}>
                                    {r.tabSwitches}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-center font-bold whitespace-nowrap">
                                  {r.obtainedMarks !== null && r.totalMarks !== null
                                    ? `${r.obtainedMarks}/${r.totalMarks}`
                                    : 'N/A'}
                                </td>
                                <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                  {r.percentage !== null ? (
                                    <Badge
                                      variant={r.percentage >= 50 ? 'default' : 'destructive'}
                                      className="font-bold text-xs"
                                    >
                                      {r.percentage}%
                                    </Badge>
                                  ) : (
                                    <span className="text-muted-foreground text-xs">N/A</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>

              {summary.filteredRecords.length > 0 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                  <div className="text-xs text-muted-foreground">
                    Showing {(studentPage - 1) * studentPageSize + 1} -{' '}
                    {Math.min(studentPage * studentPageSize, summary.filteredRecords.length)} of{' '}
                    {summary.filteredRecords.length} records
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Records per page"
                      value={studentPageSize}
                      onChange={(e) => setStudentPageSize(Number(e.target.value))}
                      className="h-8 rounded-md border border-emerald-200 bg-white px-2 text-xs font-semibold"
                    >
                      <option value={25}>25 / page</option>
                      <option value={50}>50 / page</option>
                      <option value={100}>100 / page</option>
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={studentPage <= 1}
                      onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                      className="h-8 w-8 p-0 bg-white text-gray-800 border-gray-300 hover:bg-gray-100 focus:bg-white"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="text-xs font-semibold px-1">
                      Page {studentPage} of {totalStudentPages}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={studentPage >= totalStudentPages}
                      onClick={() => setStudentPage((p) => Math.min(totalStudentPages, p + 1))}
                      className="h-8 w-8 p-0 bg-white text-gray-800 border-gray-300 hover:bg-gray-100 focus:bg-white"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </main>
    </div>
  );
};

export default AdminTracker;

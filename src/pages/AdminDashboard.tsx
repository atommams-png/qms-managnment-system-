import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAdminSession, getExams, adminLogout, toggleExamActive, deleteExam } from '@/lib/store';
import { Exam } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Plus, LogOut, FileText, Users, Trophy, Copy, Trash2, Eye, EyeOff, BarChart3, Calendar, RefreshCw, FileSpreadsheet, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import Header from '@/components/Header';
import { parseExamScheduleDate, formatExamScheduleDateTime } from '@/lib/dateUtils';

const AdminDashboard = () => {
  const navigate = useNavigate();
  const [exams, setExams] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'notStarted' | 'inactiveExpired'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [totalCandidates, setTotalCandidates] = useState(0);
  const [totalResults, setTotalResults] = useState(0);
  const hasLoadedRef = useRef(false);
  const inFlightRefreshRef = useRef<Promise<void> | null>(null);
 
  useEffect(() => {
    if (!getAdminSession()) {
      navigate('/admin');
      return;
    }
    refresh(true);
  }, [navigate]);

  // Auto-refresh every 5 minutes to update exam statuses and stats
  useEffect(() => {
    const interval = setInterval(() => {
      refresh(false);
    }, 5 * 60 * 1000); // 5 minutes

    return () => clearInterval(interval);
  }, []);

  const getExamStatus = (exam: Exam): 'active' | 'notStarted' | 'expired' | 'inactive' => {
    const now = new Date();
    if (!exam.isActive) return 'inactive';

    if (exam.startDateTime) {
      const start = parseExamScheduleDate(exam.startDateTime);
      if (start && now < start) return 'notStarted';
    }

    if (exam.endDateTime) {
      const end = parseExamScheduleDate(exam.endDateTime);
      if (end && now > end) return 'expired';
    }

    return 'active';
  };

  const getFilteredExams = () => {
    const query = searchQuery.trim().toLowerCase();

    return exams.filter(exam => {
      if (statusFilter !== 'all') {
        const status = getExamStatus(exam);
        if (statusFilter === 'active' && status !== 'active') return false;
        if (statusFilter === 'notStarted' && status !== 'notStarted') return false;
        if (statusFilter === 'inactiveExpired' && status !== 'inactive' && status !== 'expired') return false;
      }

      if (query) {
        const name = (exam.name || '').toLowerCase();
        const code = (exam.code || '').toLowerCase();
        if (!name.includes(query) && !code.includes(query)) {
          return false;
        }
      }

      return true;
    });
  };

  const refresh = async (manual = false) => {
    if (inFlightRefreshRef.current) {
      return inFlightRefreshRef.current;
    }

    const wasInitialLoad = !hasLoadedRef.current;
    if (manual) {
      setIsRefreshing(true);
      if (wasInitialLoad) setIsLoading(true);
    }

    const task = (async () => {
      try {
        const allExams = (await getExams()) || [];
        setExams(allExams);

        const candidates = allExams.reduce((sum, exam) => sum + Number(exam.candidateCount ?? 0), 0);
        const results = allExams.reduce((sum, exam) => sum + Number(exam.submittedCount ?? 0), 0);
        setTotalCandidates(candidates);
        setTotalResults(results);
        hasLoadedRef.current = true;

        if (manual && !wasInitialLoad) {
          toast.success('Exams refreshed');
        }
      } catch (error) {
        console.error('Error loading exams:', error);
        if (manual) {
          toast.error('Failed to load exams');
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
        inFlightRefreshRef.current = null;
      }
    })();

    inFlightRefreshRef.current = task;
    return task;
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    toast.success('Exam code copied!');
  };

  const copyLink = (link: string) => {
    navigator.clipboard.writeText(link);
    toast.success('Link copied!');
  };

  const handleToggle = async (id: string) => {
    try {
      await toggleExamActive(id);
      await refresh(false);
      toast.success('Exam status updated');
    } catch (error) {
      toast.error('Failed to update exam');
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm('Delete this exam?')) {
      try {
        const ok = await deleteExam(id);
        if (!ok) {
          toast.error('Failed to delete exam');
          return;
        }
        await refresh(false);
        toast.success('Exam deleted');
      } catch (error) {
        toast.error('Failed to delete exam');
      }
    }
  };

  const handleLogout = () => {
    adminLogout();
    navigate('/admin');
  };

  const handleEyeAction = (exam: Exam) => {
    const status = getExamStatus(exam);
    if (status === 'expired') {
      toast.info('Exam expired. Redirecting to schedule settings.');
      navigate(`/admin/exam/${exam.id}/edit-details#schedule`);
      return;
    }

    if (status === 'inactive') {
      handleToggle(exam.id);
      return;
    }

    if (status === 'active') {
      handleToggle(exam.id);
      return;
    }

    // notStarted
    toast('Exam not started yet. Go to Manage to update schedule if needed.');
  };

  return (
    <div className="min-h-screen pt-4 bg-background">
      <Header title="Admin Portal">
        <Button
          variant="outline"
          size="sm"
          onClick={() => navigate('/admin/tracker')}
          className="bg-white text-[#008037] border-[#008037] hover:bg-emerald-50 hover:text-[#008037] focus:bg-white focus:text-[#008037] font-semibold"
        >
          <FileSpreadsheet className="mr-1.5 h-4 w-4" /> Activity Tracker
        </Button>
        <Button onClick={() => navigate('/admin/create-exam')} size="sm">
          <Plus className="mr-1.5 h-4 w-4" /> New Exam
        </Button>
        <Button variant="ghost" size="sm" onClick={handleLogout}>
          <LogOut className="h-4 w-4" />
        </Button>
      </Header>

      <main className="container py-6 space-y-6 animate-fade-in">
        {/* Stats */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card className="stat-card">
            <CardContent className="flex items-center gap-4 p-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                <FileText className="h-6 w-6 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Exams</p>
                <p className="text-2xl font-bold">{exams.length}</p>
              </div>
            </CardContent>
          </Card>
          <Card className="stat-card">
            <CardContent className="flex items-center gap-4 p-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-accent/10">
                <Users className="h-6 w-6 text-accent" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Candidates</p>
                <p className="text-2xl font-bold">{totalCandidates}</p>
              </div>
            </CardContent>
          </Card>
          <Card className="stat-card">
            <CardContent className="flex items-center gap-4 p-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-success/10">
                <Trophy className="h-6 w-6 text-success" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Submissions</p>
                <p className="text-2xl font-bold">{totalResults}</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Exams List */}
        <div>
          <div className="mb-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Your Exams</h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => refresh(true)}
                disabled={isRefreshing}
                className="h-8 gap-1.5 text-xs"
                title="Refresh exam list"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </Button>
            </div>
            
            {/* Status Filter Tabs & Search Bar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => setStatusFilter('all')}
                  variant={statusFilter === 'all' ? 'default' : 'outline'}
                  size="sm"
                  className={statusFilter === 'all' ? 'bg-primary text-white' : ''}
                >
                  All ({exams.length})
                </Button>
                <Button
                  onClick={() => setStatusFilter('active')}
                  variant={statusFilter === 'active' ? 'default' : 'outline'}
                  size="sm"
                  className={statusFilter === 'active' ? 'bg-emerald-600 text-white' : ''}
                >
                  Active ({exams.filter(e => getExamStatus(e) === 'active').length})
                </Button>
                <Button
                  onClick={() => setStatusFilter('notStarted')}
                  variant={statusFilter === 'notStarted' ? 'default' : 'outline'}
                  size="sm"
                  className={statusFilter === 'notStarted' ? 'bg-amber-600 text-white' : ''}
                >
                  Not Started ({exams.filter(e => getExamStatus(e) === 'notStarted').length})
                </Button>
                <Button
                  onClick={() => setStatusFilter('inactiveExpired')}
                  variant={statusFilter === 'inactiveExpired' ? 'default' : 'outline'}
                  size="sm"
                  className={statusFilter === 'inactiveExpired' ? 'bg-rose-600 text-white' : ''}
                >
                  Inactive/Expired ({exams.filter(e => getExamStatus(e) === 'inactive' || getExamStatus(e) === 'expired').length})
                </Button>
              </div>

              <div className="relative w-full md:w-80">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-600 pointer-events-none" />
                <Input
                  type="text"
                  placeholder="Search exams by name or code..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 pr-8 h-9 text-sm bg-white border-emerald-200 focus-visible:border-emerald-600"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {isLoading ? (
            <Card>
              <CardContent className="py-12 text-center">
                <p className="text-muted-foreground">Loading exams...</p>
              </CardContent>
            </Card>
          ) : getFilteredExams().length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                <FileText className="mb-4 h-12 w-12 text-muted-foreground/40" />
                <p className="text-muted-foreground mb-4">
                  {exams.length === 0 
                    ? 'No exams found.' 
                    : searchQuery.trim()
                    ? `No exams found matching "${searchQuery}".`
                    : `No ${statusFilter === 'active' ? 'active' : statusFilter === 'notStarted' ? 'not started' : 'inactive/expired'} exams.`}
                </p>
                {searchQuery.trim() && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSearchQuery('')}
                    className="bg-white text-gray-800 border-gray-300 hover:bg-gray-100 focus:bg-white focus:text-gray-800"
                  >
                    Clear Search
                  </Button>
                )}
                {exams.length === 0 && (
                  <Button className="mt-4" onClick={() => navigate('/admin/create-exam')}>
                    <Plus className="mr-1.5 h-4 w-4" /> Create Exam
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {getFilteredExams().map(exam => (
                <Card key={exam.id} className="card-hover">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            getExamStatus(exam) === 'active'
                              ? 'bg-emerald-500'
                              : getExamStatus(exam) === 'notStarted'
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                          }`}
                        />
                        <CardTitle className="text-base">{exam.name}</CardTitle>
                      </div>
                      <Badge
                        variant={
                          getExamStatus(exam) === 'active'
                            ? 'default'
                            : getExamStatus(exam) === 'notStarted'
                            ? 'secondary'
                            : 'destructive'
                        }
                      >
                        {getExamStatus(exam) === 'active'
                          ? 'Active'
                          : getExamStatus(exam) === 'notStarted'
                          ? 'Not started'
                          : exam.isActive
                          ? 'Expired'
                          : 'Inactive'}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <code className="rounded bg-muted px-2 py-1 font-mono text-sm font-semibold">
                          {exam.code}
                        </code>
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => copyCode(exam.code)}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <div className="text-xs text-muted-foreground flex items-center gap-2">
                        <a
                          href={`${typeof window !== 'undefined' ? window.location.origin : ''}/exam/${exam.code}/register`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all hover:underline"
                          title={`Open registration for ${exam.code}`}
                        >
                          {`${typeof window !== 'undefined' ? window.location.origin : ''}/exam/${exam.code}/register`}
                        </a>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          onClick={() => copyLink(`${typeof window !== 'undefined' ? window.location.origin : ''}/exam/${exam.code}/register`)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                    <div className="text-sm text-muted-foreground space-y-1">
                      <p>{exam.questionCount ?? exam.questions?.length ?? 0} questions · {exam.settings?.duration ?? 'N/A'} min</p>
                      <p>{exam.settings?.marksPerQuestion ?? 'N/A'} marks/q · {exam.settings?.negativeMarks ?? 'N/A'} negative</p>
                    </div>
                    <div className="text-xs text-muted-foreground space-y-1 rounded-lg bg-muted/40 p-2.5 border border-border/50">
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <Calendar className="h-3.5 w-3.5 text-primary" />
                        <span>Schedule Window</span>
                      </div>
                      <div className="space-y-0.5 text-xs text-muted-foreground">
                        <p><span className="font-semibold text-foreground/80">Start:</span> {formatExamScheduleDateTime(exam.startDateTime)}</p>
                        <p><span className="font-semibold text-foreground/80">End:</span> {formatExamScheduleDateTime(exam.endDateTime)}</p>
                      </div>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <Button variant="outline" size="sm" className="flex-1" onClick={() => navigate(`/admin/exam/${exam.id}`)}>
                        <BarChart3 className="mr-1 h-3.5 w-3.5" /> Manage
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleEyeAction(exam)}
                      >
                        {getExamStatus(exam) === 'active' ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDelete(exam.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default AdminDashboard;

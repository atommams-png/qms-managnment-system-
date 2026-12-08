import { Suspense, lazy } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import Landing from "./pages/Landing";
import AdminLogin from "./pages/AdminLogin";
import { initStore } from "./lib/store";

const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminTracker = lazy(() => import("./pages/AdminTracker"));
const CreateExam = lazy(() => import("./pages/CreateExam"));
const EditExam = lazy(() => import("./pages/EditExam"));
const ExamManage = lazy(() => import("./pages/ExamManage"));
const CandidateRegister = lazy(() => import("./pages/CandidateRegister"));
const TakeExam = lazy(() => import("./pages/TakeExam"));
const ExamResultPage = lazy(() => import("./pages/ExamResultPage"));
const NotFound = lazy(() => import("./pages/NotFound"));

initStore();

const queryClient = new QueryClient();

const RouteFallback = () => (
  <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
    Loading...
  </div>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/admin" element={<AdminLogin />} />
            <Route path="/admin/dashboard" element={<AdminDashboard />} />
            <Route path="/admin/tracker" element={<AdminTracker />} />
            <Route path="/admin/create-exam" element={<CreateExam />} />
            <Route path="/admin/exam" element={<AdminDashboard />} />
            <Route path="/admin/exam/:id" element={<ExamManage />} />
            <Route path="/admin/exam/:id/edit-details" element={<EditExam />} />
            <Route path="/admin/exam/:id/*" element={<ExamManage />} />
            <Route path="/exam/:code/register" element={<CandidateRegister />} />
            <Route path="/exam/:code/take" element={<TakeExam />} />
            <Route path="/exam/:code/result" element={<ExamResultPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;

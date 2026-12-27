import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthGate } from "./components/AuthGate";
import { Layout } from "./components/Layout";
import { PublicLayout } from "./components/PublicLayout";
import { AdminPage } from "./pages/AdminPage";
import { ContainerDetailPage } from "./pages/ContainerDetailPage";
import { ContainersPage } from "./pages/ContainersPage";
import { DeleteAccountPage } from "./pages/DeleteAccountPage";
import { LabelRedirectPage } from "./pages/LabelRedirectPage";
import { LandingPage } from "./pages/LandingPage";
import { PrintStudioPage } from "./pages/PrintStudioPage";
import { PrivacyPolicyPage } from "./pages/PrivacyPolicyPage";
import { TermsPage } from "./pages/TermsPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route element={<PublicLayout />}>
          <Route path="privacy" element={<PrivacyPolicyPage />} />
          <Route path="terms" element={<TermsPage />} />
          <Route path="delete-account" element={<DeleteAccountPage />} />
        </Route>
        <Route
          element={
            <AuthGate>
              <Layout />
            </AuthGate>
          }
        >
          <Route path="studio" element={<PrintStudioPage />} />
          <Route path="app" element={<Navigate to="/studio" replace />} />
          <Route path="containers" element={<ContainersPage />} />
          <Route path="containers/:id" element={<ContainerDetailPage />} />
          <Route path="admin" element={<AdminPage />} />
          <Route path="l/:shortCode" element={<LabelRedirectPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuthGate } from "./components/AuthGate";
import { Layout } from "./components/Layout";
import { AdminPage } from "./pages/AdminPage";
import { ContainerDetailPage } from "./pages/ContainerDetailPage";
import { ContainersPage } from "./pages/ContainersPage";
import { LabelRedirectPage } from "./pages/LabelRedirectPage";
import { PrintStudioPage } from "./pages/PrintStudioPage";

export function App() {
  return (
    <AuthGate>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<PrintStudioPage />} />
            <Route path="containers" element={<ContainersPage />} />
            <Route path="containers/:id" element={<ContainerDetailPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="l/:shortCode" element={<LabelRedirectPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthGate>
  );
}

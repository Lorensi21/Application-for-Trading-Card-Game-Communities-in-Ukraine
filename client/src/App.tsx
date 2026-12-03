import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';
import { MembersOnly, RegisterPromptProvider } from './context/RegisterPrompt';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AuthPage } from './pages/AuthPage';
import { CardDetailPage } from './pages/CardDetailPage';
import { CatalogPage } from './pages/CatalogPage';
import { ListingPage } from './pages/ListingPage';
import { MarketplacePage } from './pages/MarketplacePage';
import { MyReportsPage } from './pages/MyReportsPage';
import { OrdersEscrowPage } from './pages/OrdersEscrowPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { ScannerPage } from './pages/ScannerPage';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <RegisterPromptProvider>
        <div className="min-h-screen">
          <Navbar />
          <main className="mx-auto w-full max-w-6xl px-4 py-8">
            <Routes>
              <Route path="/" element={<CatalogPage />} />
              <Route path="/catalog/:cardId" element={<MembersOnly><CardDetailPage /></MembersOnly>} />
              <Route path="/scanner" element={<MembersOnly><ScannerPage /></MembersOnly>} />
              <Route path="/market" element={<MembersOnly><MarketplacePage /></MembersOnly>} />
              <Route path="/market/:listingId" element={<MembersOnly><ListingPage /></MembersOnly>} />
              <Route path="/auth" element={<AuthPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/portfolio" element={<ProtectedRoute role="RegisteredUser"><PortfolioPage /></ProtectedRoute>} />
              <Route path="/orders" element={<ProtectedRoute role="RegisteredUser"><OrdersEscrowPage /></ProtectedRoute>} />
              <Route path="/reports" element={<ProtectedRoute role="RegisteredUser"><MyReportsPage /></ProtectedRoute>} />
              <Route path="/admin" element={<ProtectedRoute role="Admin"><AdminDashboardPage /></ProtectedRoute>} />
            </Routes>
          </main>
        </div>
        </RegisterPromptProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}

import { useEffect, useState } from 'react';
import { AuthScreen } from './components/auth/AuthScreen';
import { AppShell } from './components/layout/AppShell';
import { AccountView } from './components/views/AccountView';
import { CustomersView } from './components/views/CustomersView';
import { DashboardView } from './components/views/DashboardView';
import { ExpensesView } from './components/views/ExpensesView';
import { InventoryView } from './components/views/InventoryView';
import { PosCheckoutView } from './components/views/PosCheckoutView';
import { ProductsView } from './components/views/ProductsView';
import { PurchasesView } from './components/views/PurchasesView';
import { RegisterView } from './components/views/RegisterView';
import { ReportsView } from './components/views/ReportsView';
import { SalesView } from './components/views/SalesView';
import { SuppliersView } from './components/views/SuppliersView';
import { UsersView } from './components/views/UsersView';
import { AuthProvider, useAuth } from './context/AuthContext';
import type { ViewId } from './types/pos';

const ADMIN_ONLY_VIEWS = new Set<ViewId>([
  'dashboard',
  'suppliers',
  'purchases',
  'inventory',
  'expenses',
  'register',
  'reports',
  'users',
]);

function PosWorkspace() {
  const { user, initializing } = useAuth();
  const [activeView, setActiveView] = useState<ViewId>('dashboard');

  // Set sensible default landing view whenever the signed-in user or role changes.
  useEffect(() => {
    if (!user) return;
    if (user.role === 'CASHIER') {
      setActiveView((prev) => (ADMIN_ONLY_VIEWS.has(prev) ? 'pos' : prev));
    } else {
      setActiveView('dashboard');
    }
  }, [user?.userId, user?.role]);

  if (initializing) {
    return (
      <div className="min-h-screen bg-[#f7f8fa] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="mx-auto h-6 w-6 rounded-full border-2 border-[#d0d5dd] border-t-[#14532d] animate-spin" />
          <p className="text-sm text-[#525d6d]">Connecting to store system...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const isAdmin = user.role === 'ADMIN';
  const safeView: ViewId =
    !isAdmin && ADMIN_ONLY_VIEWS.has(activeView) ? 'pos' : activeView;

  const handleSelectView = (next: ViewId) => {
    if (!isAdmin && ADMIN_ONLY_VIEWS.has(next)) {
      setActiveView('pos');
      return;
    }
    setActiveView(next);
  };

  let content = null;
  switch (safeView) {
    case 'dashboard':
      content = <DashboardView onNavigate={handleSelectView} />;
      break;
    case 'pos':
      content = <PosCheckoutView />;
      break;
    case 'sales':
      content = <SalesView />;
      break;
    case 'products':
      content = <ProductsView />;
      break;
    case 'customers':
      content = <CustomersView />;
      break;
    case 'suppliers':
      content = <SuppliersView />;
      break;
    case 'purchases':
      content = <PurchasesView />;
      break;
    case 'inventory':
      content = <InventoryView />;
      break;
    case 'expenses':
      content = <ExpensesView />;
      break;
    case 'register':
      content = <RegisterView />;
      break;
    case 'reports':
      content = <ReportsView />;
      break;
    case 'users':
      content = <UsersView />;
      break;
    case 'account':
      content = <AccountView />;
      break;
  }

  return (
    <AppShell activeView={safeView} onSelectView={handleSelectView}>
      {content}
    </AppShell>
  );
}

export function App() {
  return (
    <AuthProvider>
      <PosWorkspace />
    </AuthProvider>
  );
}

export default App;

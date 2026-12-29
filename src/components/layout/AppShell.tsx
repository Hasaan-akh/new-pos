import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Boxes,
  Calculator,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  ShoppingCart,
  Truck,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { ViewId } from '../../types/pos';
import { Button } from '../ui/Primitives';

interface NavItem {
  id: ViewId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  group: 'Counter' | 'Inventory' | 'Accounts' | 'Store';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, adminOnly: true, group: 'Counter' },
  { id: 'pos', label: 'Checkout', icon: ShoppingCart, group: 'Counter' },
  { id: 'sales', label: 'Sales', icon: ReceiptText, group: 'Counter' },

  { id: 'products', label: 'Products', icon: Package, group: 'Inventory' },
  { id: 'purchases', label: 'Purchases', icon: Truck, adminOnly: true, group: 'Inventory' },
  { id: 'inventory', label: 'Batches & Stock', icon: Boxes, adminOnly: true, group: 'Inventory' },

  { id: 'customers', label: 'Customers', icon: Users, group: 'Accounts' },
  { id: 'suppliers', label: 'Suppliers', icon: BookOpen, adminOnly: true, group: 'Accounts' },
  { id: 'expenses', label: 'Expenses', icon: Wallet, adminOnly: true, group: 'Accounts' },
  { id: 'register', label: 'Cash Register', icon: Calculator, adminOnly: true, group: 'Accounts' },

  { id: 'reports', label: 'Reports', icon: BarChart3, adminOnly: true, group: 'Store' },
  { id: 'users', label: 'Staff Accounts', icon: UserCog, adminOnly: true, group: 'Store' },
  { id: 'account', label: 'My Account', icon: KeyRound, group: 'Store' },
];

const VIEW_TITLES: Record<ViewId, { section: string; title: string }> = {
  dashboard: { section: 'Counter', title: 'Overview' },
  pos: { section: 'Counter', title: 'Checkout' },
  sales: { section: 'Counter', title: 'Sales History' },
  products: { section: 'Inventory', title: 'Products' },
  purchases: { section: 'Inventory', title: 'Purchases' },
  inventory: { section: 'Inventory', title: 'Batches & Stock Adjustments' },
  customers: { section: 'Accounts', title: 'Customers & Khata' },
  suppliers: { section: 'Accounts', title: 'Suppliers & Khata' },
  expenses: { section: 'Accounts', title: 'Shop Expenses' },
  register: { section: 'Accounts', title: 'Daily Cash Register' },
  reports: { section: 'Store', title: 'Reports & Export' },
  users: { section: 'Store', title: 'Staff Accounts' },
  account: { section: 'Store', title: 'My Account' },
};

const GROUPS: Array<'Counter' | 'Inventory' | 'Accounts' | 'Store'> = [
  'Counter',
  'Inventory',
  'Accounts',
  'Store',
];

export function AppShell({
  activeView,
  onSelectView,
  children,
}: {
  activeView: ViewId;
  onSelectView: (view: ViewId) => void;
  children: React.ReactNode;
}) {
  const { user, store, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isAdmin = user?.role === 'ADMIN';
  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const currentMeta = VIEW_TITLES[activeView];

  const handleNav = (id: ViewId) => {
    onSelectView(id);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-[#e4e7ec]">
      <div className="flex h-14 items-center justify-between border-b border-[#e4e7ec] px-5">
        <span className="text-[15px] font-semibold tracking-tight text-[#111827] truncate">
          {store.storeName}
        </span>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="rounded p-1 text-[#525d6d] hover:bg-[#f2f4f7] lg:hidden cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {GROUPS.map((group) => {
          const items = visibleItems.filter((item) => item.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group}>
              <p className="px-2.5 mb-1.5 text-[11px] font-medium text-[#667085]">{group}</p>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNav(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#eef5f0] font-medium text-[#14532d]'
                          : 'text-[#374151] hover:bg-[#f2f4f7] hover:text-[#111827]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-[#e4e7ec] p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[#111827]">{user?.fullName}</p>
            <p className="text-xs text-[#525d6d]">
              {user?.username} · {user?.role === 'ADMIN' ? 'Admin' : 'Cashier'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            aria-label="Sign out"
            title="Sign out"
            className="rounded-md p-2 text-[#525d6d] hover:bg-[#f2f4f7] hover:text-[#111827] cursor-pointer shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f7f8fa] flex">
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 h-screen sticky top-0 no-print">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden no-print"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/35"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-[264px] max-w-[82vw] h-full z-10">{sidebarContent}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-6 border-b border-[#e4e7ec] bg-white px-4 sm:px-6 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-md p-1.5 text-[#374151] hover:bg-[#f2f4f7] lg:hidden cursor-pointer shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="hidden sm:inline text-[#667085]">{currentMeta.section}</span>
              <span className="hidden sm:inline text-[#98a2b3]" aria-hidden="true">/</span>
              <h1 className="font-semibold text-[#111827] truncate">{currentMeta.title}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeView !== 'pos' && (
              <Button size="sm" onClick={() => onSelectView('pos')}>
                New Sale
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

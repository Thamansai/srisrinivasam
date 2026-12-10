import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  FileClock,
  FileSpreadsheet,
  Gift,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { ToastBanner } from './components/ui/Primitives.tsx';
import { useAuth } from './hooks/useAuth.ts';
import { databaseService } from './services/database.service.ts';
import { DashboardPage, type NavRoute } from './pages/DashboardPage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { GodownStockPage } from './pages/GodownStockPage.tsx';
import { PurchasesPage } from './pages/PurchasesPage.tsx';
import { SalesPage } from './pages/SalesPage.tsx';
import { SchemesPage } from './pages/SchemesPage.tsx';
import { CustomersPage } from './pages/CustomersPage.tsx';
import { DuePage } from './pages/DuePage.tsx';
import { ExpensesPage } from './pages/ExpensesPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { ExcelAgentPage } from './pages/ExcelAgentPage.tsx';
import { ImportHistoryPage } from './pages/ImportHistoryPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';

interface NavItem {
  id: NavRoute;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconClassName?: string;
  section?: 'core' | 'finance' | 'automation';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, section: 'core' },
  { id: 'products', label: 'Products', icon: Package, section: 'core' },
  { id: 'stock', label: 'Godown Stock', icon: Boxes, section: 'core' },
  { id: 'purchases', label: 'Purchases', icon: Truck, section: 'core' },
  { id: 'sales', label: 'Sales', icon: ShoppingCart, section: 'core' },
  { id: 'schemes', label: 'Free Bottles Report', icon: Gift, section: 'core' },
  { id: 'customers', label: 'Vehicles', icon: Truck, iconClassName: '-scale-x-100', section: 'core' },
  { id: 'due', label: 'Due', icon: Wallet, section: 'core' },
  { id: 'expenses', label: 'Income & Expenses', icon: Receipt, section: 'finance' },
  { id: 'reports', label: 'Reports', icon: BarChart3, section: 'finance' },
  { id: 'excel-agent', label: 'AI Excel Agent', icon: FileSpreadsheet, section: 'automation' },
  { id: 'imports', label: 'Import History', icon: FileClock, section: 'automation' },
  { id: 'settings', label: 'Settings', icon: Settings, section: 'automation' },
];

export default function App() {
  const auth = useAuth();
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [businessName, setBusinessName] = useState('Sri Srinivasam Enterprises');
  const [toast, setToast] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const [globalQuery, setGlobalQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ label: string; sub: string; route: NavRoute }>>([]);
  const [searchFocused, setSearchFocused] = useState(false);

  useEffect(() => {
    if (!auth.session || auth.schemaMissing) return;
    databaseService
      .getSettingsAndTemplates()
      .then((res) => setBusinessName(res.settings.business_name))
      .catch(() => {});
  }, [auth.session, auth.schemaMissing]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!auth.session || auth.schemaMissing) return;
    const q = globalQuery.trim().toLowerCase();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    let active = true;
    Promise.all([
      databaseService.listProducts(),
      databaseService.listCustomers(),
      databaseService.listSales(),
      databaseService.listPurchases(),
    ])
      .then(([prods, custs, sales, purs]) => {
        if (!active) return;
        const hits: Array<{ label: string; sub: string; route: NavRoute }> = [];
        for (const p of prods) {
          if (p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)) {
            hits.push({ label: p.name, sub: `Product · ${p.sku}`, route: 'products' });
          }
        }
        for (const c of custs) {
          if (
            c.name.toLowerCase().includes(q) ||
            c.shop_name.toLowerCase().includes(q) ||
            c.gst_number.toLowerCase().includes(q)
          ) {
            hits.push({
              label: c.shop_name || c.name,
              sub: c.gst_number ? `Vehicle · ${c.gst_number}` : 'Vehicle',
              route: 'customers',
            });
          }
        }
        for (const s of sales) {
          if (s.invoice_no.toLowerCase().includes(q) || s.customer_name_snapshot.toLowerCase().includes(q)) {
            hits.push({ label: s.invoice_no, sub: `Sale · ${s.customer_name_snapshot}`, route: 'sales' });
          }
        }
        for (const p of purs) {
          if (p.reference_no.toLowerCase().includes(q) || p.supplier_name.toLowerCase().includes(q)) {
            hits.push({ label: p.reference_no, sub: `Purchase · ${p.supplier_name}`, route: 'purchases' });
          }
        }
        setSearchResults(hits.slice(0, 8));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [globalQuery, auth.session, auth.schemaMissing]);

  if (auth.loading) {
    return (
      <div className="min-h-screen bg-[#F4F6F8] flex items-center justify-center text-sm text-[#667085]">
        Verifying Supabase session…
      </div>
    );
  }

  if (!auth.configured || !auth.session || auth.passwordRecoveryMode) {
    return (
      <AuthGate
        configured={auth.configured}
        configError={auth.configError}
        passwordRecoveryMode={auth.passwordRecoveryMode}
        onSignIn={auth.signIn}
        onSendReset={auth.sendPasswordReset}
        onUpdatePassword={auth.updatePassword}
        onClearRecovery={auth.clearRecoveryMode}
      />
    );
  }

  if (auth.schemaMissing) {
    return (
      <div className="min-h-screen bg-[#F4F6F8] flex items-center justify-center p-4">
        <div className="max-w-lg w-full rounded-xl border border-[#FDE68A] bg-white p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-[#92400E] shrink-0 mt-0.5" />
            <div>
              <h1 className="text-base font-semibold text-[#172033]">Database Migrations Pending</h1>
              <p className="mt-1 text-xs text-[#3D4A63] leading-relaxed">
                Signed in as <strong>{auth.user?.email}</strong>, but the Sri Srinivasam Enterprises PostgreSQL tables were not found in your Supabase project yet.
              </p>
            </div>
          </div>
          <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#3D4A63] bg-[#F4F6F8] rounded-lg p-3.5 border border-[#D9DEE7]">
            <li>Open your Supabase Dashboard → <strong>SQL Editor</strong>.</li>
            <li>Run <code className="font-mono">supabase/migrations/0001_initial_schema.sql</code>.</li>
            <li>Run <code className="font-mono">supabase/migrations/0002_ledger_rpcs.sql</code>.</li>
            <li>Click <strong>Retry Verification</strong> below.</li>
          </ol>
          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => auth.signOut()}
              className="h-9 rounded-lg border border-[#D9DEE7] bg-white px-3.5 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8]"
            >
              Sign Out
            </button>
            <button
              type="button"
              onClick={() => auth.refreshProfile()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 text-xs font-medium text-white hover:bg-[#2563EB]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Verification</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const currentNavLabel = NAV_ITEMS.find((i) => i.id === route)?.label ?? 'Dashboard';

  const navigate = (next: NavRoute) => {
    setRoute(next);
    setMobileNavOpen(false);
    setSearchFocused(false);
  };

  const handleSignOut = async () => {
    try {
      await auth.signOut();
    } catch (err) {
      setToast({ type: 'error', message: err instanceof Error ? err.message : 'Sign out failed' });
    }
  };

  const renderSidebarNav = () => (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex h-16 items-center justify-between border-b border-[#D9DEE7] px-5">
          <span className="text-[15px] font-bold tracking-tight text-[#172033] truncate">
            Sri Srinivasam Enterprises
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="rounded-lg p-1.5 text-[#667085] lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="space-y-5 p-3" aria-label="Primary Navigation">
          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold text-[#667085]">Godown Operations</div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === 'core').map((item) => {
                const Icon = item.icon;
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-[#3D4A63] hover:bg-[#F4F6F8] hover:text-[#172033]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${active ? 'text-[#1D4ED8]' : 'text-[#667085]'} ${
                        item.iconClassName ?? ''
                      }`}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold text-[#667085]">Finance & Reporting</div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === 'finance').map((item) => {
                const Icon = item.icon;
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-[#3D4A63] hover:bg-[#F4F6F8] hover:text-[#172033]'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#1D4ED8]' : 'text-[#667085]'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold text-[#667085]">Excel Automation & Admin</div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === 'automation').map((item) => {
                const Icon = item.icon;
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'text-[#3D4A63] hover:bg-[#F4F6F8] hover:text-[#172033]'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#1D4ED8]' : 'text-[#667085]'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>
      </div>

      <div className="border-t border-[#D9DEE7] px-4 py-3 text-xs text-[#667085] space-y-2">
        <div>
          <div className="truncate font-medium text-[#172033]">{businessName}</div>
          <div className="mt-0.5 truncate">
            {auth.profile?.full_name || auth.user?.email} · {auth.profile?.role ?? 'operator'}
          </div>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#D9DEE7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#3D4A63] hover:bg-[#F4F6F8] hover:text-[#B42318]"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F6F8] text-[#172033] flex">
      <aside className="hidden lg:block w-[252px] shrink-0 border-r border-[#D9DEE7] bg-white sticky top-0 h-screen overflow-y-auto">
        {renderSidebarNav()}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#172033]/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-[264px] bg-white h-full border-r border-[#D9DEE7] overflow-y-auto">
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#D9DEE7] bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg p-2 text-[#3D4A63] hover:bg-[#F4F6F8] lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-[#667085] whitespace-nowrap truncate">
              <span className="hidden sm:inline">Sri Srinivasam Enterprises</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-[#172033]">{currentNavLabel}</span>
            </div>
          </div>

          <div className="relative flex-1 max-w-md hidden md:block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
            <input
              type="search"
              value={globalQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder="Jump to product, customer, invoice, or purchase…"
              className="h-9 w-full rounded-lg border border-[#D9DEE7] bg-[#F4F6F8]/60 pl-9 pr-3 text-xs text-[#172033] focus:bg-white focus:border-[#2563EB] focus:outline-none"
            />
            {searchFocused && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 top-11 z-40 rounded-xl border border-[#D9DEE7] bg-white shadow-lg divide-y divide-[#D9DEE7]/60 overflow-hidden">
                {searchResults.map((hit, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onMouseDown={() => {
                      navigate(hit.route);
                      setGlobalQuery('');
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-[#EFF6FF]"
                  >
                    <span className="font-medium text-[#172033]">{hit.label}</span>
                    <span className="text-[#667085]">{hit.sub}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('excel-agent')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D9DEE7] bg-white px-3 text-xs font-medium text-[#172033] hover:bg-[#F4F6F8] whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span className="hidden sm:inline">Upload Excel</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('sales')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 text-xs font-medium text-white hover:bg-[#2563EB] whitespace-nowrap"
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              <span>Sales</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {route === 'dashboard' && <DashboardPage onNavigate={navigate} businessName={businessName} onToast={setToast} />}
          {route === 'products' && <ProductsPage onToast={setToast} />}
          {route === 'stock' && <GodownStockPage onToast={setToast} />}
          {route === 'purchases' && <PurchasesPage onToast={setToast} />}
          {route === 'sales' && <SalesPage onToast={setToast} />}
          {route === 'schemes' && <SchemesPage onToast={setToast} />}
          {route === 'customers' && <CustomersPage onToast={setToast} />}
          {route === 'due' && <DuePage onToast={setToast} />}
          {route === 'expenses' && <ExpensesPage onToast={setToast} />}
          {route === 'reports' && <ReportsPage onToast={setToast} />}
          {route === 'excel-agent' && <ExcelAgentPage onToast={setToast} onNavigate={navigate} />}
          {route === 'imports' && <ImportHistoryPage onToast={setToast} />}
          {route === 'settings' && (
            <SettingsPage
              onToast={setToast}
              onSettingsUpdated={(name) => setBusinessName(name)}
              profile={auth.profile}
              onUpdateProfile={auth.updateProfile}
              onUpdatePassword={auth.updatePassword}
            />
          )}
        </main>
      </div>

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

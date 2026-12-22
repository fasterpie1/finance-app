import { useState, useEffect, useCallback, useRef, useLayoutEffect, useId } from 'react';
import { useDashboard } from './store/useDashboard';
import { MonthDangerZone, MonthUndoToast } from './components/MonthDangerZone';
import { AppOpeningAnimation } from './components/AppOpeningAnimation';
import { GooeyFab } from './components/GooeyFab';
import { SubscriptionsView } from './components/SubscriptionsView';
import { LiquidNavIndicator } from './components/LiquidNavIndicator';
import { RollingNumber } from './components/RollingNumber';
import { SummaryCard } from './components/SummaryCard';
import { MonthlyLimitHero } from './components/MonthlyLimitHero';
import { MonthOverviewCards } from './components/MonthOverviewCards';
import { InstallmentsOverview } from './components/InstallmentsOverview';
import { SpendingMonthView } from './components/SpendingMonthView';
import { CategoryBudgetLimits } from './components/CategoryBudgetLimits';
import { QuickEntrySheet, type QuickEntryMode } from './components/QuickEntrySheet';
import { SavedWave } from './components/SavedWave';
import { TransactionsView } from './components/TransactionsView';
import { BillRow } from './components/BillRow';
import { InlineAddRow } from './components/InlineAddRow';
import { CreditCardView } from './components/CreditCardView';
import { ChatView } from './components/ChatView';
import { StatementImportPanel, type StatementImportPanelHandle } from './components/StatementImportPanel';
import { CategoryChart } from './components/CategoryChart';
import { CardSpendingChart } from './components/CardSpendingChart';
import { SpendingPace } from './components/SpendingPace';
import { DailySpendingChart } from './components/DailySpendingChart';
import { MonthlySpendingInsights } from './components/MonthlySpendingInsights';
import { SpendingCarousel } from './components/SpendingCarousel';
import './components/SpendingInsights.css';
import { RecurringChargesNotice } from './components/RecurringChargesNotice';
import { PriceChangeNotice } from './components/PriceChangeNotice';
import { IncomeSourcesModal } from './components/IncomeSourcesModal';
import { AuthPanel } from './components/AuthPanel';
import { DailyBillNotification } from './components/DailyBillNotification';
import { GoogleCalendarSettings } from './components/GoogleCalendarSettings';
import { CalendarReminderButton } from './components/CalendarReminderButton';
import { ConfirmDialog } from './components/ConfirmDialog';
import { useModalA11y } from './hooks/useModalA11y';
import { getBillNotifications, type BillNotification } from './store/useDashboard';
import { createCalendarEvent, deleteCalendarEvent, listCalendarEvents, updateCalendarEvent } from './services/googleCalendar';
import { billReminderInput, invoiceReminderInput } from './services/calendarReminders';
import { findOrCreatePaymentCard, findPaymentCard, getCardDueDay, getPaymentCardLabel, groupInvoicesByCard, resolveBillCardId, setPaymentCardDueDay, usePaymentCards } from './services/paymentCards';
import { type AssistantUniverse } from './services/assistantContext';
import { findCategoryId, planAssistantCommand, type AssistantCommand, type AssistantCommandHost } from './services/assistantCommands';
import { type Bill, type BudgetMonth, MONTH_NAMES, getMonthIndex } from './types';
import { amountToCents, centsToAmount, getBillPersonalAmountCents, getCardCharges, getCardTotalWithPendingBillsCents, splitAmountEqually } from './services/cardTransactions';
import { safeSetItem } from './services/safeStorage';
import { monthDepositsCents, reservedCents } from './services/vault';
import { getSalaryForecast, isCurrentBudgetMonth } from './services/salaryForecast';
import { SalaryForecastChip, SalaryForecastSheet } from './components/SalaryForecastSheet';
import { VaultSheet, type VaultTab } from './components/VaultSheet';
import { InvestSheet } from './components/InvestSheet';
import { getAppUpdate, watchAppUpdate } from './services/appVersion';
import { getMonthPaymentStatus, getPastMonthPaymentStatus } from './services/monthStatus';
import { PreferencesProvider, usePreferences, type AppLocale, type DisplayCurrency } from './i18n';

type Tab = 'dashboard' | 'cartao' | 'transactions' | 'chat';

const GOAL_SPARKS = [
  { x: '12%', y: '18%', dx: -14, dy: -18 },
  { x: '80%', y: '14%', dx: 16, dy: -16 },
  { x: '88%', y: '70%', dx: 18, dy: 10 },
  { x: '8%', y: '74%', dx: -16, dy: 12 },
  { x: '50%', y: '6%', dx: 0, dy: -20 },
];
type AddSection = 'fixed' | 'variable' | null;

const SECTIONS_KEY = 'financa_sections_v1';
const PRIVACY_KEY = 'financa_privacy';
const LAYOUT_KEY = 'financa_layout_order';
const THEME_KEY = 'financa_theme';
const DAILY_NOTIFICATION_KEY = 'financa_daily_bill_notification_v1';

type SectionId = 'limits' | 'savings' | 'fixed' | 'cartao_preview' | 'variable' | 'chart' | 'backup';

const DEFAULT_ORDER: SectionId[] = ['fixed', 'cartao_preview', 'variable', 'chart', 'limits', 'savings', 'backup'];
const LEGACY_DEFAULT_ORDER: SectionId[] = ['savings', 'fixed', 'cartao_preview', 'variable', 'chart', 'backup'];
const PREVIOUS_DEFAULT_ORDER: SectionId[] = ['fixed', 'cartao_preview', 'variable', 'chart', 'savings', 'backup'];
const PREVIOUS_FULL_DEFAULT_ORDER: SectionId[] = ['limits', 'fixed', 'cartao_preview', 'variable', 'chart', 'savings', 'backup'];
const SECTION_IDS: SectionId[] = ['limits', 'savings', 'fixed', 'cartao_preview', 'variable', 'chart', 'backup'];

function loadSections(): Record<string, boolean> {
  try { const raw = localStorage.getItem(SECTIONS_KEY); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
  return {};
}
function saveSections(sections: Record<string, boolean>) {
  // O mesmo blob guarda a seção do cartão e os blocos abertos: mesclar evita apagar o que a tela
  // do cartão escreveu depois que este estado foi lido no mount.
  let stored: Record<string, unknown> = {};
  try { const raw = localStorage.getItem(SECTIONS_KEY); if (raw) stored = JSON.parse(raw) ?? {}; } catch { /* ignore */ }
  safeSetItem(SECTIONS_KEY, JSON.stringify({ ...stored, ...sections }));
}
function loadPrivacy(): boolean {
  try { return localStorage.getItem(PRIVACY_KEY) === 'true'; } catch { return false; }
}
function loadTheme(): 'dark' | 'light' {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}
function getLocalDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
function loadLayoutOrder(): SectionId[] {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (raw) {
      const arr: unknown = JSON.parse(raw);
      if (Array.isArray(arr) && arr.every((id): id is SectionId => typeof id === 'string' && SECTION_IDS.includes(id as SectionId))) {
        const order = arr as SectionId[];
        if (order.length === DEFAULT_ORDER.length
          && new Set(order).size === SECTION_IDS.length
          && SECTION_IDS.every((id) => order.includes(id))) {
          return order.join(',') === PREVIOUS_FULL_DEFAULT_ORDER.join(',') ? DEFAULT_ORDER : order;
        }
        const previousIds = SECTION_IDS.filter((id) => id !== 'limits');
        if (order.length === previousIds.length
          && new Set(order).size === previousIds.length
          && previousIds.every((id) => order.includes(id))) {
          if (order.join(',') === LEGACY_DEFAULT_ORDER.join(',')) return DEFAULT_ORDER;
          if (order.join(',') === PREVIOUS_DEFAULT_ORDER.join(',')) return DEFAULT_ORDER;
          const insertionPoint = Math.min(order.indexOf('chart') + 1, order.length);
          return [...order.slice(0, insertionPoint), 'limits', ...order.slice(insertionPoint)];
        }
      }
    }
  } catch { /* ignore */ }
  return DEFAULT_ORDER;
}
function saveLayoutOrder(order: SectionId[]) {
  safeSetItem(LAYOUT_KEY, JSON.stringify(order));
}

function refreshPwaAssets(version: string): void {
  const assetLinks = [
    ['icon-192.png', 'icon-192'],
    ['apple-touch-icon.png', 'apple-touch-icon'],
    ['manifest.json', 'manifest'],
  ] as const;
  assetLinks.forEach(([asset, rel]) => {
    const link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (link) link.href = `${import.meta.env.BASE_URL}${asset}?v=${encodeURIComponent(version)}`;
  });
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach((link) => {
    link.href = `${import.meta.env.BASE_URL}icon-192.png?v=${encodeURIComponent(version)}`;
  });
}

function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let tallest = vv.height;
    let referenceWidth = vv.width;
    const check = () => {
      // O chat precisa medir exatamente o que aparece: com 100dvh o shell continua do tamanho
      // de antes do teclado e o navegador rola o documento, escondendo a última resposta.
      document.documentElement.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
      // Com resizes-visual o navegador desloca o viewport visual (offsetTop) em vez de rolar o
      // documento: sem compensar isso o chat ficava pendurado acima da borda superior.
      document.documentElement.style.setProperty('--vv-offset', `${Math.round(vv.offsetTop)}px`);
      // Com o zoom de pinça liberado, vv.height encolhe sem nenhum teclado: multiplicar pela
      // escala devolve a altura visível invariante a zoom, que só cai de verdade com teclado.
      const visivel = vv.height * vv.scale;
      // Rotação muda a largura e a altura juntas; reinicia a referência em vez de ocultar a navegação.
      if (Math.abs(vv.width - referenceWidth) > 100) {
        referenceWidth = vv.width;
        tallest = visivel;
      } else {
        tallest = Math.max(tallest, visivel);
      }
      // Em resizes-content o innerHeight encolhe junto com o viewport, então a razão antiga
      // nunca disparava; a maior altura já medida funciona nos dois modos.
      setOpen(tallest - visivel > 140);
    };
    check();
    vv.addEventListener('resize', check);
    vv.addEventListener('scroll', check);
    return () => { vv.removeEventListener('resize', check); vv.removeEventListener('scroll', check); };
  }, []);
  return open;
}

/* ─── SVG Icons ─── */
const IconDashboard = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" />
  </svg>
);
const IconTransactions = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 4h14v16H5z" /><path d="M8 8h8M8 12h8M8 16h5" />
  </svg>
);
const IconCard = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="1" y="4" width="22" height="16" rx="2" /><line x1="1" y1="10" x2="23" y2="10" />
  </svg>
);
const IconChat = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
  </svg>
);
const IconSettings = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" /><path d="m19.4 15 .1.1a2 2 0 0 1-2.8 2.8l-.1-.1a2 2 0 0 0-3.4 1.4v.2a2 2 0 0 1-4 0v-.2a2 2 0 0 0-3.4-1.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A2 2 0 0 0 3.7 11H3.5a2 2 0 0 1 0-4h.2A2 2 0 0 0 5.1 3.6L5 3.5a2 2 0 1 1 2.8-2.8l.1.1A2 2 0 0 0 11.3 2h.2a2 2 0 0 1 4 0v.2a2 2 0 0 0 3.4 1.4l.1-.1A2 2 0 1 1 21.8 6l-.1.1A2 2 0 0 0 20.3 9h.2a2 2 0 0 1 0 4h-.2a2 2 0 0 0-.9 2Z" />
  </svg>
);
const IconSun = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>;
const IconMoon = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3 6.5 6.5 0 0 0 21 12.8Z" /></svg>;
const IconClose = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>;
const IconRefresh = ({ spinning }: { spinning: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ animation: spinning ? 'spin 0.8s linear infinite' : undefined }}>
    <path d="M20 11a8.1 8.1 0 0 0-15.5-2M4 5v4h4" /><path d="M4 13a8.1 8.1 0 0 0 15.5 2M20 19v-4h-4" />
  </svg>
);
const IconEyeOpen = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
  </svg>
);
const IconEyeClosed = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);
const IconChevron = ({ open }: { open: boolean }) => (
  <svg className="app-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ transform: open ? 'rotate(180deg)' : 'none' }}>
    <path d="M2 4l4 4 4-4" stroke="#444" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/* ─── Grip Icon for drag handle ─── */
const GripIcon = () => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center' }}>
    <div style={{ display: 'flex', gap: 3 }}>
      {[0, 1, 2].map(i => <div key={i} style={{ width: 4, height: 4, borderRadius: 1, background: '#444' }} />)}
    </div>
    <div style={{ display: 'flex', gap: 3 }}>
      {[0, 1, 2].map(i => <div key={i} style={{ width: 4, height: 4, borderRadius: 1, background: '#444' }} />)}
    </div>
  </div>
);

/* ─── Progress Bar ─── */
function ProgressBar({ value, max, color }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div className="theme-progress-track" style={{ background: '#1a1a1a', borderRadius: 3, height: 4, width: '100%', overflow: 'hidden' }}>
      <div style={{ height: '100%', width: `${pct}%`, background: color || (pct > 80 ? '#ef4444' : pct > 50 ? '#f59e0b' : '#10b981'), borderRadius: 3, transition: 'width 0.4s ease' }} />
    </div>
  );
}

/* ─── Collapsible Section ─── */
function CollapsibleSection({ id, title, count, totalAmount, isOpen, onToggle, rightAction, children, hideValues, editMode }: {
  id?: string; title: string; count?: number; totalAmount?: number; isOpen: boolean; onToggle: () => void; rightAction?: React.ReactNode; children: React.ReactNode; hideValues?: boolean; editMode?: boolean;
}) {
  const { formatMoney } = usePreferences();
  const contentId = useId();
  return (
    <section id={id} className="app-section" style={{ background: '#111', border: `1px solid ${editMode ? '#2a3a4a' : '#1a1a1a'}`, borderRadius: 10, padding: '14px 16px', transition: 'border-color 0.2s', position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: isOpen && !editMode ? 12 : 0, transition: 'margin-bottom 180ms ease' }}>
        <div className="app-section-toggle" role={editMode ? undefined : 'button'} tabIndex={editMode ? -1 : 0} aria-expanded={isOpen} aria-controls={contentId} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: editMode ? 'default' : 'pointer', flex: 1 }} onClick={editMode ? undefined : onToggle} onKeyDown={editMode ? undefined : (event) => activateOnKey(event, onToggle)}>
          {!editMode && <IconChevron open={isOpen} />}
          <h3 style={{ margin: 0, fontSize: 11, fontWeight: 600, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{title}</h3>
          {count !== undefined && <span className="theme-count-pill" style={{ fontSize: 10, fontWeight: 600, color: '#8b8b8b', background: '#151515', border: '1px solid #1e1e1e', borderRadius: 4, padding: '1px 6px' }}>{count}</span>}
          {totalAmount !== undefined && !isOpen && !editMode && <span className="privacy-mask theme-value-red" style={{ fontSize: 12, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#ef4444', marginLeft: 'auto', paddingRight: 8, transition: 'color 0.2s' }}>{hideValues ? '••••' : formatMoney(totalAmount)}</span>}
        </div>
        {isOpen && !editMode && rightAction}
      </div>
      <div id={contentId} key={isOpen && !editMode ? 'open' : 'closed'} className={isOpen && !editMode ? 'app-section-body is-open' : 'app-section-body'}>{isOpen && !editMode && <div className="app-section-content">{children}</div>}</div>
    </section>
  );
}

/** Elementos não interativos que respondem a clique precisam de atalho de teclado equivalente. */
function activateOnKey(event: React.KeyboardEvent, handler: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    handler();
  }
}

function EmptyState({ label, action, onAction }: { label: string; action?: string; onAction?: () => void }) {
  return (
    <div className="theme-empty-state" style={{ background: '#0e0e0e', border: '1px dashed #1e1e1e', borderRadius: 8, padding: 20, textAlign: 'center', color: '#8b8b8b', fontSize: 12 }}>
      <div>{label}</div>
      {action && onAction && <button type="button" className="theme-empty-action" onClick={onAction} style={{ marginTop: 10, background: '#111520', border: '1px solid #1e2a3e', borderRadius: 6, color: '#60a5fa', cursor: 'pointer', padding: '7px 14px', fontSize: 12, fontWeight: 600 }}>{action}</button>}
    </div>
  );
}

/* ─── Main App ─── */
function App({ userId, signOut }: { userId: string | null; signOut: () => void }) {
  const { t, formatMoney, formatMonthShort: formatLocalizedMonthShort, locale, currency, setLocale, setCurrency, parseAmount, categoryLabel, categoryOptions, addCategory } = usePreferences();
  const formatCurrency = formatMoney;
  const formatMonthShort = formatLocalizedMonthShort;
  const db = useDashboard(userId);
  const incomeMonthIndex = getMonthIndex(db.selectedMonth.name);
  const previousIncomeMonthIndex = (incomeMonthIndex - 1 + MONTH_NAMES.length) % MONTH_NAMES.length;
  const previousIncomeMonthYear = incomeMonthIndex === 0 ? db.selectedMonth.year - 1 : db.selectedMonth.year;
  const previousMonth = db.months.find((month) =>
    month.name.toLowerCase() === MONTH_NAMES[previousIncomeMonthIndex].toLowerCase()
      && month.year === previousIncomeMonthYear
  );
  const paymentCards = usePaymentCards(userId);
  const [tab, setTab] = useState<Tab>('dashboard');
  // Tela "Gastos do mês", aberta pelo resumo do mês; trocar de aba volta ao dashboard normal.
  const [spendingViewOpen, setSpendingViewOpen] = useState(false);
  if (tab !== 'dashboard' && spendingViewOpen) setSpendingViewOpen(false);
  // Tela só de assinaturas, aberta pelo card "Assinaturas" do Início.
  const [subscriptionsViewOpen, setSubscriptionsViewOpen] = useState(false);
  if (tab !== 'dashboard' && subscriptionsViewOpen) setSubscriptionsViewOpen(false);
  const celebratedPaidMonths = useRef(new Set<string>());
  const [paymentCelebrationKey, setPaymentCelebrationKey] = useState(0);
  // Direção da troca de aba: a tela nova desliza a partir do lado da aba tocada.
  const [previousTab, setPreviousTab] = useState<Tab>(tab);
  const [tabDirection, setTabDirection] = useState<'forward' | 'back' | 'none'>('none');
  if (previousTab !== tab) {
    const order: Tab[] = ['dashboard', 'cartao', 'transactions', 'chat'];
    const from = order.indexOf(previousTab);
    const to = order.indexOf(tab);
    setPreviousTab(tab);
    setTabDirection(from < 0 || to < 0 ? 'none' : to > from ? 'forward' : 'back');
  }
  const [addSection, setAddSection] = useState<AddSection>(null);
  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const fabTriggerRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [quickEntryMode, setQuickEntryMode] = useState<QuickEntryMode>('home');
  const [quickEntrySuccess, setQuickEntrySuccess] = useState<string | null>(null);
  const [quickEntryBatch, setQuickEntryBatch] = useState<{ id: number; count: number; totalCents: number; source: 'invoice' | 'expense' } | null>(null);
  const [invoiceWaveFullScreenId, setInvoiceWaveFullScreenId] = useState<number | null>(null);
  const [quickPrompt, setQuickPrompt] = useState<string | null>(null);
  const statementImportRef = useRef<StatementImportPanelHandle>(null);
  const [incomeModalOpen, setIncomeModalOpen] = useState(false);
  const [forecastOpen, setForecastOpen] = useState(false);
  const [vaultTab, setVaultTab] = useState<VaultTab | null>(null);
  const [investFor, setInvestFor] = useState<{ boxId?: string } | null>(null);
  // Cópia dos meses antes de limpar/excluir, para o "Desfazer" dos 10 segundos.
  const [monthUndo, setMonthUndo] = useState<{ text: string; snapshot: BudgetMonth[]; selectedId: string } | null>(null);
  const closeMonthUndo = useCallback(() => setMonthUndo(null), []);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const keyboardOpen = useKeyboardOpen();
  const [theme, setTheme] = useState<'dark' | 'light'>(loadTheme);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmKind, setConfirmKind] = useState<null | 'reset' | 'copyBills'>(null);
  const closeConfirm = useCallback(() => setConfirmKind(null), []);
  const [dismissedSyncMessage, setDismissedSyncMessage] = useState<string | null>(null);
  const [dismissedSyncNotice, setDismissedSyncNotice] = useState<string | null>(null);
  const syncBannerMessage = db.syncError ?? (db.syncNotice !== dismissedSyncNotice ? db.syncNotice : null);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const invoiceBatchId = invoiceWaveFullScreenId;
  useEffect(() => {
    if (invoiceBatchId === null) return;
    const timer = window.setTimeout(() => {
      setInvoiceWaveFullScreenId((current) => current === invoiceBatchId ? null : current);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [invoiceBatchId]);
  useEffect(() => watchAppUpdate(setUpdateVersion), []);
  useEffect(() => {
    if (!db.syncNotice || db.syncError) return;
    const timer = window.setTimeout(() => setDismissedSyncNotice(db.syncNotice), 8000);
    return () => window.clearTimeout(timer);
  }, [db.syncNotice, db.syncError]);
  const refreshSharedData = async () => {
    const version = await getAppUpdate();
    if (version) { setUpdateVersion(version); return; }
    await db.refreshData();
  };
  const reloadApp = () => {
    if (!updateVersion) return;
    refreshPwaAssets(updateVersion);
    window.location.reload();
  };
  const [helpOpen, setHelpOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const clearQuickPrompt = useCallback(() => setQuickPrompt(null), []);
  const settingsRef = useModalA11y<HTMLElement>(settingsOpen && !helpOpen, closeSettings);
  const helpRef = useModalA11y<HTMLElement>(helpOpen, closeHelp);
  const monthButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const headerRef = useRef<HTMLElement>(null);
  const [dailyNotifications, setDailyNotifications] = useState<BillNotification[]>([]);
  const [dailyNotificationOpen, setDailyNotificationOpen] = useState(false);
  const [goalEditing, setGoalEditing] = useState(false);
  const [goalInput, setGoalInput] = useState('');
  const [savedAmountEditing, setSavedAmountEditing] = useState(false);
  const [savedAmountInput, setSavedAmountInput] = useState('');
  const [calendarWorkingId, setCalendarWorkingId] = useState<string | null>(null);
  const calendarWorkingRef = useRef<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [monthStatusDate, setMonthStatusDate] = useState(() => new Date());

  useEffect(() => {
    let timer: number;
    const scheduleMonthBoundaryUpdate = () => {
      const now = new Date();
      const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      timer = window.setTimeout(() => {
        setMonthStatusDate(new Date());
        scheduleMonthBoundaryUpdate();
      }, Math.max(0, nextMonth.getTime() - now.getTime() + 50));
    };
    const updateWhenVisible = () => {
      if (!document.hidden) setMonthStatusDate(new Date());
    };

    scheduleMonthBoundaryUpdate();
    document.addEventListener('visibilitychange', updateWhenVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', updateWhenVisible);
    };
  }, []);

  useEffect(() => {
    document.body.dataset.theme = theme;
    safeSetItem(THEME_KEY, theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f4f5f7' : '#0a0a0a');
  }, [theme]);

  // O callback do Google abre o app de novo, na aba do popup, com ?google_calendar=... no endereço.
  // Aqui e não dentro de Configurações: o popup nunca abre o painel, e sem este aviso a janela fica
  // parada mostrando o app e a tela de "Conectando" do outro lado nunca termina.
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('google_calendar');
    if (!result || !window.opener) return;
    window.opener.postMessage({ type: 'google-calendar-oauth', status: result }, window.location.origin);
    window.close();
  }, []);

  useEffect(() => {
    const centerSelectedMonth = () => {
      const selectedButton = monthButtonRefs.current[db.selectedMonthId];
      const scrollContainer = selectedButton?.parentElement;
      if (!selectedButton || !scrollContainer) return;

      const containerRect = scrollContainer.getBoundingClientRect();
      const buttonRect = selectedButton.getBoundingClientRect();
      const targetLeft = scrollContainer.scrollLeft
        + buttonRect.left
        - containerRect.left
        - (scrollContainer.clientWidth - buttonRect.width) / 2;
      scrollContainer.scrollLeft = Math.max(
        0,
        Math.min(targetLeft, scrollContainer.scrollWidth - scrollContainer.clientWidth),
      );
    };

    centerSelectedMonth();
    window.addEventListener('resize', centerSelectedMonth);
    return () => window.removeEventListener('resize', centerSelectedMonth);
  }, [db.months, db.selectedMonthId, tab]);

  // A barra de meses cola embaixo do header, cuja altura muda com a safe area do dispositivo.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const publish = () => document.documentElement.style.setProperty('--app-header-height', `${Math.round(header.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const todayKey = getLocalDateKey();
    let cancelled = false;
    try {
      if (localStorage.getItem(DAILY_NOTIFICATION_KEY) === todayKey) return;
      const upcoming = getBillNotifications(db.months, new Date(), paymentCards);
      if (upcoming.length === 0) return;
      const timer = window.setTimeout(() => {
        if (cancelled) return;
        safeSetItem(DAILY_NOTIFICATION_KEY, todayKey);
        setDailyNotifications(upcoming);
        setDailyNotificationOpen(true);
      }, 0);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    } catch {
      // A storage failure should not block the dashboard.
    }
  }, [db.months, paymentCards]);

  const [hideValues, setHideValues] = useState(loadPrivacy);
  const togglePrivacy = () => {
    setHideValues((prev) => {
      const next = !prev;
      safeSetItem(PRIVACY_KEY, String(next));
      return next;
    });
  };

  const [sections, setSections] = useState<Record<string, boolean>>(loadSections);
  // Muda quando o resumo pede para abrir "Gastos no cartão por categoria": o carrossel remonta no slide certo.
  const [carouselNonce, setCarouselNonce] = useState(0);
  const isSectionOpen = (key: string, defaultOpen = true) => sections[key] ?? defaultOpen;
  const toggleSection = (key: string) => {
    setSections((prev) => { const next = { ...prev, [key]: !(prev[key] ?? true) }; saveSections(next); return next; });
  };
  // Leva até um bloco depois que a aba/seção renderizou (troca de aba anima ~400 ms).
  const scrollToWhenReady = (elementId: string) => {
    let tries = 0;
    const attempt = () => {
      const element = document.getElementById(elementId);
      if (element) {
        const header = document.querySelector('.app-header')?.getBoundingClientRect().height ?? 0;
        window.scrollTo({ top: element.getBoundingClientRect().top + window.scrollY - header - 12, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      } else if (tries++ < 10) {
        window.setTimeout(attempt, 80);
      }
    };
    window.setTimeout(attempt, 120);
  };
  // Layout order
  const [layoutOrder, setLayoutOrder] = useState<SectionId[]>(loadLayoutOrder);
  const [editMode, setEditMode] = useState(false);
  // Mesmas props para a aba Cartão e para a janela "Compra manual" (só o formulário).
  const renderCardView = (key: string, extra: Partial<React.ComponentProps<typeof CreditCardView>>) => (
    <CreditCardView
      key={key}
            userId={userId}
            selectedMonthId={db.selectedMonthId}
            onAddReimbursement={db.recordReimbursement} onRemoveReimbursement={db.undoReimbursement}
            onReclassifyRecurring={(charge) => db.reclassifyRecurringCharges(charge.occurrences, 'assinatura')}
            onRepeatCharge={repeatCharge}
            selectedMonthName={db.selectedMonth.name} selectedMonthYear={db.selectedMonth.year}
            creditCardInvoices={db.selectedMonth.creditCardInvoices ?? []} linkedFixedBills={linkedFixedBills} monthBills={db.selectedMonth.bills} allMonths={db.months}
            debitPixBills={db.debitPixBills}
            onTogglePaid={db.togglePaid} onSaveBill={db.saveBill} onDeleteBill={db.deleteBill}
            onAddPurchase={db.addCreditCardPurchase} onAddPurchasesBatch={db.addCreditCardPurchasesBatch} getAffectedMonths={db.getAffectedMonths}
            onImportInvoice={db.addCreditCardInvoice} onUpdateInvoice={db.updateCreditCardInvoice}
            onClassifyTransactions={(transactionIds, category) => db.patchCreditCardTransactions(transactionIds, { category })}
            onPayCreditCard={payCreditCardWithCalendar} onUnpayCreditCard={db.unpayCreditCard}
            creditCardDueDay={db.selectedMonth.creditCardDueDay} onUpdateCreditCardDueDay={updateInvoiceDueDayWithCalendar}
            invoiceCalendarEventId={db.selectedMonth.creditCardCalendarEventId} invoiceCalendarEventIds={db.selectedMonth.creditCardCalendarEventIds} onInvoiceCalendarReminder={(cardId) => void addInvoiceReminder(cardId)} invoiceCalendarReminderLoading={calendarWorkingId?.startsWith(`invoice:${db.selectedMonth.id}`) ?? false}
            paymentCards={paymentCards}
            hideValues={hideValues}
      {...extra}
    />
  );
  // "Compra manual" abre a janela com o formulário, sem sair da tela em que a pessoa está.
  const openManualPurchase = useCallback(() => {
    setQuickEntryMode('manual');
    setQuickEntrySuccess(null);
    setQuickEntryBatch(null);
    setQuickPrompt(null);
    setQuickEntryOpen(true);
  }, []);

  // ─── DRAG TO REORDER STATE ───
  const [dragId, setDragId] = useState<SectionId | null>(null);
  const [dragDelta, setDragDelta] = useState(0);
  const dragMeta = useRef({ startY: 0, heights: {} as Record<string, number> });
  const layoutOrderRef = useRef(layoutOrder);
  useEffect(() => {
    layoutOrderRef.current = layoutOrder;
  }, [layoutOrder]);
  const flipRef = useRef<{ id: SectionId; delta: number } | null>(null);
  const prevOrderStr = useRef(layoutOrder.join(','));
  const GAP = 20; // matches the flex container gap

  // Start drag from grip handle
  const onDragStart = useCallback((id: SectionId, clientY: number) => {
    const heights: Record<string, number> = {};
    layoutOrderRef.current.forEach(sId => {
      const el = document.getElementById(`sw-${sId}`);
      if (el) heights[sId] = el.offsetHeight;
    });
    dragMeta.current = { startY: clientY, heights };
    setDragId(id);
    setDragDelta(0);
  }, []);

  // Touch/mouse move and end handlers
  useEffect(() => {
    if (!dragId) return;

    const handleMove = (clientY: number) => {
      let delta = clientY - dragMeta.current.startY;
      const order = layoutOrderRef.current;
      const idx = order.indexOf(dragId);
      const { heights } = dragMeta.current;

      // Check swap DOWN
      if (delta > 0 && idx < order.length - 1) {
        const nextId = order[idx + 1];
        const nextH = heights[nextId] || 0;
        if (nextH > 0 && delta > (nextH + GAP) * 0.45) {
          // Prepare FLIP for the displaced item
          const draggedH = heights[dragId] || 0;
          flipRef.current = { id: nextId, delta: draggedH + GAP };

          const newOrder = [...order];
          [newOrder[idx], newOrder[idx + 1]] = [newOrder[idx + 1], newOrder[idx]];
          layoutOrderRef.current = newOrder;
          setLayoutOrder(newOrder);
          saveLayoutOrder(newOrder);
          const shift = nextH + GAP;
          dragMeta.current.startY += shift;
          delta -= shift;
        }
      }

      // Check swap UP
      if (delta < 0 && idx > 0) {
        const prevId = order[idx - 1];
        const prevH = heights[prevId] || 0;
        if (prevH > 0 && -delta > (prevH + GAP) * 0.45) {
          // Prepare FLIP for the displaced item
          const draggedH = heights[dragId] || 0;
          flipRef.current = { id: prevId, delta: -(draggedH + GAP) };

          const newOrder = [...order];
          [newOrder[idx], newOrder[idx - 1]] = [newOrder[idx - 1], newOrder[idx]];
          layoutOrderRef.current = newOrder;
          setLayoutOrder(newOrder);
          saveLayoutOrder(newOrder);
          const shift = prevH + GAP;
          dragMeta.current.startY -= shift;
          delta += shift;
        }
      }

      setDragDelta(delta);
    };

    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      handleMove(e.touches[0].clientY);
    };
    const onMouseMove = (e: MouseEvent) => {
      e.preventDefault();
      handleMove(e.clientY);
    };
    const onEnd = () => {
      // Clean up any lingering inline styles from FLIP
      layoutOrderRef.current.forEach(id => {
        const el = document.getElementById(`sw-${id}`);
        if (el) {
          el.style.transition = '';
          el.style.transform = '';
        }
      });
      setDragId(null);
      setDragDelta(0);
    };

    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', onEnd);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onEnd);

    return () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onEnd);
    };
  }, [dragId, GAP]);

  // FLIP animation: smooth slide for the displaced item after a swap
  useLayoutEffect(() => {
    const orderStr = layoutOrder.join(',');
    const orderChanged = orderStr !== prevOrderStr.current;
    prevOrderStr.current = orderStr;

    if (orderChanged && flipRef.current && dragId) {
      const { id, delta } = flipRef.current;
      flipRef.current = null;

      const el = document.getElementById(`sw-${id}`);
      if (el) {
        // Invert: place item at its old visual position
        el.style.transition = 'none';
        el.style.transform = `translateY(${delta}px)`;

        // Play: animate to new position
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            el.style.transition = 'transform 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)';
            el.style.transform = 'translateY(0)';
          });
        });
      }
    }
  }, [layoutOrder, dragId]);

  // Débito/pix é deduzido na hora e não tem toggle; conta como pago (mesma regra de useDashboard.totalPaid).
  const paidCount = db.selectedMonth.bills.filter((b) => b.isPaid || b.cardPaymentMethod === 'debito_pix').length;
  const totalCount = db.selectedMonth.bills.length;
  // Conta dividida soma só a minha parte, igual ao resumo e aos gastos; o total cobrado fica na linha.
  const fixedTotal = centsToAmount(db.fixedBills.reduce((s, b) => s + getBillPersonalAmountCents(b), 0));
  const fixedPaidTotal = centsToAmount(db.fixedBills.filter((b) => b.isPaid).reduce((s, b) => s + getBillPersonalAmountCents(b), 0));
  const pendingCount = Math.max(totalCount - paidCount, 0);
  const pendingAmount = Math.max(db.totalPlanned - db.totalPaid, 0);
  const hasPendingBills = pendingCount > 0;
  const selectedInvoices = db.selectedMonth.creditCardInvoices ?? [];
  // Uma única fonte para todo número de cartão: o banco cobra a fatura inteira, o painel mostra a minha parte.
  const cardCharges = getCardCharges(selectedInvoices, db.selectedMonth.bills);
  const savingsGoalIsManual = db.selectedMonth.savingsGoalMode === 'manual';
  const predictedSavings = Math.max(db.remaining, 0);
  const savingsGoal = savingsGoalIsManual ? (db.selectedMonth.savingsGoal ?? 0) : predictedSavings;
  const savedAmount = db.selectedMonth.savedAmount ?? 0;
  const accumulatedSaved = db.months
    .filter((month) => month.year < db.selectedMonth.year || (month.year === db.selectedMonth.year && getMonthIndex(month.name) <= getMonthIndex(db.selectedMonth.name)))
    .reduce((total, month) => total + (month.savedAmount ?? 0), 0);
  // Pode gastar = sobra − reserva. A reserva é a Meta financeira ou o que foi guardado nas caixinhas
  // neste mês, o maior dos dois (o mesmo dinheiro não sai duas vezes).
  const monthBoxDepositsCents = monthDepositsCents(db.vault, db.selectedMonth.id);
  const manualGoalCents = savingsGoalIsManual ? amountToCents(savingsGoal) : 0;
  const heroReservedCents = reservedCents(manualGoalCents, monthBoxDepositsCents);
  const reservedFromBoxes = monthBoxDepositsCents > manualGoalCents;
  const salaryForecast = isCurrentBudgetMonth(db.selectedMonth)
    ? getSalaryForecast(db.months, db.selectedMonth, amountToCents(db.remaining), heroReservedCents, paymentCards.map((card) => card.dueDay ?? 0))
    : null;
  const monthlySavingsPct = savingsGoal > 0 ? Math.min(Math.round((savedAmount / savingsGoal) * 100), 100) : 0;
  // Meta atingida: o card do valor guardado vira metal; os brilhos aparecem só no momento em que a meta é batida.
  const goalReached = savingsGoal > 0 && savedAmount >= savingsGoal && !hideValues;
  const previousGoalReached = useRef(goalReached);
  const [goalSparkKey, setGoalSparkKey] = useState(0);
  useEffect(() => {
    if (goalReached && !previousGoalReached.current) setGoalSparkKey((key) => key + 1);
    previousGoalReached.current = goalReached;
  }, [goalReached]);

  // A assistente lê exatamente os números das telas: o universo dela só recebe o que a store e as
  // funções de cartão já calculam, porque uma soma refeita aqui brigaria com o que ele vê na tela.
  const assistantUniverse: AssistantUniverse = {
    months: db.months,
    cards: paymentCards,
    selectedMonth: db.selectedMonth,
    money: formatCurrency,
    categoryLabel,
    categoryNames: categoryOptions.map((option) => option.label),
    dashboard: { totalPlanned: db.totalPlanned, totalPaid: db.totalPaid, remaining: db.remaining },
  };

  // Escrever pelo chat é o mesmo caminho da tela: o plano só aponta ids e valores, e nenhuma ação da
  // store roda antes de ele tocar em Aplicar. Cartão e categoria novos nascem só dentro do apply().
  const assistantHost: AssistantCommandHost = {
    universe: assistantUniverse,
    patchTransactions: db.patchCreditCardTransactions,
    moveTransactions: db.moveCreditCardTransactions,
    addPurchase: db.addCreditCardPurchase,
    payCard: (invoiceIds, billIds) => db.payCreditCard(invoiceIds, billIds),
    unpayCard: (invoiceIds, billIds) => db.unpayCreditCard(invoiceIds, billIds),
    createCard: (bank, last4) => {
      const result = findOrCreatePaymentCard(userId, bank, last4);
      return result.ok ? result.card : undefined;
    },
    findCategory: (label) => findCategoryId(label, categoryOptions),
    createCategory: (label) => {
      const result = addCategory(label);
      return result.ok ? result.category.id : undefined;
    },
    removeEntries: db.removeEntries,
    addBill: (bill) => db.addBill({ ...bill, id: '' }),
  };
  const handleAssistantCommand = (command: AssistantCommand) => planAssistantCommand(command, assistantHost);

  const toggleAdd = (section: AddSection) => setAddSection((prev) => (prev === section ? null : section));
  const handleAddBill = (bill: Bill) => { db.addBill(bill); setAddSection(null); };
  const repeatCharge = (charge: import('./services/recurringCharges').MissingCharge) => {
    const source = db.months.find((month) => month.id === charge.lastMonthId)?.bills.find((bill) => bill.id === charge.lastBillId);
    if (!source) return;
    db.addBill({ ...source, id: '', isPaid: false, month: db.selectedMonth.name, purchaseDate: undefined, calendarEventId: undefined });
  };
  const hasFixedBills = db.fixedBills.length > 0;
  const selectedMonthIndex = db.months.findIndex((month) => month.id === db.selectedMonthId);
  const previousChartMonths = selectedMonthIndex < 0
    ? []
    : db.months.slice(Math.max(0, selectedMonthIndex - 3), selectedMonthIndex);
  const masked = '••••';
  const linkedFixedBills = db.fixedBills.filter((b) => b.isOnCreditCard);
  const creditCardTotal = centsToAmount(cardCharges.totalCents);
  const myInvoiceTotal = centsToAmount(cardCharges.personalCents);
  const importedCardTransactions = (db.selectedMonth.creditCardInvoices ?? []).flatMap((invoice) => invoice.transactions).filter((transaction) => transaction.type !== 'PAYMENT');
  const hasCardItems = cardCharges.pendingBills.length > 0 || importedCardTransactions.length > 0;
  const allCardPaid = hasCardItems
    && cardCharges.pendingBills.every((b) => b.isPaid)
    && (db.selectedMonth.creditCardInvoices ?? []).every((invoice) => invoice.isPaid);
  const monthPaymentStatus = getMonthPaymentStatus(db.selectedMonth);
  const allObligationsPaid = monthPaymentStatus !== 'pending';

  useEffect(() => {
    const monthId = db.selectedMonth.id;
    if (monthPaymentStatus !== 'paid') {
      celebratedPaidMonths.current.delete(monthId);
      return;
    }
    if (tab !== 'dashboard' || celebratedPaidMonths.current.has(monthId)) return;

    celebratedPaidMonths.current.add(monthId);
    setPaymentCelebrationKey((key) => key + 1);
  }, [db.selectedMonth.id, monthPaymentStatus, tab]);

  const removeCalendarEvent = async (eventId: string): Promise<boolean> => {
    try { await deleteCalendarEvent(eventId); return true; } catch (error) { setCalendarError(error instanceof Error ? error.message : 'Não foi possível atualizar o Google Agenda.'); return false; }
  };

  const addBillReminder = async (bill: Bill): Promise<string> => {
    if (!userId) return 'É necessário entrar na conta para usar o Google Agenda.';
    if (bill.calendarEventId) return `O lembrete de ${bill.name} já foi adicionado ao Google Agenda.`;
    // Guard síncrono: o state só atualiza no próximo render, então dois cliques
    // rápidos antes do re-render criariam dois eventos (o segundo órfão).
    if (calendarWorkingRef.current) return 'Já existe uma operação em andamento no Google Agenda.';
    calendarWorkingRef.current = bill.id;
    setCalendarWorkingId(bill.id); setCalendarError(null);
    try {
      const event = await createCalendarEvent(billReminderInput(bill, db.selectedMonth));
      db.saveBill({ ...bill, calendarEventId: event.id });
      return `Lembrete de ${bill.name} criado para o dia anterior ao vencimento, às 9h.`;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível criar o lembrete.';
      setCalendarError(message);
      return message;
    } finally { calendarWorkingRef.current = null; setCalendarWorkingId(null); }
  };

  const togglePaidWithCalendar = (bill: Bill) => {
    db.togglePaid(bill.id);
    if (!bill.isPaid && bill.calendarEventId) {
      void removeCalendarEvent(bill.calendarEventId).then((removed) => { if (removed) db.saveBill({ ...bill, isPaid: true, calendarEventId: undefined }); });
    }
  };

  const saveBillWithCalendar = (bill: Bill) => {
    const previous = db.selectedMonth.bills.find((item) => item.id === bill.id);
    db.saveBill(bill);
    if (!previous?.calendarEventId) return;
    if (bill.isPaid) {
      void removeCalendarEvent(previous.calendarEventId).then((removed) => { if (removed) db.saveBill({ ...bill, calendarEventId: undefined }); });
      return;
    }
    if (previous.name !== bill.name || previous.amount !== bill.amount || previous.dueDay !== bill.dueDay) {
      void updateCalendarEvent(previous.calendarEventId, billReminderInput(bill, db.selectedMonth)).catch((error: unknown) => setCalendarError(error instanceof Error ? error.message : 'Não foi possível atualizar o lembrete.'));
    }
  };

  const deleteBillWithCalendar = async (bill: Bill) => {
    if (bill.calendarEventId) {
      // Remove o evento ANTES de descartar a conta: se a remoção falhar, manter a
      // conta evita órfão permanente no Google Agenda e permite tentar de novo.
      const removed = await removeCalendarEvent(bill.calendarEventId);
      if (!removed) return;
    }
    db.deleteBill(bill.id);
  };

  /** Quanto o lembrete anuncia: o total deste cartão, ou a fatura inteira quando a conta não tem cartão cadastrado. */
  const invoiceReminderAmount = (cardId?: string): number => {
    if (!cardId && paymentCards.length === 0) return creditCardTotal;
    const group = groupInvoicesByCard(db.selectedMonth.creditCardInvoices ?? [], paymentCards)
      .find((item) => item.cardId === cardId);
    // O lembrete tem que anunciar a mesma soma da barra: cada conta lançada na mão entra com o cartão dela.
    const bills = cardCharges.pendingBills.filter((bill) => resolveBillCardId(bill, paymentCards) === cardId);
    return centsToAmount(getCardTotalWithPendingBillsCents(group?.invoices ?? [], bills));
  };

  const addInvoiceReminder = async (cardId?: string): Promise<string> => {
    const month = db.selectedMonth;
    if (!userId) return 'É necessário entrar na conta para usar o Google Agenda.';
    if (cardId ? month.creditCardCalendarEventIds?.[cardId] : month.creditCardCalendarEventId) {
      return 'O lembrete da fatura deste mês já foi adicionado ao Google Agenda.';
    }
    if (calendarWorkingRef.current) return 'Já existe uma operação em andamento no Google Agenda.';
    const card = findPaymentCard(cardId, paymentCards);
    const dueDay = getCardDueDay(card?.id, paymentCards, month.creditCardDueDay);
    if (!dueDay) return 'Defina o vencimento da fatura antes de criar o lembrete.';
    const workingKey = `invoice:${month.id}${card ? `:${card.id}` : ''}`;
    calendarWorkingRef.current = workingKey;
    setCalendarWorkingId(workingKey); setCalendarError(null);
    try {
      const event = await createCalendarEvent(invoiceReminderInput(
        month,
        invoiceReminderAmount(card?.id),
        card ? { label: getPaymentCardLabel(card), dueDay } : undefined,
      ));
      db.updateCreditCardCalendarEventId(event.id, card?.id);
      return `Lembrete da fatura${card ? ` ${getPaymentCardLabel(card)}` : ' de ' + month.name} criado para o dia anterior ao vencimento, às 9h.`;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível criar o lembrete da fatura.';
      setCalendarError(message);
      return message;
    } finally { calendarWorkingRef.current = null; setCalendarWorkingId(null); }
  };

  const calendarAssistantActions = {
    createBillReminder: async (name: string) => {
      const bill = db.selectedMonth.bills.find((item) => item.name.toLowerCase().includes(name.toLowerCase()))
        ?? db.selectedMonth.bills.find((item) => name.toLowerCase().includes(item.name.toLowerCase()));
      return bill ? addBillReminder(bill) : `Não encontrei uma conta chamada ${name} no mês atual.`;
    },
    createInvoiceReminder: () => addInvoiceReminder(),
    listEvents: async (day?: string) => {
      const target = day ? new Date(`${day}T00:00:00`) : new Date();
      if (Number.isNaN(target.getTime())) return 'A data informada é inválida.';
      const start = new Date(target.getFullYear(), target.getMonth(), target.getDate()).toISOString();
      const end = new Date(target.getFullYear(), target.getMonth(), target.getDate() + 1).toISOString();
      const events = await listCalendarEvents({ timeMin: start, timeMax: end });
      return events.length > 0 ? events.map((event) => `- ${event.summary ?? 'Sem título'} (${event.start?.dateTime ?? event.start?.date ?? 'sem horário'}) [id: ${event.id}]`).join('\n') : 'Não há eventos nesse dia.';
    },
    createEvent: async (input: { title: string; date: string; time?: string; durationMinutes?: number; description?: string }) => {
      const start = new Date(`${input.date}T${input.time || '09:00'}:00`);
      if (!input.title) return 'Falta o título do evento. O que devo adicionar ao Google Agenda?';
      if (!input.date || Number.isNaN(start.getTime())) return 'Falta a data do evento. Para qual dia devo adicionar?';
      if (!input.time) return 'Falta o horário do evento. Que horas devo usar?';
      const end = new Date(start.getTime() + Math.max(15, input.durationMinutes ?? 15) * 60_000);
      const event = await createCalendarEvent({ title: input.title, description: input.description, start: start.toISOString(), end: end.toISOString(), reminder_minutes: 0 });
      return `Evento ${input.title} criado no Google Agenda (id: ${event.id}).`;
    },
    updateEvent: async (input: { eventId?: string; query?: string; title?: string; date?: string; time?: string; description?: string }) => {
      const events = await listCalendarEvents({ query: input.query });
      const event = events.find((item) => item.id === input.eventId) ?? events.find((item) => item.summary?.toLowerCase().includes((input.query ?? '').toLowerCase()));
      if (!event) return 'Não encontrei esse evento no Google Agenda.';
      const start = input.date ? new Date(`${input.date}T${input.time || '09:00'}:00`) : undefined;
      const updated = await updateCalendarEvent(event.id, { title: input.title, description: input.description, ...(start ? { start: start.toISOString(), end: new Date(start.getTime() + 15 * 60_000).toISOString() } : {}) });
      return `Evento atualizado no Google Agenda: ${updated.id ?? event.id}.`;
    },
    deleteEvent: async (query: string) => {
      const events = await listCalendarEvents({ query });
      const event = events.find((item) => item.id === query) ?? events.find((item) => item.summary?.toLowerCase().includes(query.toLowerCase()));
      if (!event) return 'Não encontrei esse evento no Google Agenda.';
      await deleteCalendarEvent(event.id);
      return `Evento removido do Google Agenda: ${event.summary ?? query}.`;
    },
  };

  /** Pagar um cartão não pode apagar o lembrete do outro: sem cardId é o "pagar tudo" antigo. */
  const payCreditCardWithCalendar = (invoiceIds?: string[], billIds?: string[], cardId?: string) => {
    const month = db.selectedMonth;
    const eventId = cardId ? month.creditCardCalendarEventIds?.[cardId] : month.creditCardCalendarEventId;
    db.payCreditCard(invoiceIds, billIds);
    if (eventId) void removeCalendarEvent(eventId).then((removed) => { if (removed) db.updateCreditCardCalendarEventId(undefined, cardId); });
  };

  const updateInvoiceDueDayWithCalendar = (dueDay: number, cardId?: string) => {
    const month = db.selectedMonth;
    const card = findPaymentCard(cardId, paymentCards);
    // O vencimento do cartão é do cadastro, não do mês: assim todo mês futuro herda o dia certo.
    if (card) setPaymentCardDueDay(userId, card.id, dueDay);
    else db.updateCreditCardDueDay(dueDay);
    const eventId = cardId ? month.creditCardCalendarEventIds?.[cardId] : month.creditCardCalendarEventId;
    if (!eventId) return;
    void updateCalendarEvent(eventId, invoiceReminderInput(
      month,
      invoiceReminderAmount(cardId),
      card ? { label: getPaymentCardLabel(card), dueDay } : undefined,
    )).catch((error: unknown) => setCalendarError(error instanceof Error ? error.message : 'Não foi possível atualizar o lembrete da fatura.'));
  };

  /* ─── Section renderers ─── */
  const renderSection = (id: SectionId) => {
    switch (id) {
      case 'limits':
        return (
          <CollapsibleSection
            key="limits"
            title={locale === 'en' ? 'Monthly category limits' : 'Limites do mês'}
            isOpen={isSectionOpen('limits')}
            onToggle={() => toggleSection('limits')}
            hideValues={hideValues}
            editMode={editMode}
          >
            <CategoryBudgetLimits month={db.selectedMonth} hideValues={hideValues} onSetLimit={db.setCategoryLimit} />
          </CollapsibleSection>
        );
      case 'savings':
        return (
          <CollapsibleSection key="savings" title={t('savingsGoal')} isOpen={isSectionOpen('savings', false)} onToggle={() => toggleSection('savings')} hideValues={hideValues} editMode={editMode} rightAction={
            <button type="button" onClick={() => { setGoalInput(savingsGoal > 0 ? String(savingsGoal) : ''); setGoalEditing(true); }} style={{ background: 'transparent', border: '1px solid #1e1e1e', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', fontSize: 11, padding: '3px 10px' }}>
              {savingsGoalIsManual ? t('editGoal') : t('setFixedGoal')}
            </button>
          }>
            {savingsGoal > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {savedAmount === 0 && (
                <p className="theme-muted-text" style={{ margin: 0, fontSize: 11, lineHeight: 1.5 }}>
                  {locale === 'en'
                    ? 'The goal shows how much you can save from the predicted remainder. “Saved this month” is a separate amount you enter to track what you have actually set aside.'
                    : 'A meta mostra quanto você poderá guardar da sobra prevista. “Guardado no mês” é um valor separado, informado por você, para acompanhar quanto já reservou de verdade.'}
                </p>
              )}
              <div className="theme-goal-metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                  <div className="theme-goal-card" style={{ background: '#0e0e0e', borderRadius: 8, padding: '10px 12px', minWidth: 0 }}>
                    <div style={{ fontSize: 10, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{savingsGoalIsManual ? t('fixedMonthlyGoal') : t('expectedLeft')}</div>
                    <div className="privacy-mask theme-goal-metric-value" style={{ fontSize: 18, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#d4d4d4', marginTop: 4 }}>{hideValues ? masked : formatCurrency(savingsGoal)}</div>
                  </div>
                  <div className={`theme-goal-card${goalReached ? ' goal-metal' : ''}`} style={{ background: '#0e0e0e', borderRadius: 8, padding: '10px 12px', minWidth: 0 }}>
                    {goalReached && <span className="goal-metal-glint" aria-hidden="true" />}
                    {goalSparkKey > 0 && goalReached && GOAL_SPARKS.map((spark, index) => (
                      <svg key={`${goalSparkKey}-${index}`} className="goal-metal-spark" viewBox="0 0 8 8" aria-hidden="true" style={{ left: spark.x, top: spark.y, animationDelay: `${index * 60}ms`, '--dx': `${spark.dx}px`, '--dy': `${spark.dy}px` } as React.CSSProperties}>
                        <path d="M4 0 L5 3 L8 4 L5 5 L4 8 L3 5 L0 4 L3 3 Z" fill="currentColor" />
                      </svg>
                    ))}
                    <div style={{ fontSize: 10, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{t('savedThisMonth')}</div>
                    <div className={`privacy-mask theme-goal-metric-value goal-metal-value ${savedAmount >= savingsGoal ? 'theme-value-green' : 'theme-value-yellow'}`} style={{ fontSize: 18, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : savedAmount >= savingsGoal ? '#10b981' : '#f59e0b', marginTop: 4 }}>{hideValues ? masked : <RollingNumber value={formatCurrency(savedAmount)} />}</div>
                  </div>
                  <div className="theme-goal-card" style={{ background: '#0e0e0e', borderRadius: 8, padding: '10px 12px', minWidth: 0 }}>
                    <div style={{ fontSize: 10, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{t('accumulated')}</div>
                    <div className="privacy-mask theme-goal-metric-value theme-value-blue" style={{ fontSize: 18, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#60a5fa', marginTop: 4 }}>{hideValues ? masked : formatCurrency(accumulatedSaved)}</div>
                  </div>
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontSize: 10, color: '#8b8b8b' }}>{monthlySavingsPct}% {savingsGoalIsManual ? t('ofFixedMonthlyGoal') : t('ofExpectedRemaining')}</span>
                    <span style={{ fontSize: 10, color: savedAmount >= savingsGoal ? '#10b981' : '#f59e0b' }}>{savedAmount >= savingsGoal ? t('monthlyGoalReached') : `${t('goalNotReached')} ${hideValues ? masked : formatCurrency(savingsGoal - savedAmount)}`}</span>
                  </div>
                  <ProgressBar value={savedAmount} max={savingsGoal} color={savedAmount >= savingsGoal ? '#10b981' : '#f59e0b'} />
                </div>
                <div style={{ borderTop: '1px solid #1a1a1a', paddingTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 10, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{t('savedIn')} {db.selectedMonth.name}</div>
                      <div style={{ fontSize: 12, color: '#8b8b8b', marginTop: 3 }}>{t('savedInNote')}</div>
                    </div>
                    <button type="button" onClick={() => { setSavedAmountInput(savedAmount > 0 ? String(savedAmount) : ''); setSavedAmountEditing(true); }} style={{ background: 'transparent', border: '1px solid #1e1e1e', borderRadius: 6, color: '#60a5fa', cursor: 'pointer', padding: '5px 10px', fontSize: 11, whiteSpace: 'nowrap' }}>{t('enterAmount')}</button>
                  </div>
                  {savedAmountEditing && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                      <input autoFocus inputMode="decimal" placeholder={t('savedAmountPlaceholder')} value={savedAmountInput} onChange={(event) => setSavedAmountInput(event.target.value.replace(/[^0-9.,]/g, ''))} onKeyDown={(event) => { if (event.key === 'Enter') { db.updateSavedAmount(parseAmount(savedAmountInput)); setSavedAmountEditing(false); } if (event.key === 'Escape') setSavedAmountEditing(false); }} style={{ background: '#0e0e0e', border: '1px solid #1e1e1e', borderRadius: 6, color: '#e0e0e0', padding: '8px 10px', fontSize: 13, flex: 1, outline: 'none' }} />
                      <button type="button" onClick={() => { db.updateSavedAmount(parseAmount(savedAmountInput)); setSavedAmountEditing(false); }} style={{ background: '#10b981', border: 'none', borderRadius: 6, color: '#fff', cursor: 'pointer', padding: '8px 12px', fontSize: 11, fontWeight: 600 }}>{t('save')}</button>
                    </div>
                  )}
                </div>
                {savingsGoalIsManual && (
                  <button type="button" onClick={() => { db.usePredictedSavingsGoal(); setGoalEditing(false); }} style={{ background: 'transparent', border: '1px dashed #1e1e1e', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', padding: '6px 10px', fontSize: 10, alignSelf: 'flex-start' }}>{t('backToPredicted')}</button>
                )}
              </div>
            ) : goalEditing ? null : (
              <EmptyState label={t('goalEmptyLabel')} action={t('defineGoal')} onAction={() => { setGoalInput(''); setGoalEditing(true); }} />
            )}
            {goalEditing && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: savingsGoal > 0 ? 8 : 0 }}>
                <input autoFocus inputMode="decimal" placeholder={t('goalPlaceholder')} value={goalInput} onChange={(event) => setGoalInput(event.target.value.replace(/[^0-9.,]/g, ''))} onKeyDown={(event) => { if (event.key === 'Enter') { db.updateSavingsGoal(parseAmount(goalInput)); setGoalEditing(false); } if (event.key === 'Escape') setGoalEditing(false); }} style={{ background: '#0e0e0e', border: '1px solid #1e1e1e', borderRadius: 6, color: '#e0e0e0', padding: '8px 12px', fontSize: 14, fontWeight: 700, flex: 1, outline: 'none' }} />
                <button type="button" onClick={() => { db.updateSavingsGoal(parseAmount(goalInput)); setGoalEditing(false); }} style={{ background: '#10b981', border: 'none', borderRadius: 6, color: '#fff', cursor: 'pointer', padding: '8px 14px', fontSize: 12, fontWeight: 600 }}>{t('save')}</button>
                <button type="button" onClick={() => setGoalEditing(false)} style={{ background: 'transparent', border: '1px solid #1e1e1e', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', padding: '8px 12px', fontSize: 12 }}>{t('cancel')}</button>
              </div>
            )}
          </CollapsibleSection>
        );

      case 'fixed':
        return (
          <CollapsibleSection key="fixed" id="fixed-bills" title={t('monthlyFixedBills')} count={db.fixedBills.length} totalAmount={fixedTotal} isOpen={isSectionOpen('fixed')} onToggle={() => toggleSection('fixed')} hideValues={hideValues} editMode={editMode} rightAction={
            <button type="button" onClick={() => toggleAdd('fixed')} className={addSection === 'fixed' ? 'theme-add-toggle is-active' : 'theme-add-toggle'} style={{ background: addSection === 'fixed' ? '#111520' : 'transparent', border: `1px solid ${addSection === 'fixed' ? '#1e2a3e' : '#1e1e1e'}`, borderRadius: 6, color: addSection === 'fixed' ? '#60a5fa' : '#8b8b8b', cursor: 'pointer', fontSize: 11, padding: '7px 12px', minHeight: 32, transition: 'all 0.15s' }}>
              {addSection === 'fixed' ? t('cancel') : t('add')}
            </button>
          }>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <div className="theme-inset-panel" style={{ flex: 1, background: '#0e0e0e', borderRadius: 6, padding: '8px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 10, color: '#8b8b8b' }}>{t('total')}</span>
                <span className="privacy-mask theme-value-red" style={{ fontSize: 13, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#ef4444', transition: 'color 0.2s' }}>{hideValues ? masked : formatCurrency(fixedTotal)}</span>
              </div>
              <div className="theme-inset-panel" style={{ flex: 1, background: '#0e0e0e', borderRadius: 6, padding: '8px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 10, color: '#8b8b8b' }}>{t('paid')}</span>
                <span className="privacy-mask theme-value-green" style={{ fontSize: 13, fontWeight: 700, color: hideValues ? 'var(--privacy-mask)' : '#10b981', transition: 'color 0.2s' }}>{hideValues ? masked : formatCurrency(fixedPaidTotal)}</span>
              </div>
            </div>
            {!hasFixedBills && addSection !== 'fixed' && <EmptyState label={t('fixedBillEmpty')} action={t('copyPrevious')} onAction={db.copyFixedBillsFromPrevious} />}
            <PriceChangeNotice months={db.months} selectedMonthId={db.selectedMonthId} userId={userId} hideValues={hideValues} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {db.fixedBills.map((bill) => (<BillRow key={bill.id} bill={bill} onTogglePaid={() => togglePaidWithCalendar(bill)} onSave={saveBillWithCalendar} onDelete={() => deleteBillWithCalendar(bill)} onCalendarReminder={!bill.isOnCreditCard ? () => void addBillReminder(bill) : undefined} calendarReminderLoading={calendarWorkingId === bill.id} hideValues={hideValues} paymentCards={paymentCards} userId={userId} showCreditCardToggle showSplitToggle />))}
              {addSection === 'fixed' && <InlineAddRow monthName={db.selectedMonth.name} onSave={handleAddBill} onCancel={() => setAddSection(null)} defaultType="mensal" />}
            </div>
            {hasFixedBills && (
              <button type="button" className="theme-copy-previous" onClick={() => setConfirmKind('copyBills')} style={{ marginTop: 10, background: 'transparent', border: '1px dashed #1e1e1e', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', padding: '6px 12px', fontSize: 10, width: '100%' }}>
                {t('copyFixedBills')}
              </button>
            )}
          </CollapsibleSection>
        );

      case 'cartao_preview':
        return (
          <section key="cartao_preview" className="theme-card-preview" style={editMode ? { background: '#111', border: '1px solid #2a3a4a', borderRadius: 10, padding: '14px 16px' } : undefined}>
            {!editMode && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                  <h3 style={{ margin: 0, fontSize: 11, fontWeight: 600, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('card')}</h3>
                  <button type="button" onClick={() => setTab('cartao')} style={{ background: 'transparent', border: '1px solid #1e1e1e', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', fontSize: 10, padding: '8px 12px' }}>{t('details')}</button>
                </div>
                {!hasCardItems ? (
                  <button type="button" onClick={() => setTab('cartao')} style={{ background: '#111', border: '1px dashed #1e1e1e', borderRadius: 10, padding: '18px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', width: '100%', font: 'inherit', textAlign: 'left' }}>
                    <span style={{ fontSize: 12, color: '#8b8b8b' }}>{t('noInstallments')} {t('in')} {db.selectedMonth.name}</span>
                    <span style={{ fontSize: 11, color: '#8b8b8b' }}>{t('addPurchase')} →</span>
                  </button>
                ) : (
                  <div className={`invoice-row${allCardPaid ? ' is-paid' : ''}`}>
                    <button type="button"
                      className="invoice-check"
                      role="checkbox"
                      aria-checked={allCardPaid}
                      aria-label={allCardPaid ? t('markAsUnpaid') : t('markAsPaid')}
                      title={allCardPaid ? t('markAsUnpaid') : t('markAsPaid')}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (allCardPaid) db.unpayCreditCard();
                        else db.payCreditCard();
                      }}
                    >
                      <span aria-hidden="true">
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none"><path d="M2 6.2l2.6 2.6L10 3.4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </span>
                    </button>
                    <button type="button" className="invoice-main" onClick={() => setTab('cartao')} aria-label={`${t('myMonthlyInvoice')}. ${t('details')}`}>
                      <span className="invoice-title">{t('myMonthlyInvoice')}</span>
                      <span className="invoice-meta">
                        <i aria-hidden="true" />
                        <span>{allCardPaid ? t('paid') : db.selectedMonth.creditCardDueDay ? t('invoiceDueOn', { day: db.selectedMonth.creditCardDueDay }) : t('pending')}</span>
                      </span>
                      <span className="invoice-sub">
                        {cardCharges.pendingBills.length + importedCardTransactions.length} {cardCharges.pendingBills.length + importedCardTransactions.length === 1 ? t('entrySingular') : t('entryPlural')}
                        {linkedFixedBills.length > 0 && ` · ${linkedFixedBills.length} ${linkedFixedBills.length === 1 ? t('fixedSingular') : t('fixedPlural')}`}
                      </span>
                    </button>
                    <span className="invoice-side">
                      <span className={`invoice-amount privacy-mask${allCardPaid ? ' theme-value-green' : ''}`} style={hideValues ? { color: 'var(--privacy-mask)' } : undefined}>
                        {hideValues ? masked : formatCurrency(myInvoiceTotal)}
                      </span>
                      {Math.abs(creditCardTotal - myInvoiceTotal) >= 0.01 && (
                        <span className="invoice-total">{t('invoiceOfTotal', { amount: hideValues ? masked : formatCurrency(creditCardTotal) })}</span>
                      )}
                    </span>
                    {!allCardPaid && (
                      <CalendarReminderButton iconOnly added={Boolean(db.selectedMonth.creditCardCalendarEventId)} loading={calendarWorkingId === `invoice:${db.selectedMonth.id}`} onClick={() => void addInvoiceReminder()} />
                    )}
                  </div>
                )}
              </>
            )}
            {editMode && <h3 style={{ margin: 0, fontSize: 11, fontWeight: 600, color: '#8b8b8b', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('card')}</h3>}
          </section>
        );

      case 'variable':
        if (db.variableBills.length === 0 && addSection !== 'variable' && !editMode) return null;
        return (
          <CollapsibleSection key="variable" title={t('variableExpenses')} count={db.variableBills.length} totalAmount={db.variableBills.reduce((s, b) => s + b.amount, 0)} isOpen={isSectionOpen('variable')} onToggle={() => toggleSection('variable')} hideValues={hideValues} editMode={editMode} rightAction={
            <button type="button" onClick={() => toggleAdd('variable')} className={addSection === 'variable' ? 'theme-add-toggle is-active' : 'theme-add-toggle'} style={{ background: addSection === 'variable' ? '#111520' : 'transparent', border: `1px solid ${addSection === 'variable' ? '#1e2a3e' : '#1e1e1e'}`, borderRadius: 6, color: addSection === 'variable' ? '#60a5fa' : '#8b8b8b', cursor: 'pointer', fontSize: 11, padding: '7px 12px', minHeight: 32, transition: 'all 0.15s' }}>
              {addSection === 'variable' ? t('cancel') : t('add')}
            </button>
          }>
            <RecurringChargesNotice
              months={db.months}
              selectedMonthId={db.selectedMonthId}
              userId={userId}
              hideValues={hideValues}
              onReclassify={(charge) => db.reclassifyRecurringCharges(charge.occurrences, 'assinatura')}
              onRepeat={repeatCharge}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {db.variableBills.map((bill) => (<BillRow key={bill.id} bill={bill} onTogglePaid={() => togglePaidWithCalendar(bill)} onSave={saveBillWithCalendar} onDelete={() => deleteBillWithCalendar(bill)} onCalendarReminder={() => void addBillReminder(bill)} calendarReminderLoading={calendarWorkingId === bill.id} hideValues={hideValues} />))}
              {addSection === 'variable' && <InlineAddRow monthName={db.selectedMonth.name} onSave={handleAddBill} onCancel={() => setAddSection(null)} defaultType="variavel" />}
            </div>
          </CollapsibleSection>
        );

      case 'chart':
        return (
          <CollapsibleSection key="chart" id="spending-views" title={t('spendingViews')} isOpen={isSectionOpen('chart_v2', true)} onToggle={() => toggleSection('chart_v2')} hideValues={hideValues} editMode={editMode}>
            <SpendingPace month={db.selectedMonth} months={db.months} hideValues={hideValues} />
            <div style={{ height: 1, background: '#1a1a1a', margin: '14px 0' }} />
            <div id="spending-carousel" aria-hidden="true" style={{ position: 'relative', top: -64, height: 0 }} />
            <SpendingCarousel
              key={`carousel:${carouselNonce}`}
              storageKey="financa_spending_carousel_v1"
              ariaLabel={t('spendingViews')}
              swipeHint={locale === 'en' ? 'Swipe sideways to see the other views' : 'Deslize para o lado para ver as outras visualizações'}
              slides={[
                { id: 'categories-over-time', label: locale === 'en' ? 'Over time' : 'No tempo', content: <CardSpendingChart months={db.months} selectedMonthName={db.selectedMonth.name} selectedMonthYear={db.selectedMonth.year} hideValues={hideValues} /> },
                { id: 'daily', label: locale === 'en' ? 'By day' : 'Por dia', content: <DailySpendingChart key={`daily:${db.selectedMonthId}`} month={db.selectedMonth} hideValues={hideValues} /> },
                { id: 'categories', label: locale === 'en' ? 'Categories' : 'Categorias', content: <CategoryChart key={`category:${db.selectedMonthId}`} month={db.selectedMonth} bills={db.selectedMonth.bills} invoices={db.selectedMonth.creditCardInvoices} previousMonths={previousChartMonths} hideValues={hideValues} /> },
                { id: 'changes', label: locale === 'en' ? 'Changes' : 'Mudanças', content: <MonthlySpendingInsights key={`insights:${db.selectedMonthId}`} month={db.selectedMonth} months={db.months} hideValues={hideValues} /> },
              ]}
            />
          </CollapsibleSection>
        );

      case 'backup':
        return (
          <CollapsibleSection key="backup" title={t('dataBackup')} isOpen={isSectionOpen('backup', false)} onToggle={() => toggleSection('backup')} hideValues={hideValues} editMode={editMode}>
            {importMsg && (
              <div className={importMsg === t('dataRestoredSuccess') ? 'theme-import-msg is-success' : 'theme-import-msg is-error'} style={{ background: importMsg === t('dataRestoredSuccess') ? '#0a1a0a' : '#1a1010', border: `1px solid ${importMsg === t('dataRestoredSuccess') ? '#152515' : '#2a1515'}`, borderRadius: 6, padding: '8px 12px', fontSize: 11, color: importMsg === t('dataRestoredSuccess') ? '#4ade80' : '#ef4444', marginBottom: 10 }}>{importMsg}</div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="theme-export-backup" onClick={db.exportData} style={{ flex: 1, minWidth: 130, background: '#111520', border: '1px solid #1e2a3e', borderRadius: 6, color: '#60a5fa', cursor: 'pointer', padding: '10px 14px', fontSize: 12, fontWeight: 600 }}>{t('exportBackup')}</button>
              <label className="theme-backup-import" style={{ flex: 1, minWidth: 130, background: '#131313', border: '1px solid #1e1e1e', borderRadius: 6, color: '#777', cursor: 'pointer', padding: '10px 14px', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                {t('importBackup')}
                <input type="file" accept=".json" style={{ display: 'none' }} onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; const ok = await db.importData(file); setImportMsg(ok ? t('dataRestoredSuccess') : t('invalidBackupFile')); setTimeout(() => setImportMsg(null), 4000); e.target.value = ''; }} />
              </label>
            </div>
            <p className="theme-muted-text" style={{ margin: '10px 0 0', fontSize: 10, lineHeight: 1.5 }}>{t('backupHint')}</p>
          </CollapsibleSection>
        );

      default:
        return null;
    }
  };

  return (
    <div className={`app-shell${tab === 'chat' ? ' app-shell-chat' : ''}${tab === 'chat' && keyboardOpen ? ' app-shell-chat-keyboard' : ''}`} style={{ minHeight: '100vh', background: '#0a0a0a', color: '#e0e0e0', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }}>
      <AppOpeningAnimation />

      {/* ─── Header (simples, com safe area) ─── */}
      <header ref={headerRef} className="app-header" style={{
        borderBottom: '1px solid #151515',
        paddingLeft: 16, paddingRight: 16,
        paddingTop: 'max(env(safe-area-inset-top, 0px), 12px)',
        paddingBottom: 10,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        position: 'sticky', top: 0, background: '#0a0a0a', zIndex: 50,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="app-logo" style={{ fontSize: 14, fontWeight: 700, color: '#c0c0c0', letterSpacing: '-0.02em' }}>finança</span>
          <span className="app-logo-sub" style={{ fontSize: 9, color: '#8b8b8b', letterSpacing: '0.1em', fontWeight: 500 }}>PESSOAL</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {userId && (
            <>
              <button type="button" onClick={() => void refreshSharedData()} disabled={db.isRefreshing} title={t('update')} aria-label={t('update')} style={{ background: 'transparent', border: '1px solid #1e1e1e', borderRadius: 7, color: '#666', cursor: db.isRefreshing ? 'wait' : 'pointer', width: 40, height: 38, display: 'grid', placeItems: 'center' }}>
                <IconRefresh spinning={db.isRefreshing} />
              </button>
            </>
          )}
          <button type="button" onClick={togglePrivacy} className="theme-privacy-toggle app-header-privacy" aria-pressed={hideValues} title={hideValues ? t('showValues') : t('hideValues')} aria-label={hideValues ? t('showValues') : t('hideValues')} style={{ background: hideValues ? '#3b82f6' : 'transparent', border: `1px solid ${hideValues ? '#3b82f6' : '#1e1e1e'}`, borderRadius: 7, color: hideValues ? '#fff' : '#8b8b8b', cursor: 'pointer', width: 40, height: 38, display: 'grid', placeItems: 'center', transition: 'background-color 0.2s, border-color 0.2s, color 0.2s' }}>
            {hideValues ? <IconEyeClosed /> : <IconEyeOpen />}
          </button>
          <button type="button" onClick={() => setSettingsOpen(true)} title={t('openSettings')} aria-label={t('openSettings')} style={{ background: 'transparent', border: '1px solid #1e1e1e', borderRadius: 7, color: '#666', cursor: 'pointer', width: 40, height: 38, display: 'grid', placeItems: 'center' }}><IconSettings /></button>
        </div>
      </header>

      {dailyNotificationOpen && (
        <DailyBillNotification
          notifications={dailyNotifications}
          onClose={() => setDailyNotificationOpen(false)}
        />
      )}

      {calendarError && (
        <div role="alert" className="theme-alert-error" style={{ margin: '8px 0', padding: '8px 12px', border: '1px solid #2a1515', borderRadius: 6, background: '#1a1010', color: '#ef4444', fontSize: 11 }}>
          {calendarError}
        </div>
      )}

      {updateVersion && (
        <div className="sync-banner sync-banner-notice app-update-banner" role="status">
          <span>{t('appUpdateAvailable')}</span>
          <button type="button" onClick={reloadApp}>{t('appUpdateNow')}</button>
        </div>
      )}

      {/* A falha de sincronização vale para qualquer aba: esconder só do rodapé do dashboard deixava o resto do app silencioso. */}
      {syncBannerMessage && syncBannerMessage !== dismissedSyncMessage && (
        <div role={db.syncError ? 'alert' : 'status'} className={`sync-banner ${db.syncError ? 'sync-banner-error' : 'sync-banner-notice'}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '9px 14px', fontSize: 11, lineHeight: 1.5 }}>
          <span>{syncBannerMessage}</span>
          <button type="button" className="sync-banner-close" onClick={() => setDismissedSyncMessage(syncBannerMessage)} aria-label={t('close')} title={t('close')} style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '6px 4px', flexShrink: 0 }}>×</button>
        </div>
      )}

      {fabOpen && !keyboardOpen && (
        <button type="button" className="gooey-fab-backdrop" aria-label={locale === 'en' ? 'Close menu' : 'Fechar menu'} onClick={() => { fabTriggerRef.current?.focus(); setFabOpen(false); }} />
      )}

      {/* ─── Bottom Nav ─── */}
      <nav className="app-nav" aria-label={locale === 'en' ? 'Main navigation' : 'Navegação principal'} style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, height: 'calc(68px + env(safe-area-inset-bottom, 0px))',
        background: '#0e0e0e', borderTop: '1px solid #151515',
        display: keyboardOpen ? 'none' : 'flex', alignItems: 'center', justifyContent: 'space-around',
        zIndex: 100, paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }} ref={navRef}>
        <LiquidNavIndicator navRef={navRef} activeKey={tab} theme={theme} />
        {/* Só no computador (desktop.css): marca e atalhos no topo do menu lateral, no lugar do botão flutuante. */}
        <div className="app-nav-desktop-head">
          <span className="app-nav-desktop-logo">finança <small>PESSOAL</small></span>
          <button type="button" className="app-nav-desktop-action is-primary" onClick={openManualPurchase}>
            + {locale === 'en' ? 'Manual entry' : 'Compra manual'}
          </button>
          <button type="button" className="app-nav-desktop-action" onClick={() => { setQuickEntryMode('invoice'); setQuickEntrySuccess(null); setQuickEntryBatch(null); setQuickPrompt(null); setQuickEntryOpen(true); }}>
            {locale === 'en' ? 'Statement or Pix' : 'Fatura ou Pix (print/arquivo)'}
          </button>
          <button type="button" className="app-nav-desktop-action" onClick={() => { setTab('chat'); setEditMode(false); }}>
            ✦ {locale === 'en' ? 'Ask AI' : 'Pedir à IA'}
          </button>
        </div>
        <button type="button" onClick={() => { setTab('dashboard'); setEditMode(false); setSpendingViewOpen(false); }} className={tab === 'dashboard' ? 'is-active' : undefined} style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '6px 8px', flex: 1, minWidth: 0, transition: 'all 0.15s', color: tab === 'dashboard' ? '#e0e0e0' : '#555' }}>
          <IconDashboard /><span style={{ fontSize: 9, fontWeight: tab === 'dashboard' ? 600 : 400, color: tab === 'dashboard' ? '#c0c0c0' : '#8b8b8b', letterSpacing: '0.02em', textTransform: 'uppercase' }}>{t('dashboard')}</span>
        </button>
        <button type="button" onClick={() => { setTab('cartao'); setEditMode(false); }} className={tab === 'cartao' ? 'is-active' : undefined} style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '6px 8px', flex: 1, minWidth: 0, transition: 'all 0.15s', color: tab === 'cartao' ? '#e0e0e0' : '#555' }}>
          <IconCard /><span style={{ fontSize: 9, fontWeight: tab === 'cartao' ? 600 : 400, color: tab === 'cartao' ? '#c0c0c0' : '#8b8b8b', letterSpacing: '0.02em', textTransform: 'uppercase' }}>{t('card')}</span>
        </button>
        <GooeyFab
          open={fabOpen}
          onOpenChange={setFabOpen}
          triggerRef={fabTriggerRef}
          theme={theme}
          label={locale === 'en' ? 'New transaction' : 'Novo lançamento'}
          closeLabel={locale === 'en' ? 'Close menu' : 'Fechar menu'}
          actions={[
            {
              // 1) Digitar a compra à mão: abre o formulário do Cartão (crédito, débito/Pix, parcelas, quem paga).
              id: 'manual',
              label: locale === 'en' ? 'Manual entry' : 'Compra manual',
              icon: <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>,
              onSelect: openManualPurchase,
            },
            {
              // 2) Print ou arquivo: fatura do cartão ou extrato do banco (Pix e débito).
              id: 'invoice',
              label: locale === 'en' ? 'Statement or Pix' : 'Fatura ou Pix',
              icon: <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h10v18l-2.5-1.5L12 21l-2.5-1.5L7 21z" /><path d="M10 8h4M10 12h4" /></svg>,
              onSelect: () => { setQuickEntryMode('invoice'); setQuickEntrySuccess(null); setQuickEntryBatch(null); setQuickPrompt(null); setQuickEntryOpen(true); },
            },
            {
              // 3) Investir: registra um CDB (o app não movimenta dinheiro) e abre o acompanhamento.
              id: 'invest',
              label: locale === 'en' ? 'Invest' : 'Investir',
              icon: <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>,
              onSelect: () => setInvestFor({}),
            },
            {
              // 4) Pedir à IA: lançar falando ("gastei 40 no mercado"), apagar, cadastrar conta, analisar.
              id: 'assistant',
              label: locale === 'en' ? 'Ask AI' : 'Pedir à IA',
              icon: <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" /></svg>,
              onSelect: () => { setTab('chat'); setEditMode(false); },
            },
          ]}
        />
        <button type="button" onClick={() => { setTab('transactions'); setEditMode(false); }} className={tab === 'transactions' ? 'is-active' : undefined} style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '6px 8px', flex: 1, minWidth: 0, transition: 'all 0.15s', color: tab === 'transactions' ? '#e0e0e0' : '#555' }}>
          <IconTransactions /><span style={{ fontSize: 9, fontWeight: tab === 'transactions' ? 600 : 400, color: tab === 'transactions' ? '#c0c0c0' : '#8b8b8b', letterSpacing: '0.02em', textTransform: 'uppercase' }}>{locale === 'en' ? 'Activity' : 'Extrato'}</span>
        </button>
        <button type="button" onClick={() => { setTab('chat'); setEditMode(false); }} className={tab === 'chat' ? 'is-active' : undefined} style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '6px 8px', flex: 1, minWidth: 0, transition: 'all 0.15s', color: tab === 'chat' ? '#e0e0e0' : '#555' }}>
          <IconChat /><span style={{ fontSize: 9, fontWeight: tab === 'chat' ? 600 : 400, color: tab === 'chat' ? '#c0c0c0' : '#8b8b8b', letterSpacing: '0.02em', textTransform: 'uppercase' }}>{t('assistant')}</span>
        </button>
      </nav>

      <QuickEntrySheet
        open={quickEntryOpen}
        mode={quickEntryMode}
        successMessage={quickEntrySuccess}
        savedBatch={quickEntryBatch}
        invoiceWaveInFullScreen={quickEntryBatch?.source === 'invoice' && quickEntryBatch.id === invoiceWaveFullScreenId}
        onModeChange={(mode) => { setQuickEntryMode(mode); setQuickEntrySuccess(null); setQuickEntryBatch(null); }}
        onClose={() => { setQuickEntryOpen(false); setQuickEntryMode('home'); setQuickEntryBatch(null); setInvoiceWaveFullScreenId(null); setQuickPrompt(null); }}
        onAskAssistant={(description) => {
          setQuickPrompt(`Quero lançar esta compra: ${description}`);
          setQuickEntryMode('assistant');
          setQuickEntrySuccess(null); setQuickEntryBatch(null);
        }}
        onImportInvoice={() => {
          setQuickEntryMode('invoice');
          setQuickEntrySuccess(null); setQuickEntryBatch(null);
          statementImportRef.current?.openFilePicker();
        }}
        assistantContent={(
          <div className="quick-entry-assistant">
            <ChatView key={userId ?? 'local'} embedded quickPurchase isActive={quickEntryOpen && quickEntryMode === 'assistant'} quickPrompt={quickPrompt} onQuickPromptConsumed={clearQuickPrompt} universe={assistantUniverse} userId={userId} calendarActions={calendarAssistantActions} onCommand={handleAssistantCommand} />
          </div>
        )}
        manualContent={quickEntryOpen && quickEntryMode === 'manual' ? renderCardView(`manual:${db.selectedMonthId}`, {
          formOnly: true,
          onManualLaunched: (summary) => setQuickEntrySuccess(locale === 'en' ? `Added: ${summary}` : `Lançado: ${summary}`),
        }) : null}
        invoiceContent={(
          <StatementImportPanel
            ref={statementImportRef}
            userId={userId}
            month={db.selectedMonth.name}
            year={db.selectedMonth.year}
            existingTransactions={selectedInvoices.flatMap((invoice) => invoice.transactions)}
            learningMonths={db.months}
            paymentCards={paymentCards}
            onImport={db.addCreditCardInvoice}
            onImportExpenses={(expenses) => db.addCreditCardPurchasesBatch(expenses.map((expense) => {
              const allocation = expense.owner === 'SHARED'
                ? splitAmountEqually(Math.round(expense.amount * 100), expense.thirdPartyNames ?? [])
                : undefined;
              return {
                name: expense.name,
                amount: expense.amount,
                dueDay: expense.day,
                category: expense.category,
                installmentCurrent: 1,
                installmentTotal: 1,
                paymentMethod: 'debito_pix',
                owner: expense.owner ?? 'ME',
                personalAmountCents: allocation?.personalAmountCents,
                thirdPartyShares: allocation?.thirdPartyShares,
                thirdPartyName: allocation?.thirdPartyShares[0]?.personName,
              };
            }))}
            onLaunched={(summary) => {
              const id = Date.now();
              setQuickEntryBatch({ id, count: summary.count, totalCents: summary.totalCents, source: summary.source });
              setInvoiceWaveFullScreenId(summary.source === 'invoice' ? id : null);
              setQuickEntryMode('home');
              setQuickEntrySuccess(summary.source === 'invoice'
                ? null
                : locale === 'en' ? 'Transactions added. You can continue or close.' : 'Lançamentos adicionados. Você pode continuar ou fechar.');
            }}
          />
        )}
      />

      {settingsOpen && (
        <>
          <button type="button" className="settings-backdrop" aria-label={t('closeSettings')} onClick={() => setSettingsOpen(false)} />
          <aside ref={settingsRef} className="settings-drawer" role="dialog" aria-modal="true" aria-label={t('settings')}>
            <div className="settings-heading">
              <div>
                <div className="settings-eyebrow">{t('preferences')}</div>
                <h2>{t('settings')}</h2>
              </div>
              <button type="button" onClick={() => setSettingsOpen(false)} title={t('close')} aria-label={`${t('close')} ${t('settings').toLowerCase()}`} className="settings-icon-button"><IconClose /></button>
            </div>
            <div className="settings-group">
              <div className="settings-label">{t('languageAndCurrency')}</div>
              <div className="settings-form-row">
                <label className="settings-field"><span>{t('language')}</span><select value={locale} onChange={(event) => setLocale(event.target.value as AppLocale)}><option value="pt-BR">{t('portugueseBrazil')}</option><option value="en">{t('english')}</option></select></label>
                <label className="settings-field"><span>{t('currency')}</span><select value={currency} onChange={(event) => setCurrency(event.target.value as DisplayCurrency)}><option value="BRL">{t('brazilianReal')} (R$)</option><option value="USD">{t('usDollar')} (US$)</option><option value="EUR">{t('euro')} (€)</option></select></label>
              </div>
            </div>
            <div className="settings-group">
              <div className="settings-label">{t('appearance')}</div>
              <div className="theme-switch-row">
                <div className="theme-switch-copy">
                  <span className="theme-switch-icon" aria-hidden="true">{theme === 'light' ? <IconSun /> : <IconMoon />}</span>
                  <div><strong>{theme === 'light' ? t('lightMode') : t('darkMode')}</strong><small>{theme === 'light' ? t('lightModeDescription') : t('darkModeDescription')}</small></div>
                </div>
                <button type="button" className={`theme-switch ${theme === 'light' ? 'is-light' : ''}`} role="switch" aria-checked={theme === 'light'} aria-label={t('toggleTheme')} onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}><span /></button>
              </div>
            </div>
            <GoogleCalendarSettings userId={userId} onClearCalendarEventIds={db.clearCalendarEventIds} />
            <div className="settings-group">
              <div className="settings-label">{t('help')}</div>
              <button type="button" className="settings-action" onClick={() => setHelpOpen(true)}><span>{t('useApp')}</span><span className="settings-action-arrow">→</span></button>
            </div>
            <div className="settings-group">
              <div className="settings-label">{t('account')}</div>
              <button type="button" className="settings-action" onClick={() => { setSettingsOpen(false); signOut(); }} disabled={!userId}><span>{t('signOut')}</span><span className="settings-action-arrow">→</span></button>
            </div>
          </aside>
        </>
      )}

      <ConfirmDialog
        open={confirmKind !== null}
        title={confirmKind === 'reset' ? t('reset') : t('copyFixedBills')}
        message={confirmKind === 'reset' ? t('resetConfirm') : t('copyFixedBillsHint')}
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        tone={confirmKind === 'reset' ? 'danger' : 'primary'}
        onClose={closeConfirm}
        onConfirm={() => {
          if (confirmKind === 'reset') db.resetData();
          else db.copyFixedBillsFromPrevious();
          closeConfirm();
        }}
      />

      {incomeModalOpen && (
        <IncomeSourcesModal
          open={incomeModalOpen}
          monthLabel={`${db.selectedMonth.name} ${db.selectedMonth.year}`}
          income={db.selectedMonth.income}
          sources={db.selectedMonth.incomeSources}
          previousIncome={previousMonth?.income ?? 0}
          previousSources={previousMonth?.incomeSources}
          onClose={() => setIncomeModalOpen(false)}
          onSave={db.updateIncomeSources}
          formatCurrency={formatCurrency}
          parseAmount={parseAmount}
          closeIcon={<IconClose />}
          labels={{
            title: t('monthlyIncome'),
            eyebrow: t('incomeSourcesEyebrow'),
            description: t('incomeSourcesDescription'),
            source: t('incomeSourceLabel'),
            amount: t('amount'),
            payDay: locale === 'en' ? 'Day' : 'Dia',
            payDayHint: locale === 'en' ? 'Day: when this income arrives (e.g. salary on the 5th). Used by "Until payday". Empty = 5th business day.' : 'Dia: quando essa entrada cai (ex.: salário dia 5). É usado na previsão "Até o salário". Vazio = 5º dia útil.',
            sourcePlaceholder: t('incomeSourcePlaceholder'),
            add: t('addIncomeSource'),
            remove: t('removeIncomeSource'),
            total: t('incomeSourcesTotal'),
            close: t('saveIncomeSources'),
            copyPrevious: t('copyPreviousIncome'),
          }}
        />
      )}

      {forecastOpen && salaryForecast && (
        <SalaryForecastSheet
          forecast={salaryForecast}
          hideValues={hideValues}
          onClose={() => setForecastOpen(false)}
          onEditIncome={() => { setForecastOpen(false); setIncomeModalOpen(true); }}
        />
      )}
      {vaultTab && !investFor && (
        <VaultSheet
          tab={vaultTab}
          onTabChange={setVaultTab}
          vault={db.vault}
          month={db.selectedMonth}
          remainingCents={amountToCents(db.remaining)}
          hideValues={hideValues}
          onChange={db.updateVault}
          onInvest={(boxId) => setInvestFor({ boxId })}
          onClose={() => setVaultTab(null)}
        />
      )}
      {investFor && (
        <InvestSheet
          vault={db.vault}
          presetBoxId={investFor.boxId}
          hideValues={hideValues}
          onClose={() => setInvestFor(null)}
          onSave={(investment) => {
            db.updateVault((vault) => ({ ...vault, investments: [...vault.investments, investment] }));
            setInvestFor(null);
            setVaultTab('investimentos');
          }}
        />
      )}

      {helpOpen && (
        <div className="help-modal-backdrop" role="presentation">
          <article ref={helpRef} className="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-modal-title">
            <div className="help-modal-header">
              <div>
                <div className="settings-eyebrow">{t('quickGuide')}</div>
                <h2 id="help-modal-title">{t('helpTitle')}</h2>
              </div>
              <button type="button" className="settings-icon-button" onClick={() => setHelpOpen(false)} title={t('closeGuide')} aria-label={t('closeGuide')}><IconClose /></button>
            </div>
            <div className="help-modal-content">
              <section><h3>{t('helpStep1Title')}</h3><p>{t('helpStep1Body')}</p></section>
              <section><h3>{t('helpStep2Title')}</h3><p>{t('helpStep2Body')}</p></section>
              <section><h3>{t('helpStep3Title')}</h3><p>{t('helpStep3BodyA')}<strong>{t('invoiceDueDate')}</strong>{t('helpStep3BodyB')}</p></section>
              <section><h3>{t('helpStep4Title')}</h3><p>{t('helpStep4BodyA')}<strong>{t('importInvoice')}</strong>{t('helpStep4BodyB')}</p></section>
              <section><h3>{t('helpStep5Title')}</h3><p>{t('helpStep5Body')}</p></section>
              <section><h3>{t('helpStep6Title')}</h3><p>{t('helpStep6Body')}</p></section>
              <section><h3>{t('helpStep7Title')}</h3><p>{t('helpStep7Body')}</p></section>
              <section><h3>{t('helpStep8Title')}</h3><p>{t('helpStep8Body')}</p></section>
              <section><h3>{t('helpStep9Title')}</h3><p>{t('helpStep9BodyA')}<a className="help-modal-link" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a>{t('helpStep9BodyB')}<strong>Create API Key</strong>{t('helpStep9BodyC')}<strong>{t('groqKey')}</strong>{t('helpStep9BodyD')}<strong>{t('saveAndStart')}</strong>{t('helpStep9BodyE')}</p></section>
              <section><h3>{t('helpStep10Title')}</h3><p>{t('helpStep10Body')}</p></section>
            </div>
            <button type="button" className="help-modal-close" onClick={() => setHelpOpen(false)}>{t('closeGuide')}</button>
          </article>
        </div>
      )}

      {/* ─── Main ─── */}
      <div key={tab} data-dir={tabDirection} className={`app-content app-content-${tab}${tab === 'chat' ? ' app-content-chat' : ''}`} style={{ maxWidth: 900, margin: '0 auto', padding: '16px 16px calc(76px + env(safe-area-inset-bottom, 0px) + 24px)', display: 'flex', flexDirection: 'column', gap: 20 }}>

        {/* Month selector */}
        {tab !== 'chat' && <div className="theme-month-selector" style={{ display: 'flex', gap: 5, overflowX: 'auto', alignItems: 'center' }}>
          {db.months.map((m) => {
            const paymentStatus = getPastMonthPaymentStatus(m, monthStatusDate);
            const statusLabel = paymentStatus === 'pending'
              ? t('monthBillsPending')
              : paymentStatus === 'paid' ? t('monthBillsPaid') : undefined;
            return (
              <button
                type="button"
                key={m.id}
                ref={(element) => { monthButtonRefs.current[m.id] = element; }}
                className={db.selectedMonthId === m.id ? 'theme-month-active' : undefined}
                data-payment-status={paymentStatus ?? undefined}
                aria-label={statusLabel ? `${formatMonthShort(m.name, m.year)}, ${statusLabel}` : undefined}
                title={statusLabel}
                onClick={() => db.selectMonth(m.id)}
                style={{
                  background: db.selectedMonthId === m.id ? '#1a1a1a' : 'transparent',
                  border: `1px solid ${db.selectedMonthId === m.id ? '#2a2a2a' : '#151515'}`,
                  borderRadius: 6, color: db.selectedMonthId === m.id ? '#e0e0e0' : '#8b8b8b',
                  cursor: 'pointer', padding: '5px 12px', minHeight: 44, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', transition: 'all 0.15s',
                }}
              >
                {formatMonthShort(m.name, m.year)}
              </button>
            );
          })}
          <button type="button" onClick={db.addNextMonth} aria-label={t('addMonth')} style={{ background: 'transparent', border: '1px dashed #1e1e1e', borderRadius: 6, color: '#8b8b8b', cursor: 'pointer', padding: '5px 10px', minHeight: 44, fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }} title={t('addMonth')}>+</button>
        </div>}

        {/* ──── ASSINATURAS ──── */}
        {tab === 'dashboard' && subscriptionsViewOpen && (
          <SubscriptionsView
            month={db.selectedMonth}
            months={db.months}
            hideValues={hideValues}
            onBack={() => { setSubscriptionsViewOpen(false); scrollToWhenReady('month-overview'); }}
            onOpenCard={() => { setSubscriptionsViewOpen(false); setTab('cartao'); }}
          />
        )}

        {/* ──── GASTOS DO MÊS ──── */}
        {tab === 'dashboard' && spendingViewOpen && !subscriptionsViewOpen && (
          <SpendingMonthView
            month={db.selectedMonth}
            months={db.months}
            hideValues={hideValues}
            onTogglePrivacy={togglePrivacy}
            onBack={() => { setSpendingViewOpen(false); scrollToWhenReady('month-overview'); }}
            onOpenFixed={() => {
              setSpendingViewOpen(false);
              setSections((prev) => { const next = { ...prev, fixed: true }; saveSections(next); return next; });
              scrollToWhenReady('fixed-bills');
            }}
          />
        )}

        {/* ──── DASHBOARD ──── */}
        {tab === 'dashboard' && !spendingViewOpen && !subscriptionsViewOpen && (
          <>
            {/* Edit mode banner */}
            {editMode && (
              <div className="theme-edit-banner" style={{ background: '#111520', border: '1px solid #1e2a3e', borderRadius: 8, padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <GripIcon />
                  <span style={{ fontSize: 12, color: '#60a5fa', fontWeight: 500 }}>{t('dragToReorder')}</span>
                </div>
                <button type="button" onClick={() => setEditMode(false)} style={{ background: '#3b82f6', border: 'none', borderRadius: 6, color: '#fff', cursor: 'pointer', padding: '5px 14px', fontSize: 11, fontWeight: 600 }}>{t('done')}</button>
              </div>
            )}

            {/* No computador, o "Pode gastar" e o resumo do mês ficam lado a lado (layout em desktop.css). */}
            <div className="dashboard-top">
            <MonthlyLimitHero
              predictedRemainderCents={amountToCents(db.remaining)}
              savingsGoalCents={heroReservedCents}
              goalLabel={reservedFromBoxes ? (locale === 'en' ? 'Saved in goals' : 'Guardado nas metas') : undefined}
              forecast={salaryForecast ? <SalaryForecastChip forecast={salaryForecast} hideValues={hideValues} onOpen={() => setForecastOpen(true)} /> : undefined}
              paidBillCount={paidCount}
              totalBillCount={totalCount}
              hasCardItems={hasCardItems}
              allObligationsPaid={allObligationsPaid}
              celebrationKey={paymentCelebrationKey}
              hideValues={hideValues}
              pendingCents={amountToCents(pendingAmount)}
              details={(
                <div className="monthly-limit-stats">
                <div role="button" tabIndex={0} aria-label={`${t('monthlyIncome')} · ${t('tapToEdit')}`} onClick={() => setIncomeModalOpen(true)} onKeyDown={(event) => activateOnKey(event, () => setIncomeModalOpen(true))} style={{ cursor: 'pointer' }}>
                  <SummaryCard title={t('monthlyIncome')} value={formatCurrency(db.selectedMonth.income)} accent="green" subtitle={t('tapToEdit')} valueColor="#10b981" hidden={hideValues} />
                </div>

                <SummaryCard
                  title={hasPendingBills ? t('billsToPay') : t('paidBills')}
                  value={formatCurrency(pendingAmount)}
                  accent={hasPendingBills ? 'red' : 'green'}
                  subtitle={hasPendingBills
                    ? `${pendingCount} ${t('pending').toLowerCase()}`
                    : locale === 'en' ? 'All bills paid' : 'Tudo em dia'}
                  valueColor={hasPendingBills ? '#ef4444' : '#10b981'}
                  hidden={hideValues}
                />
                <SummaryCard title={t('totalPaid')} value={formatCurrency(db.totalPaid)} accent="green" subtitle={`${paidCount} ${t('of')} ${totalCount}`} valueColor="#10b981" hidden={hideValues} />
                <div role="button" tabIndex={0} className="sobra-tile-button" aria-label={`${db.remaining >= 0 ? t('expectedLeft') : t('expectedDeficit')} · ${locale === 'en' ? 'Goals and investments' : 'Metas e investimentos'}`} onClick={() => setVaultTab('metas')} onKeyDown={(event) => activateOnKey(event, () => setVaultTab('metas'))} style={{ cursor: 'pointer' }}>
                  <SummaryCard title={db.remaining >= 0 ? t('expectedLeft') : t('expectedDeficit')} value={formatCurrency(Math.abs(db.remaining))} accent={db.remaining >= 0 ? 'yellow' : 'red'} subtitle={db.remaining > 0 ? (locale === 'en' ? 'Save in goals ›' : 'Guardar nas metas ›') : t('incomeLessBills')} valueColor={db.remaining >= 0 ? '#f59e0b' : '#ef4444'} hidden={hideValues} />
                </div>
                </div>
              )}
            />

            <MonthOverviewCards
              month={db.selectedMonth}
              months={db.months}
              hideValues={hideValues}
              onOpenCardCategories={() => {
                setEditMode(false);
                try { localStorage.setItem('financa_spending_carousel_v1', 'categories-over-time'); } catch { /* sem armazenamento */ }
                setCarouselNonce((value) => value + 1);
                setSections((prev) => { const next = { ...prev, chart_v2: true }; saveSections(next); return next; });
                scrollToWhenReady('spending-carousel');
              }}
              onOpenInstallments={() => { setTab('cartao'); setEditMode(false); scrollToWhenReady('installments-overview'); }}
              onOpenSpending={() => { setEditMode(false); setSpendingViewOpen(true); }}
              onOpenSubscriptions={() => { setEditMode(false); setSubscriptionsViewOpen(true); }}
              onTogglePrivacy={togglePrivacy}
            />
            </div>

            {/* Sections in custom order — draggable in edit mode. Duas colunas no computador. */}
            <div className="dashboard-sections">
            {layoutOrder.map((id) => {
              const section = renderSection(id);
              if (!section) return null;

              const isDragging = dragId === id;

              return (
                <div
                  key={id}
                  id={`sw-${id}`}
                  style={{
                    position: 'relative',
                    transform: isDragging ? `translateY(${dragDelta}px) scale(1.015)` : undefined,
                    transition: isDragging ? 'box-shadow 0.15s' : undefined,
                    zIndex: isDragging ? 50 : 1,
                    opacity: isDragging ? 0.92 : 1,
                    boxShadow: isDragging ? '0 10px 40px rgba(0,0,0,0.5), 0 0 0 1px rgba(59,130,246,0.3)' : 'none',
                    borderRadius: 10,
                    willChange: isDragging ? 'transform' : undefined,
                    touchAction: editMode ? 'none' : undefined,
                  }}
                >
                  {/* Drag grip handle — only in edit mode */}
                  {editMode && (
                    <div
                      onTouchStart={(e) => {
                        e.stopPropagation();
                        onDragStart(id, e.touches[0].clientY);
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onDragStart(id, e.clientY);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '10px 0 4px',
                        cursor: isDragging ? 'grabbing' : 'grab',
                        touchAction: 'none',
                        userSelect: 'none',
                      }}
                    >
                      <div style={{
                        width: 36,
                        height: 5,
                        borderRadius: 3,
                        background: isDragging ? '#3b82f6' : '#2a2a2a',
                        transition: 'background 0.2s',
                      }} />
                    </div>
                  )}
                  {section}
        </div>
              );
            })}
            </div>

            {/* Footer */}
            <MonthDangerZone
              key={db.selectedMonthId}
              month={db.selectedMonth}
              canDelete={db.months.length > 1}
              hideValues={hideValues}
              formatMoney={formatCurrency}
              onClear={() => {
                setMonthUndo({ text: `${db.selectedMonth.name} ${db.selectedMonth.year} foi limpo.`, snapshot: db.months, selectedId: db.selectedMonthId });
                db.clearMonth(db.selectedMonthId);
              }}
              onDelete={() => {
                setMonthUndo({ text: `${db.selectedMonth.name} ${db.selectedMonth.year} foi excluído.`, snapshot: db.months, selectedId: db.selectedMonthId });
                db.deleteMonth(db.selectedMonthId);
              }}
            />

            <footer className="app-footer" style={{ textAlign: 'center', fontSize: 10, color: '#7a7a7a', paddingTop: 10, borderTop: '1px solid #111', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                <span style={{ color: db.syncError ? '#ef4444' : undefined }}>{db.syncError || (userId ? t('savedToCloud') : t('savedAutomatically'))}</span>
                <span className="theme-muted-text">·</span>
                <button type="button" onClick={() => setConfirmKind('reset')} style={{ background: 'transparent', border: 'none', color: '#9a9a9a', cursor: 'pointer', fontSize: 10, padding: '10px 4px', margin: '-10px 0', textDecoration: 'underline' }}>{t('reset')}</button>
                {userId && <><span className="theme-muted-text">·</span><button type="button" onClick={signOut} style={{ background: 'transparent', border: 'none', color: '#9a9a9a', cursor: 'pointer', fontSize: 10, padding: '10px 4px', margin: '-10px 0', textDecoration: 'underline' }}>{t('signOutShort')}</button></>}
              </div>
              <button type="button"
                onClick={() => setEditMode((p) => !p)}
                className={editMode ? 'theme-edit-layout is-active' : 'theme-edit-layout'}
                style={{
                  background: editMode ? '#111520' : 'transparent',
                  border: `1px solid ${editMode ? '#1e2a3e' : '#1e1e1e'}`,
                  borderRadius: 6,
                  color: editMode ? '#60a5fa' : '#8b8b8b',
                  cursor: 'pointer',
                  padding: '10px 16px',
                  fontSize: 10,
                  fontWeight: 600,
                  transition: 'all 0.15s',
                }}
              >
                {editMode ? t('done') : t('editLayout')}
              </button>
            </footer>
          </>
        )}

        {monthUndo && (
          <MonthUndoToast
            key={monthUndo.text + monthUndo.selectedId}
            text={monthUndo.text}
            onUndo={() => { db.restoreMonths(monthUndo.snapshot, monthUndo.selectedId); setMonthUndo(null); }}
            onClose={closeMonthUndo}
          />
        )}

        <div className={tab === 'chat' ? undefined : 'chat-offscreen'}>
          <ChatView key={userId ?? 'local'} hideValues={hideValues} isActive={tab === 'chat' && !(quickEntryOpen && quickEntryMode === 'assistant')} quickPrompt={quickPrompt} onQuickPromptConsumed={clearQuickPrompt} universe={assistantUniverse} userId={userId} calendarActions={calendarAssistantActions} onCommand={handleAssistantCommand} />
        </div>
        {tab === 'cartao' && renderCardView(db.selectedMonthId, {})}
        {tab === 'cartao' && <InstallmentsOverview key={`installments:${db.selectedMonthId}`} month={db.selectedMonth} hideValues={hideValues} />}
        {tab === 'transactions' && (
          <TransactionsView month={db.selectedMonth} onAdd={() => { setQuickEntryMode('home'); setQuickEntrySuccess(null); setQuickEntryBatch(null); setQuickPrompt(null); setQuickEntryOpen(true); }} />
        )}
      </div>
      {quickEntryBatch?.source === 'invoice' && quickEntryBatch.id === invoiceWaveFullScreenId && (
        <SavedWave
          key={quickEntryBatch.id}
          fullScreen
          title={locale === 'en'
            ? `${quickEntryBatch.count} ${quickEntryBatch.count === 1 ? 'transaction' : 'transactions'} saved`
            : `${quickEntryBatch.count} ${quickEntryBatch.count === 1 ? 'lançamento salvo' : 'lançamentos salvos'}`}
          total={formatCurrency(quickEntryBatch.totalCents / 100)}
          totalLabel={locale === 'en' ? 'total' : 'no total'}
        />
      )}
    </div>
  );
}

export default function AppWithAuth() {
  useEffect(() => {
    document.body.dataset.theme = loadTheme();
  }, []);
  return <PreferencesProvider userId={null}><AuthPanel>{(userId, _email, signOut) => <PreferencesProvider userId={userId}><App userId={userId} signOut={signOut} /></PreferencesProvider>}</AuthPanel></PreferencesProvider>;
}

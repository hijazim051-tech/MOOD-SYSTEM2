import ManagementBranchEntry from "./components/branches/ManagementBranchEntry";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { supabase } from "./lib/supabase";
import Inventory from "./pages/Inventory";
import WebStore from "./pages/WebStore";
import Settings from "./pages/Settings";
import Sidebar, { getVisiblePages } from "./components/Sidebar";
import MoodAssistant from "./components/MoodAssistant";
import { assistantDraftPage, type AssistantDraft } from "./lib/moodAssistant";
import Login from "./pages/Login";
import { getCurrentUserRole } from "./lib/auth";
import { getCurrentUserPageAccess, PAGE_PERMISSION_KEYS } from "./lib/pageAccess";
import Dashboard from "./pages/Dashboard";
import POS from "./pages/POS";
import Orders from "./pages/Orders";
import NewOrder from "./pages/NewOrder";
import Drafts from "./pages/Drafts";
import Items from "./pages/Items";
import Suppliers from "./pages/Suppliers";
import Purchases from "./pages/Purchases";
import PurchaseSettlements from "./pages/PurchaseSettlements";
import Treasury from "./pages/Treasury";
import Customers from "./pages/Customers";
import Reports from "./pages/Reports";
import Employees from "./pages/Employees";
import Users from "./pages/Users";
import Waste from "./pages/Waste";
import Expenses from "./pages/Expenses";
import ActivityLogPage from "./pages/ActivityLog";
import PackagingEmployee from "./pages/PackagingEmployee";
import DisplayOffers from "./pages/DisplayOffers";
import type { OfferEditor } from "./lib/displayOffers";
import OfferCreate from "./pages/OfferCreate";
import PwaControls from "./components/PwaControls";
import Tasks from "./pages/Tasks";
import ItemTracking from "./pages/ItemTracking";
import SupplierReports from "./pages/SupplierReports";
import Branches from "./pages/Branches";
import Attendance from "./pages/Attendance";
import PurchaseInvoices from "./pages/PurchaseInvoices";
import AdvancedOperations from "./pages/AdvancedOperations";
import GrowthCenter from "./pages/GrowthCenter";
import PayrollRules from "./pages/PayrollRules";
import WhatsAppLogs from "./pages/WhatsAppLogs";
import WhatsAppCampaigns from "./pages/WhatsAppCampaigns";
import DailyClosing from "./pages/DailyClosing";
import DriverCollections from "./pages/DriverCollections";
import Drivers from "./pages/Drivers";
import OpeningStock from "./pages/OpeningStock";
import { OrderReturns } from "./pages/OrderReturns";
import OwnerNotifications from "./pages/OwnerNotifications";
import ProductionCenter from "./pages/ProductionCenter";
import Recipes from "./pages/Recipes";
import TaskCreate from "./pages/TaskCreate";
import Trash from "./pages/Trash";
import Withdrawals from "./pages/Withdrawals";
import { getUserNotificationPreferences, preferenceMap, type UserNotificationPreference } from "./lib/notificationPreferences";
import { BranchProvider, useBranch } from "./context/BranchContext";
import { refreshWhatsAppSettings } from "./lib/whatsappSettings";
import BranchSelector from "./components/branches/BranchSelector";
import BranchScopeBanner from "./components/branches/BranchScopeBanner";

type AppNotification = {
  id: string;
  title: string;
  description: string;
  page: string;
  level: "info" | "warning" | "danger";
  createdAt: string;
  eventKey?: string;
};

function App() {
  const [page, setCurrentPage] = useState("dashboard");
  const pageHistory = useRef<string[]>([]);
  const currentPage = useRef("dashboard");

  function setPage(target: string) {
    if (target === currentPage.current) return;
    pageHistory.current.push(currentPage.current);
    currentPage.current = target;
    setCurrentPage(target);
  }
  const [offerEditor, setOfferEditor] = useState<OfferEditor | null>(null);
  const [assistantUserId, setAssistantUserId] = useState<string | null>(null);
  const [assistantDraft, setAssistantDraft] = useState<{ draft: AssistantDraft; branchId: string; id: string } | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [checkingLogin, setCheckingLogin] = useState(true);
  const [userRole, setUserRole] = useState("employee");
  const [userBranchId, setUserBranchId] = useState<string | null>(null);
  const [canViewAllBranches, setCanViewAllBranches] = useState(false);
  const [pageAccessError, setPageAccessError] = useState(false);
  const [allowedPages, setAllowedPages] = useState<Set<string> | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notificationPreferences, setNotificationPreferences] = useState<Map<string, UserNotificationPreference>>(new Map());

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(false);

  const notificationsRef = useRef<HTMLDivElement | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const notificationsInitializedRef = useRef(false);

  useEffect(() => { window.scrollTo(0, 0); }, [page]);

  useEffect(() => {
    void checkUser();
  }, []);

  useEffect(() => {
    if (allowedPages === null) return;
    if (page === "new-order" && offerEditor && allowedPages.has("offers")) return;
    if (!PAGE_PERMISSION_KEYS.has(page) || allowedPages.has(page)) return;

    const fallbackPages = ["packaging", "dashboard", "orders", "new-order", "tasks"];
    const fallback = fallbackPages.find((key) => !PAGE_PERMISSION_KEYS.has(key) || allowedPages.has(key));
    if (fallback) setPage(fallback);
  }, [allowedPages, offerEditor, page]);

  useEffect(() => {
    function handleMoodNavigate(event: Event) {
      const customEvent = event as CustomEvent<{ page?: string }>;
      const nextPage = customEvent.detail?.page;
      if (!nextPage) return;

      setOfferEditor(null);
      setAssistantDraft(null);
      setPage(nextPage);
      setMobileMenuOpen(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    window.addEventListener("mood:navigate", handleMoodNavigate as EventListener);

    return () => {
      window.removeEventListener("mood:navigate", handleMoodNavigate as EventListener);
    };
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;

    void loadNotifications();

    const interval = window.setInterval(() => {
      void loadNotifications();
    }, 60_000);

    const handleBranchChange = () => void loadNotifications();
    window.addEventListener("mood:branch-changed", handleBranchChange);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("mood:branch-changed", handleBranchChange);
    };
  }, [isLoggedIn, userRole, userBranchId, canViewAllBranches]);

  useEffect(() => {
    if (!notificationsInitializedRef.current) {
      notifiedIdsRef.current = new Set(notifications.map((item) => item.id));
      notificationsInitializedRef.current = true;
      return;
    }

    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;

    const newItems = notifications.filter((item) => !notifiedIdsRef.current.has(item.id));
    newItems.filter((item) => notificationPreferences.get(item.eventKey || "")?.push_enabled !== false).slice(0, 3).forEach((item) => {
      void navigator.serviceWorker?.ready.then((registration) =>
        registration.showNotification(item.title, {
          body: item.description,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          tag: item.id,
          data: { url: "/" },
        })
      );
    });

    notifiedIdsRef.current = new Set(notifications.map((item) => item.id));
  }, [notifications, notificationPreferences]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        notificationsRef.current &&
        !notificationsRef.current.contains(event.target as Node)
      ) {
        setNotificationsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, []);

  async function checkUser() {
    setCheckingLogin(true);
    setPageAccessError(false);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    setIsLoggedIn(Boolean(user));
    setAssistantUserId(user?.id ?? null);
    setUserRole("employee");
    setUserBranchId(null);
    setCanViewAllBranches(false);
    setAllowedPages(null);

    if (user) {
      const profile = await getCurrentUserRole();

      if (!profile) {
        await supabase.auth.signOut({ scope: "local" });
        setIsLoggedIn(false);
        setCheckingLogin(false);
        return;
      }

      if (profile) {
        if (!profile.is_active) {
          await supabase.auth.signOut();
          setIsLoggedIn(false);
          setCheckingLogin(false);
          return;
        }

        const role = String(
          profile.role || "employee"
        ).toLowerCase();

        setUserRole(role);
        setUserBranchId(profile.branch_id || null);
        setCanViewAllBranches(Boolean(profile.access_all_branches) || ["owner", "admin"].includes(role));

        try {
          setAllowedPages(await getCurrentUserPageAccess(role));
        } catch (error) {
          console.warn("تعذر تحميل صلاحيات الصفحات:", error);
          setAllowedPages(new Set());
          setPageAccessError(true);
        }

        console.log("Role from Supabase:", role);
      }

      void refreshWhatsAppSettings();

      try {
        const prefs = await getUserNotificationPreferences(user.id);
        setNotificationPreferences(preferenceMap(prefs));
      } catch (error) {
        console.warn("تعذر تحميل تفضيلات الإشعارات:", error);
        setNotificationPreferences(new Map());
      }
    }

    setCheckingLogin(false);
  }

  async function logout() {
    pageHistory.current = [];
    currentPage.current = "dashboard";
    setCurrentPage("dashboard");
    setAssistantUserId(null);
    setOfferEditor(null);
    setAssistantDraft(null);
    await supabase.auth.signOut();
    setIsLoggedIn(false);
    setNotifications([]);
    setNotificationsOpen(false);
  }

  async function loadNotifications() {
    setNotificationsLoading(true);

    try {
      const now = new Date();
      const dateFormat = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Tripoli", year: "numeric", month: "2-digit", day: "2-digit",
      });
      const today = dateFormat.format(now);
      const tomorrow = dateFormat.format(new Date(now.getTime() + 86_400_000));
      const notificationsList: AppNotification[] = [];
      const storedBranchSelection = localStorage.getItem(`mood:selected-branch:${userRole}`);
      const notificationBranchId = canViewAllBranches
        ? (storedBranchSelection && storedBranchSelection !== "all" ? storedBranchSelection : null)
        : userBranchId;

      const [
        ordersResult,
        stockResult,
        readyProductsResult,
        reservationReminders,
      ] = await Promise.all([
        (() => {
          let query = supabase
            .from("orders")
            .select(`
              id,
              order_number,
              customer_name,
              status,
              delivery_date,
              delivery_time,
              created_at,
              delivery_driver_name,
              driver_collection_amount,
              driver_money_status,
              handed_to_driver_at,
              branch_id
            `)
            .in("status", [
              "packaging",
              "ready",
              "out_for_delivery",
            ])
            .order("created_at", { ascending: false })
            .limit(100);
          if (notificationBranchId) query = query.eq("branch_id", notificationBranchId);
          return query;
        })(),

        (() => {
          let query = supabase
            .from("branch_product_stock")
            .select(`
              branch_id,
              product_detail_id,
              stock,
              alert_limit,
              product_details:product_detail_id (
                id,
                name,
                color,
                products (
                  name
                )
              )
            `)
            .gt("alert_limit", 0)
            .order("stock", { ascending: true })
            .limit(100);
          if (notificationBranchId) query = query.eq("branch_id", notificationBranchId);
          return query;
        })(),

        (() => {
          let query = supabase
            .from("ready_products")
            .select(`
              id,
              ready_number,
              name,
              product_type,
              status,
              created_at,
              branch_id
            `)
            .eq("status", "ready")
            .order("created_at", { ascending: true })
            .limit(30);
          if (notificationBranchId) query = query.eq("branch_id", notificationBranchId);
          return query;
        })(),

        (() => {
          let query = supabase.from("orders")
            .select("id,order_number,customer_name,delivery_date")
            .in("status", ["reserved", "packaging", "ready", "out_for_delivery"])
            .in("delivery_date", [today, tomorrow])
            .order("delivery_date");
          if (notificationBranchId) query = query.eq("branch_id", notificationBranchId);
          return query;
        })(),
      ]);

      if (ordersResult.error) throw ordersResult.error;
      if (stockResult.error) throw stockResult.error;

      /*
       * لو جدول الجاهزات لم يُنشأ بعد في جهاز آخر،
       * لا نوقف كل التنبيهات بسببه.
       */
      if (readyProductsResult.error) {
        console.warn(
          "تعذر تحميل تنبيهات الجاهزات:",
          readyProductsResult.error
        );
      }

      if (reservationReminders.error) {
        console.warn("تعذر تحميل تذكيرات الحجوزات:", reservationReminders.error);
      }
      for (const order of reservationReminders.data || []) {
        const dueToday = order.delivery_date === today;
        notificationsList.push({
          id: `booking-reminder-${order.id}-${order.delivery_date}-${dueToday ? "today" : "tomorrow"}`,
          title: dueToday ? "موعد الحجز اليوم" : "موعد الحجز بكرة",
          description: `الطلب #${order.order_number || order.id} · ${order.customer_name || "عميل"} · ${order.delivery_date}`,
          page: "orders",
          level: dueToday ? "warning" : "info",
          createdAt: now.toISOString(),
        });
      }

      for (const order of ordersResult.data || []) {
        const orderNumber = String(
          order.order_number || order.id
        );

        const customerName = String(
          order.customer_name || "عميل"
        );

        const status = String(order.status || "");

        if (status === "packaging") {
          notificationsList.push({
            id: `packaging-${order.id}`,
            title: "طلب بانتظار التغليف",
            description: `الطلب #${orderNumber} — ${customerName}`,
            page: "packaging",
            level: "info",
            createdAt: String(order.created_at || ""),
          });
        }

        if (status === "ready") {
          notificationsList.push({
            id: `ready-${order.id}`,
            title: "طلب جاهز للتسليم",
            description: `الطلب #${orderNumber} — ${customerName}`,
            page: "orders",
            level: "info",
            createdAt: String(order.created_at || ""),
          });
        }

        const deliveryDateTime = getDeliveryDateTime(
          String(order.delivery_date || ""),
          String(order.delivery_time || "")
        );

        if (
          deliveryDateTime &&
          deliveryDateTime.getTime() < now.getTime() &&
          status !== "delivered" &&
          status !== "cancelled"
        ) {
          notificationsList.push({
            id: `late-${order.id}`,
            title: "طلب متأخر عن موعد التسليم",
            description: `الطلب #${orderNumber} — ${customerName}`,
            page: "orders",
            level: "danger",
            createdAt: deliveryDateTime.toISOString(),
          });
        }

        if (
          String(order.driver_money_status || "") === "with_driver" &&
          Number(order.driver_collection_amount || 0) > 0
        ) {
          notificationsList.push({
            id: `driver-money-${order.id}`,
            title: "مبلغ ما زال مع المندوب",
            description:
              `${String(
                order.delivery_driver_name || "مندوب"
              )} — طلب #${orderNumber} — ` +
              `${Number(
                order.driver_collection_amount || 0
              ).toFixed(2)} د.ل`,
            page: "orders",
            level: "warning",
            createdAt: String(
              order.handed_to_driver_at ||
                order.created_at ||
                ""
            ),
          });
        }
      }

      for (const material of stockResult.data || []) {
        const detailRelation = material.product_details as
          | { id?: number | null; name?: string | null; color?: string | null; products?: { name?: string | null } | Array<{ name?: string | null }> | null }
          | Array<{ id?: number | null; name?: string | null; color?: string | null; products?: { name?: string | null } | Array<{ name?: string | null }> | null }>
          | null;
        const detail = Array.isArray(detailRelation) ? detailRelation[0] : detailRelation;
        const productRelation = detail?.products;
        const productName = Array.isArray(productRelation) ? productRelation[0]?.name : productRelation?.name;
        const materialName = [productName, detail?.color || detail?.name].filter(Boolean).join(" - ");
        const stock = Number(material.stock || 0);
        const alertLimit = Number(material.alert_limit || 0);

        // التنبيه اختياري بالكامل: 0 = لا تنبيه حتى لو نفد المخزون.
        if (alertLimit <= 0 || stock > alertLimit) continue;

        notificationsList.push({
          id: `stock-${String(material.branch_id)}-${String(material.product_detail_id)}`,
          title: stock <= 0 ? "نفد من المخزون" : "المخزون منخفض",
          description: `${materialName || "منتج"} — المتوفر ${stock}`,
          page: "inventory",
          level: stock <= 0 ? "danger" : "warning",
          createdAt: new Date().toISOString(),
        });
      }

      if (!readyProductsResult.error) {
        for (const ready of readyProductsResult.data || []) {
          const createdAt = new Date(
            String(ready.created_at || "")
          );

          if (Number.isNaN(createdAt.getTime())) continue;

          const ageInDays =
            (now.getTime() - createdAt.getTime()) /
            (1000 * 60 * 60 * 24);

          if (ageInDays >= 14) {
            notificationsList.push({
              id: `old-ready-${ready.id}`,
              title: "جاهز لم يُبع منذ مدة",
              description:
                `${String(ready.ready_number || "")} — ` +
                `${String(ready.name || "جاهز")}`,
              page: "ready-products",
              level: "warning",
              createdAt: String(ready.created_at || ""),
            });
          }
        }
      }

      notificationsList.sort((a, b) => {
        const levelScore = {
          danger: 3,
          warning: 2,
          info: 1,
        };

        const levelDifference =
          levelScore[b.level] - levelScore[a.level];

        if (levelDifference !== 0) {
          return levelDifference;
        }

        return (
          new Date(b.createdAt).getTime() -
          new Date(a.createdAt).getTime()
        );
      });

      const withEvents = notificationsList.map((item) => ({
        ...item,
        eventKey: getNotificationEventKey(item.id),
      }));
      const visible = withEvents.filter((item) => {
        const pref = notificationPreferences.get(item.eventKey || "");
        return pref?.enabled !== false && pref?.in_app !== false;
      });
      setNotifications(visible);
    } catch (error) {
      console.error("خطأ تحميل التنبيهات:", error);
    } finally {
      setNotificationsLoading(false);
    }
  }

  function openNotification(notification: AppNotification) {
    setPage(notification.page);
    setNotificationsOpen(false);
  }

  const notificationCount = notifications.length;

  const notificationGroups = useMemo(
    () => ({
      danger: notifications.filter(
        (notification) =>
          notification.level === "danger"
      ).length,
      warning: notifications.filter(
        (notification) =>
          notification.level === "warning"
      ).length,
      info: notifications.filter(
        (notification) =>
          notification.level === "info"
      ).length,
    }),
    [notifications]
  );

  if (checkingLogin) {
    return (
      <div className="flex min-h-screen items-center justify-center text-2xl font-bold">
        جاري التحميل...
      </div>
    );
  }

  if (!isLoggedIn) {
    return <Login onLogin={checkUser} />;
  }

  if (pageAccessError) {
    return (
      <div dir="rtl" className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
        <p role="alert">تعذر تحميل صلاحياتك. حاول مرة أخرى.</p>
        <button type="button" className="rounded bg-emerald-700 px-4 py-2 text-white" onClick={checkUser}>
          إعادة المحاولة
        </button>
        <button type="button" onClick={logout}>تسجيل الخروج</button>
      </div>
    );
  }

  const canOpenPage = (pageKey: string) =>
    allowedPages === null || !PAGE_PERMISSION_KEYS.has(pageKey) || allowedPages.has(pageKey);

  function goBack() {
    const visiblePages = getVisiblePages(userRole, allowedPages);
    const visibleKeys = new Set(visiblePages.map((item) => item.key));
    let target = pageHistory.current.pop();
    while (target && !visibleKeys.has(target)) target = pageHistory.current.pop();
    target ??= visiblePages.find((item) => item.key !== page)?.key;
    if (!target) return;
    setOfferEditor(null);
    setAssistantDraft(null);
    setNotificationsOpen(false);
    setMobileMenuOpen(false);
    currentPage.current = target;
    setCurrentPage(target);
  }

  return (
    <BranchProvider userRole={userRole} userBranchId={userBranchId} canViewAllBranches={canViewAllBranches}>
    <ManagementBranchEntry key={assistantUserId} enabled={["owner","admin","manager","accountant"].includes(userRole)} onLogout={logout}>
    <div className="flex min-h-screen bg-gray-100">
      <Sidebar
        page={page}
        setPage={(target) => { setOfferEditor(null); setAssistantDraft(null); setPage(target); }}
        userRole={userRole}
        allowedPages={allowedPages}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="app-main min-w-0 flex-1 overflow-x-hidden">
        <BranchHeader
          setMobileMenuOpen={setMobileMenuOpen}
          notificationsRef={notificationsRef}
          notificationsOpen={notificationsOpen}
          setNotificationsOpen={setNotificationsOpen}
          notificationCount={notificationCount}
          notifications={notifications}
          notificationsLoading={notificationsLoading}
          notificationGroups={notificationGroups}
          loadNotifications={loadNotifications}
          openNotification={openNotification}
          logout={logout}
        />

        <div className="px-3 pt-2 print:hidden">
          <button type="button" onClick={goBack}
            disabled={getVisiblePages(userRole, allowedPages).length < 2}
            className="min-h-11 rounded-xl border bg-white px-4 font-bold text-gray-700 disabled:opacity-40">
            <span aria-hidden="true">→</span> رجوع
          </button>
        </div>
        <BranchScopeBanner />
        <MoodAssistant
          userId={assistantUserId}
          pages={getVisiblePages(userRole, allowedPages)}
          onNavigate={(target) => {
            setOfferEditor(null);
            setAssistantDraft(null);
            setPage(target);
            window.scrollTo(0, 0);
          }}
          onDraft={(draft, branchId) => {
            setOfferEditor(null);
            setAssistantDraft({ draft, branchId, id: crypto.randomUUID() });
            setPage(assistantDraftPage(draft));
            window.scrollTo(0, 0);
          }}
        />
        <section className="app-page-shell">
        {page === "dashboard" && canOpenPage("dashboard") && <Dashboard />}
        {page === "web-store" && (["owner","admin"].includes(userRole) || (userRole === "manager" && canViewAllBranches)) && <WebStore />}
        {page === "pos" && canOpenPage("pos") && <POS setPage={setPage} />}
        {page === "orders" && canOpenPage("orders") && (
          <Orders
            setPage={setPage}
            userRole={userRole}
          />
        )}
        {page === "new-order" && (offerEditor ? canOpenPage("offers") : canOpenPage("new-order")) && (
          <NewOrder key={offerEditor?.offer?.id || (offerEditor ? "new-display-offer" : "new-order")}
            offerEditor={offerEditor} onOfferDone={() => { setOfferEditor(null); setPage("offers"); }} />
        )}
        {page === "drafts" && canOpenPage("drafts") && <Drafts setPage={setPage} />}
        {page === "items" && canOpenPage("items") && <Items assistantRequest={assistantDraft?.draft.kind === "detail" || assistantDraft?.draft.kind === "product" || assistantDraft?.draft.kind === "colors" ? { draft: assistantDraft.draft, branchId: assistantDraft.branchId } : null} onAssistantRequestConsumed={() => setAssistantDraft(null)} />}
        {page === "inventory" && canOpenPage("inventory") && <Inventory />}
                {page === "purchases" && canOpenPage("purchases") && <Purchases
          assistantRequest={assistantDraft?.draft.kind === "purchase" ? { draft: assistantDraft.draft, branchId: assistantDraft.branchId } : undefined}
          onAssistantRequestConsumed={() => setAssistantDraft(null)} /> }
        {page === "treasury" && canOpenPage("treasury") && <Treasury />}
        {page === "purchase-settlements" && ["owner", "admin", "accountant"].includes(userRole) && <PurchaseSettlements />}
        {page === "suppliers" && canOpenPage("suppliers") && <Suppliers />}
        {page === "packaging" && canOpenPage("packaging") && <PackagingEmployee />}
        {page === "ready-products" && canOpenPage("ready-products") && <DisplayOffers manage={false} />}
        {page === "offers" && canOpenPage("offers") && ["owner", "admin", "manager"].includes(userRole) && (
          <DisplayOffers manage onEdit={(draft) => { setOfferEditor(draft); setPage("new-order"); window.scrollTo(0, 0); }} />
        )}
        {page === "offer-create" && canOpenPage("offer-create") && <OfferCreate />}
        {page === "waste" && canOpenPage("waste") && <Waste />}
        {page === "expenses" && canOpenPage("expenses") && <Expenses
          key={assistantDraft?.draft.kind === "expense" ? assistantDraft.id : "expenses"}
          assistantRequest={assistantDraft?.draft.kind === "expense" ? { draft: assistantDraft.draft, branchId: assistantDraft.branchId } : undefined} />}
        {page === "tasks" && canOpenPage("tasks") && <Tasks />}
        {page === "item-tracking" && canOpenPage("item-tracking") && <ItemTracking />}
        {page === "supplier-reports" && canOpenPage("supplier-reports") && <SupplierReports />}
        {page === "purchase-invoices" && canOpenPage("purchase-invoices") && <PurchaseInvoices />}
        {page === "branches" && canOpenPage("branches") && <Branches />}
        {page === "advanced-operations" && canOpenPage("advanced-operations") && <AdvancedOperations />}
        {page === "growth-center" && canOpenPage("growth-center") && <GrowthCenter />}
        {page === "attendance" && canOpenPage("attendance") && <Attendance />}
        {page === "customers" && canOpenPage("customers") && <Customers />}
        {page === "employees" && canOpenPage("employees") && <Employees userRole={userRole} />}

        {page === "activity-log" && canOpenPage("activity-log") &&
          (userRole === "owner" ||
            userRole === "admin") && (
            <ActivityLogPage />
          )}

        {page === "users" && canOpenPage("users") &&
          (userRole === "owner" ||
            userRole === "admin") && <Users />}

        {page === "reports" && canOpenPage("reports") &&
          userRole !== "employee" && <Reports />}

        {page === "whatsapp-campaigns" && canOpenPage("whatsapp-campaigns") && (userRole === "owner" || userRole === "admin" || userRole === "manager") && <WhatsAppCampaigns />}
        {page === "whatsapp-logs" && canOpenPage("whatsapp-logs") && <WhatsAppLogs />}
        {page === "daily-closing" && canOpenPage("daily-closing") && <DailyClosing />}
        {page === "driver-collections" && <DriverCollections />}
        {page === "drivers" && canOpenPage("drivers") && <Drivers />}
        {page === "opening-stock" && <OpeningStock />}
        {page === "order-returns" && <OrderReturns />}
        {page === "owner-notifications" && <OwnerNotifications />}
        {page === "production" && canOpenPage("production") && <ProductionCenter />}
        {page === "recipes" && <Recipes />}
        {page === "task-create" && canOpenPage("task-create") && <TaskCreate
          key={assistantDraft?.draft.kind === "task" ? assistantDraft.id : "task-create"}
          assistantRequest={assistantDraft?.draft.kind === "task" ? { draft: assistantDraft.draft, branchId: assistantDraft.branchId } : undefined} />}
        {page === "trash" && canOpenPage("trash") && <Trash />}
        {page === "withdrawals" && ["owner","admin","manager","accountant"].includes(userRole) && canOpenPage("withdrawals") && <Withdrawals />}
        {page === "payroll-rules" && ["owner","admin"].includes(userRole) && <PayrollRules />}
        {page === "settings" && canOpenPage("settings") && <Settings />}
        </section>
      </main>
    </div>
    </ManagementBranchEntry>
    </BranchProvider>
  );
}


type BranchHeaderProps = {
  setMobileMenuOpen: (open: boolean) => void;
  notificationsRef: RefObject<HTMLDivElement | null>;
  notificationsOpen: boolean;
  setNotificationsOpen: Dispatch<SetStateAction<boolean>>;
  notificationCount: number;
  notifications: AppNotification[];
  notificationsLoading: boolean;
  notificationGroups: {
    danger: number;
    warning: number;
    info: number;
  };
  loadNotifications: () => Promise<void>;
  openNotification: (notification: AppNotification) => void;
  logout: () => Promise<void>;
};

function BranchHeader({
  setMobileMenuOpen,
  notificationsRef,
  notificationsOpen,
  setNotificationsOpen,
  notificationCount,
  notifications,
  notificationsLoading,
  notificationGroups,
  loadNotifications,
  openNotification,
  logout,
}: BranchHeaderProps) {
  const {
    selectedBranch,
    effectiveBranchId,
    canViewAllBranches,
    loading,
  } = useBranch();

  const branchName = effectiveBranchId
    ? selectedBranch?.name || "الفرع المحدد"
    : canViewAllBranches
      ? "جميع الفروع"
      : selectedBranch?.name || "فرعك";

  const primaryColor =
    selectedBranch?.primaryColor || "#16a34a";

  const secondaryColor =
    selectedBranch?.secondaryColor || "#ffffff";

  useEffect(() => {
    const previousTitle = document.title;
    const title = effectiveBranchId
      ? `${branchName} | MOOD System`
      : "MOOD System | جميع الفروع";

    document.title = title;

    let themeColor = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );

    if (!themeColor) {
      themeColor = document.createElement("meta");
      themeColor.name = "theme-color";
      document.head.appendChild(themeColor);
    }

    themeColor.content = primaryColor;

    return () => {
      document.title = previousTitle;
    };
  }, [branchName, effectiveBranchId, primaryColor]);

  return (
    <div
      className="relative z-30 flex flex-wrap items-center justify-between gap-2 border-b bg-white p-2 shadow sm:p-3"
      style={{
        borderColor:
          "color-mix(in srgb, var(--branch-primary) 18%, transparent)",
      }}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl text-white shadow-sm md:hidden"
          style={{ backgroundColor: primaryColor }}
          aria-label="فتح القائمة"
        >
          ☰
        </button>

        <div className="hidden min-w-0 items-center gap-3 xl:flex">
          {selectedBranch?.logoUrl ? (
            <img
              src={selectedBranch.logoUrl}
              alt={branchName}
              className="h-11 w-11 shrink-0 rounded-xl border bg-white object-contain p-1"
            />
          ) : (
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg font-black shadow-sm"
              style={{
                backgroundColor: primaryColor,
                color: secondaryColor,
              }}
            >
              {branchName.trim().charAt(0) || "M"}
            </div>
          )}

          <div className="min-w-0" dir="rtl">
            <p
              className="truncate text-sm font-black sm:text-base"
              style={{ color: primaryColor }}
            >
              {loading ? "جاري تحميل الفرع..." : branchName}
            </p>
            <p className="truncate text-[11px] font-semibold text-gray-500 sm:text-xs">
              {effectiveBranchId
                ? selectedBranch?.address || selectedBranch?.code || "بيانات الفرع الحالي"
                : "عرض موحد لجميع الفروع"}
            </p>
          </div>
        </div>

        <PwaControls />
        <BranchSelector />
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div
          ref={notificationsRef}
          className="relative z-[9995]"
          dir="rtl"
        >
          <button
            type="button"
            onClick={() =>
              setNotificationsOpen((current) => !current)
            }
            className="relative flex h-11 w-11 items-center justify-center rounded-xl text-xl transition"
            style={{
              backgroundColor:
                "color-mix(in srgb, var(--branch-primary) 9%, white)",
              color: primaryColor,
            }}
            aria-label="التنبيهات"
          >
            🔔

            {notificationCount > 0 && (
              <span className="absolute -left-2 -top-2 flex min-h-6 min-w-6 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">
                {notificationCount > 99 ? "99+" : notificationCount}
              </span>
            )}
          </button>

          {notificationsOpen && (
            <div className="fixed left-4 top-16 z-[99999] w-[430px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
              <div
                className="border-b p-4"
                style={{
                  borderColor:
                    "color-mix(in srgb, var(--branch-primary) 16%, transparent)",
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2
                      className="text-lg font-bold"
                      style={{ color: primaryColor }}
                    >
                      تنبيهات {branchName}
                    </h2>
                    <p className="mt-1 text-xs text-gray-500">
                      تتحدث تلقائيًا كل دقيقة
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void loadNotifications()}
                    disabled={notificationsLoading}
                    className="rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor:
                        "color-mix(in srgb, var(--branch-primary) 10%, white)",
                      color: primaryColor,
                    }}
                  >
                    {notificationsLoading ? "جاري..." : "تحديث"}
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
                  {notificationGroups.danger > 0 && (
                    <span className="rounded-full bg-red-100 px-3 py-1 text-red-700">
                      عاجل {notificationGroups.danger}
                    </span>
                  )}

                  {notificationGroups.warning > 0 && (
                    <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-700">
                      تنبيه {notificationGroups.warning}
                    </span>
                  )}

                  {notificationGroups.info > 0 && (
                    <span className="rounded-full bg-blue-100 px-3 py-1 text-blue-700">
                      متابعة {notificationGroups.info}
                    </span>
                  )}
                </div>
              </div>

              <div className="max-h-[65vh] overflow-y-auto p-2">
                {notifications.length === 0 ? (
                  <div className="p-8 text-center text-gray-500">
                    لا توجد تنبيهات حاليًا ✅
                  </div>
                ) : (
                  notifications.map((notification) => (
                    <button
                      key={notification.id}
                      type="button"
                      onClick={() => openNotification(notification)}
                      className={`mb-2 w-full rounded-xl border p-4 text-right transition hover:shadow ${
                        notification.level === "danger"
                          ? "border-red-200 bg-red-50"
                          : notification.level === "warning"
                            ? "border-amber-200 bg-amber-50"
                            : "border-blue-200 bg-blue-50"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span className="text-xl">
                          {notification.level === "danger"
                            ? "🚨"
                            : notification.level === "warning"
                              ? "⚠️"
                              : "ℹ️"}
                        </span>

                        <div className="min-w-0 flex-1">
                          <p className="font-bold">
                            {notification.title}
                          </p>
                          <p className="mt-1 text-sm text-gray-600">
                            {notification.description}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void logout()}
          className="rounded-lg bg-red-100 px-3 py-2 text-sm font-semibold text-red-700 sm:px-4 sm:text-base"
        >
          تسجيل خروج
        </button>
      </div>
    </div>
  );
}


function getNotificationEventKey(id: string) {
  if (id.startsWith("packaging-")) return "order.packaging";
  if (id.startsWith("ready-")) return "order.ready";
  if (id.startsWith("late-")) return "system.anomaly";
  if (id.startsWith("driver-money-")) return "driver.money";
  if (id.startsWith("stock-")) return "stock.low";
  if (id.startsWith("old-ready-")) return "product.stagnant";
  return "system.anomaly";
}

function getDeliveryDateTime(
  deliveryDate: string,
  deliveryTime: string
) {
  if (!deliveryDate) return null;

  const time = deliveryTime || "23:59";
  const date = new Date(`${deliveryDate}T${time}`);

  if (Number.isNaN(date.getTime())) return null;

  return date;
}

export default App;

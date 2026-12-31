const isSuccessfulPayerForDisplay = (payer: any) => {
  const status = String(
    payer?.status || payer?.paymentStatus || payer?.state || "",
  ).toLowerCase();
  if (
    [
      "failed",
      "declined",
      "cancelled",
      "canceled",
      "pending",
      "unpaid",
      "لم يدفع",
      "فشل",
    ].some((x) => status.includes(x))
  )
    return false;
  return (
    payer?.paid === true ||
    payer?.isPaid === true ||
    status.includes("paid") ||
    status.includes("success") ||
    status.includes("captured") ||
    Number(payer?.amount || payer?.paidAmount || 0) > 0
  );
};

import { getUnifiedInvoices, normalizeArabicNumerals, normalizeArabic, formatKuwaitiDateOnly, formatKuwaitiTimeOnly, resolveInvoiceDisplayDate, getInvoiceSortTimestamp, coerceDateValue, getKuwaitDateInputValue, getKuwaitDayRange, formatDeliveryDateDisplay, formatDeliveryTimeDisplay, getArabicWeekdayAndDate } from '../lib/utils';
import { db } from '../firebase';
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import React, { useState, useEffect, useMemo } from "react";
import { DateField } from './ui/DateField';
import {
  ArrowRight,
  FileText,
  Search,
  RefreshCw,
  Printer,
  Trash2,
  Edit2,
  ChevronDown,
  ChevronUp,
  Package,
  User,
  CreditCard,
  Clock,
  CheckCircle2,
  X,
  TrendingUp,
  Plus,
  MessageSquare,
  Users,
  Dices,
  XCircle,
  AlertCircle,
  AlertTriangle,
  ClipboardList,
  Puzzle,
  ShoppingBag,
  Truck,
  MapPin,
} from "lucide-react";
import { AppState, Invoice } from "../types";
import { DEFAULT_GLOBAL_LOGO } from "../constants";
import { COMMERCIAL_REGISTRATION_NUMBER, LEGAL_TRADE_NAME_AR } from "../lib/legalIdentity";
import { cn } from "../lib/utils";
import { motion, AnimatePresence } from "motion/react";
import ConfirmModal from "./ui/ConfirmModal";
import { toast } from "sonner";
import { recalculateStateBalances, getSupplierSettlementForState } from "../lib/business-logic";
import {
  isPaidStatus,
  isPendingStatus,
  isFailedStatus,
  isCancelledStatus,
} from "../lib/status-utils";
import { mergedInvoiceIsDeleted, isHiddenAsDeleted, isInvoicePaid } from "../lib/invoiceDeletion";
import {
  computeInvoiceTotal,
  computeInvoiceCost,
  computeInvoiceProfit,
  computeInvoiceAddonsTotal,
  computeInvoiceItemBasePrice,
  computeInvoiceItemTotal,
  computeInvoiceSubtotal,
  computeAddonQuantity,
  computeAddonRevenue,
  getInvoiceItemAddons,
} from "../lib/invoice-calculations";
import OrderPage from "./OrderPage";
import { arLabel } from '../lib/arabicLabels';
import { DnaEmpty, DnaCountUp, DnaSpark } from "./dna/DnaKit";
import { useRowWindow } from "../lib/useRowWindow";
import { DuoBookPane, DuoStandBoard, useDuoPosture, useKeepPlace, type StandDelivery } from "./InvoiceDuo";
import { ReportsInsights } from "./ReportsInsights";
import { NATIVE_ORDER_LINK_KEY } from "../native/nativeData";
import { isCountedSale, saleDayKey, saleDayLabel, saleNumber, saleOrderId, saleSource, saleStatus, type SaleFilter } from "../lib/sales";
import "./sales.css";
import { openWhatsApp, printHtmlDocument } from "../lib/nativeExternal";

const getInvoiceAddress = (inv: any, customerObj?: any): string => {
  if (inv.fullAddress) return inv.fullAddress;
  if (inv.deliveryAddressSnapshot?.fullAddress) return inv.deliveryAddressSnapshot.fullAddress;
  
  const addr = inv.address || customerObj?.address || customerObj?.detailedAddress;
  if (addr && addr !== "غير محدد") {
    if (typeof addr === "object") {
      const parts = [
        addr.region || addr.area || "",
        addr.block ? `قطعة ${addr.block}` : "",
        addr.street ? `شارع ${addr.street}` : "",
        addr.jaddah || addr.avenue ? `جادة ${addr.jaddah || addr.avenue}` : "",
        addr.building || addr.house ? `منزل/قسيمة ${addr.building || addr.house}` : "",
        addr.floor ? `دور ${addr.floor}` : "",
        addr.apartment ? `شقة ${addr.apartment}` : ""
      ];
      return parts.filter(Boolean).join(" - ");
    }
    return String(addr);
  }
  return "";
};

const getSupplierDeliverySettlementAmountForReport = (inv: any, supplierId: string, data: AppState): number => {
  const info = inv?.deliveryInfo || {};
  const target = info.settlementTarget || inv?.deliverySettlementTarget;
  const value = Number(info.cost ?? inv?.deliveryCost ?? info.finalPrice ?? inv?.deliveryFee ?? 0) || 0;
  if (value <= 0) return 0;
  const supplier = (data?.suppliers || []).find((s: any) => String(s.id) === String(supplierId));
  if (!supplier) return 0;
  const isDeliveryCompany = (supplier as any).supplierType === 'delivery';
  const isFoodSupplierDelivering = !isDeliveryCompany && (supplier as any).deliverySettlement === 'supplier';
  if (!isDeliveryCompany && !isFoodSupplierDelivering) return 0;
  const invoiceHasSupplierProduct = (inv?.items || []).some((item: any) => {
    const product = (data?.products || []).find((p: any) => String(p.id) === String(item.productId));
    return String(product?.supplierId || '') === String(supplierId);
  });
  const explicitSupplierId = String(info.settlementSupplierId || inv?.deliverySettlementSupplierId || '');
  const supplierName = String(supplier?.name || '').trim();
  const explicitName = String(info.settlementSupplierName || info.company || inv?.deliveryCompany || '').trim();
  const matchesSupplier = explicitSupplierId === String(supplierId)
    || (!!supplierName && explicitName === supplierName);
  const hasNoExplicitSettlement = !target && !explicitSupplierId && !explicitName;
  if (isDeliveryCompany) {
    if (target && target !== 'delivery_company') return 0;
    return matchesSupplier ? Math.round(value * 1000) / 1000 : 0;
  }
  if (isFoodSupplierDelivering) {
    if (target && target !== 'supplier') return 0;
    return (matchesSupplier || (hasNoExplicitSettlement && invoiceHasSupplierProduct)) ? Math.round(value * 1000) / 1000 : 0;
  }
  return 0;
};


type ReportsDeliveryType = "company" | "standard" | "free" | "special";

const REPORTS_DELIVERY_TYPE_OPTIONS: { id: ReportsDeliveryType; label: string; activeClass: string; badgeClass: string }[] = [
  { id: "company", label: "توصيل شركة", activeClass: "bg-blue-500 border-blue-500 text-slate-800 shadow-blue-100", badgeClass: "bg-blue-50 text-blue-600" },
  { id: "standard", label: "توصيل بربح", activeClass: "bg-emerald-500 border-emerald-500 text-white shadow-emerald-100", badgeClass: "bg-emerald-50 text-emerald-600" },
  { id: "free", label: "توصيل مجاني", activeClass: "bg-amber-500 border-amber-500 text-white shadow-amber-100", badgeClass: "bg-amber-50 text-amber-600" },
  { id: "special", label: "توصيل خاص", activeClass: "bg-purple-500 border-purple-500 text-white shadow-purple-100", badgeClass: "bg-purple-50 text-purple-600" },
];

interface ReportsPageProps {
  data: AppState;
  setData: React.Dispatch<React.SetStateAction<AppState>>;
  defaultTab?: "invoices" | "tax" | "pnl" | "orders";
  onEditInvoice?: (id: string) => void;
  deepLinkData?: {
    search?: string;
    fullId?: string;
    openInvoice?: boolean;
    exactId?: string;
    supplierId?: string;
    openModal?: boolean;
  };
  onClearDeepLink?: () => void;
  setCurrentPage?: (page: string) => void;
  setDeepLinkData?: (data: any) => void;
  isPartner?: boolean;
}

const ReportsPage: React.FC<ReportsPageProps> = React.memo(
  ({
    data,
    setData,
    defaultTab = "invoices",
    onEditInvoice,
    deepLinkData,
    onClearDeepLink,
    setCurrentPage,
    setDeepLinkData,
    isPartner = false,
  }) => {
    const baseUnifiedInvoices = useMemo(() => getUnifiedInvoices(data), [data]);
    const [liveLedgerInvoices, setLiveLedgerInvoices] = useState<any[]>([]);

    // The main cloud shard is the complete historical archive, while newly created
    // invoices are mirrored immediately to the lightweight `invoices` collection.
    // Read that collection only while this screen is open, then merge it locally for
    // display. Nothing here writes data or changes payment / notification behavior.
    useEffect(() => {
      const unsubscribe = onSnapshot(
        collection(db, "invoices"),
        (snapshot) => {
          const rows = snapshot.docs.map((invoiceDoc) => {
            const raw: any = invoiceDoc.data() || {};
            const rawDate = raw.date || raw.createdAt || raw.updatedAt || raw.updatedAtServer;
            let normalizedDate = rawDate;

            if (rawDate && typeof rawDate.toDate === "function") {
              normalizedDate = rawDate.toDate().toISOString();
            } else if (rawDate && typeof rawDate.seconds === "number") {
              normalizedDate = new Date(rawDate.seconds * 1000).toISOString();
            }

            return {
              ...raw,
              id: String(raw.id || raw.invoiceId || raw.invoiceNo || invoiceDoc.id),
              date: normalizedDate || new Date(0).toISOString(),
            };
          });
          setLiveLedgerInvoices(rows);
        },
        (error) => {
          // Keep the already loaded full archive visible if the direct mirror is
          // temporarily unavailable. This is deliberately display-only.
          console.warn("Invoice ledger live read failed:", error);
        },
      );

      return () => unsubscribe();
    }, []);

    const unifiedInvoices = useMemo(() => {
      const merged = new Map<string, any>();
      const withoutId: any[] = [];

      const recordTime = (item: any) => {
        const raw = item?.updatedAtServer || item?.updatedAt || item?.createdAt || item?.date;
        if (!raw) return 0;
        if (typeof raw?.toDate === "function") return raw.toDate().getTime();
        if (typeof raw?.seconds === "number") return raw.seconds * 1000;
        const parsed = new Date(raw).getTime();
        return Number.isFinite(parsed) ? parsed : 0;
      };

      const mergeInvoice = (incoming: any) => {
        if (!incoming) return;
        const id = String(incoming.id || incoming.invoiceId || incoming.invoiceNo || "").trim();
        if (!id) {
          withoutId.push(incoming);
          return;
        }

        const existing = merged.get(id);
        if (!existing) {
          merged.set(id, { ...incoming, id });
          return;
        }

        // Preserve the richer historical record, but let the freshest mirror fields
        // win so today's invoices and latest payment status appear immediately.
        const next = recordTime(incoming) >= recordTime(existing)
          ? { ...existing, ...incoming, id }
          : { ...incoming, ...existing, id };
        // A deletion wins over the copy it deleted: the mirror row was written at
        // creation with isDeleted: false and is newer than the archive row, so without
        // this the invoice reappears right after "تم حذف الفاتورة". It does not win over
        // a copy born after the deletion (a new invoice that reused the number).
        if (existing.isDeleted === true || incoming.isDeleted === true) {
          next.isDeleted = mergedInvoiceIsDeleted(existing, incoming);
        }
        merged.set(id, next);
      };

      baseUnifiedInvoices.forEach(mergeInvoice);
      liveLedgerInvoices.forEach(mergeInvoice);

      return [...merged.values(), ...withoutId];
    }, [baseUnifiedInvoices, liveLedgerInvoices]);

    const customersMap = useMemo(() => {
      const map = new Map<string, any>();
      (data?.customers || []).forEach((c) => {
        if (c && c.id) map.set(String(c.id), c);
      });
      return map;
    }, [data?.customers]);

    const productsMap = useMemo(() => {
      const map = new Map<string, any>();
      (data?.products || []).forEach((p) => {
        if (p && p.id) map.set(String(p.id), p);
      });
      return map;
    }, [data?.products]);

    // «تجهيز الطلبات» opens over the list, from a website order or from the website filter.
    const [preparing, setPreparing] = useState(defaultTab === "orders");
    const [source, setSource] = useState<SaleFilter>("all");
    const [search, setSearch] = useState("");

    const today = new Date();
    const startOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    )
      .toISOString()
      .split("T")[0];
    const [customDateRange, setCustomDateRange] = useState({
      start: startOfToday,
      end: startOfToday,
    });

    // ADMINFIX_REPORTS_READ_URL_ORDER_INVOICE
    useEffect(() => {
      const params = new URLSearchParams(window.location.search);

      let targetId =
        params.get("invoice") ||
        params.get("order") ||
        params.get("tracked_order") ||
        params.get("requested_order_id") ||
        params.get("order_id") ||
        "";

      if (!targetId) {
        try {
          const saved = sessionStorage.getItem("adminPushDeepLink");
          if (saved) {
            const parsed = JSON.parse(saved);
            targetId = parsed?.search || parsed?.fullId || "";
          }
        } catch {}
      }

      if (!targetId) return;

      setPreparing(false);
      setSearch(String(targetId));

      try {
        sessionStorage.removeItem("adminPushDeepLink");
        window.history.replaceState({}, "", "/");
      } catch {}
    }, []);

    // REPORTS_PAGE_DIRECT_URL_DEEPLINK
    useEffect(() => {
      const params = new URLSearchParams(window.location.search);

      let targetId =
        params.get("invoice") ||
        params.get("order") ||
        params.get("tracked_order") ||
        params.get("requested_order_id") ||
        params.get("order_id") ||
        "";

      if (!targetId) {
        try {
          const saved = sessionStorage.getItem("adminPushDeepLink");
          if (saved) {
            const parsed = JSON.parse(saved);
            targetId = parsed?.search || parsed?.fullId || "";
          }
        } catch {}
      }

      if (!targetId && !deepLinkData?.search) return;

      const finalSearch = String(targetId || deepLinkData?.search || "");

      setPreparing(false);
      setSearch(finalSearch);

      try {
        sessionStorage.removeItem("adminPushDeepLink");
        window.history.replaceState({}, "", "/");
      } catch {}

      if (typeof onClearDeepLink === "function") {
        setTimeout(() => onClearDeepLink(), 300);
      }
    }, [deepLinkData?.search]);

    // reportsPushDeepLinkHandled
    // Push/PWA click deep links open ReportsPage -> invoices tab -> full ID search.
    useEffect(() => {
      if (!deepLinkData?.search) return;

      const searchValue = String(deepLinkData.search || "");

      setPreparing(false);
      setSearch(searchValue);

      if (typeof onClearDeepLink === "function") {
        setTimeout(() => onClearDeepLink(), 300);
      }
    }, [deepLinkData?.search, (deepLinkData as any)?.tab]);

    const [deleteError, setDeleteError] = useState<string | null>(null);
    const [shakingId, setShakingId] = useState<string | null>(null);

    useEffect(() => {
      if (deepLinkData?.search) {
        setSearch(deepLinkData.search);
        setTimeout(() => {
          const input = document.getElementById(
            "search-input",
          ) as HTMLInputElement;
          if (input) input.focus();
        }, 100);
        if (onClearDeepLink) onClearDeepLink();
      }
    }, [deepLinkData, onClearDeepLink]);

    const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(
      null,
    );
    const [pendingDeepLinkedInvoiceId, setPendingDeepLinkedInvoiceId] = useState<string | null>(() =>
      deepLinkData?.openInvoice ? String(deepLinkData.fullId || deepLinkData.search || "").trim() || null : null,
    );
    const [invoiceToDelete, setInvoiceToDelete] = useState<string | null>(null);
    const [isDeletingInvoice, setIsDeletingInvoice] = useState(false);
    const [deliveryManagerInvoice, setDeliveryManagerInvoice] = useState<Invoice | null>(null);
    const [deliveryManagerType, setDeliveryManagerType] = useState<ReportsDeliveryType>("company");
    const [deliveryManagerSupplierId, setDeliveryManagerSupplierId] = useState("");
    const [timeFilter, setTimeFilter] = useState<
      "all" | "today" | "week" | "month" | "custom"
    >("all");
    const [startDate, setStartDate] = useState(
      new Date().toISOString().split("T")[0],
    );
    const [endDate, setEndDate] = useState(
      new Date().toISOString().split("T")[0],
    );
    const cancelledOrderInvoiceIds = useMemo(() => new Set(
      (data?.orders || [])
        .filter(
          (o) =>
            o.status === "cancelled" &&
            o.isConvertedToInvoice &&
            o.linkedInvoiceId,
        )
        .map((o) => o.linkedInvoiceId as string),
    ), [data?.orders]);
    const activeInvoices = useMemo(() => unifiedInvoices.filter(
      (inv) => !isHiddenAsDeleted(inv) && !cancelledOrderInvoiceIds.has(inv.id),
    ), [unifiedInvoices, cancelledOrderInvoiceIds]);

    useEffect(() => {
      if (!deepLinkData?.openInvoice) return;
      const target = String(deepLinkData.fullId || deepLinkData.search || "").trim();
      if (target) setPendingDeepLinkedInvoiceId(target);
    }, [deepLinkData?.openInvoice, deepLinkData?.fullId, deepLinkData?.search]);

    useEffect(() => {
      if (!pendingDeepLinkedInvoiceId) return;
      const invoice = activeInvoices.find((item) => String(item.id) === pendingDeepLinkedInvoiceId);
      if (!invoice) return;
      setPreparing(false);
      setSource("all");
      setTimeFilter("all");
      setSearch(pendingDeepLinkedInvoiceId);
      setExpandedInvoiceId(String(invoice.id));
      setPendingDeepLinkedInvoiceId(null);
    }, [activeInvoices, pendingDeepLinkedInvoiceId]);

    const minute = Math.floor(Date.now() / 60000);
    const matchedInvoices = useMemo(() => activeInvoices
      .filter((inv) => {
        const customer = customersMap.get(String(inv.customerId));
        const noteValue =
          inv.notes ||
          (inv as any).customerNotes ||
          (inv as any).instruction ||
          (inv as any).note ||
          (inv as any).comments;
        const noteStr =
          typeof noteValue === "string"
            ? noteValue
            : noteValue
              ? JSON.stringify(noteValue)
              : "";

        const productNames = (inv.items || [])
          .map((item: any) => {
            const p = productsMap.get(String(item.productId));
            return (p?.name || "").toLowerCase();
          })
          .join(" ");

        const normSearch = normalizeArabic(search);
        const matchesSearch =
          (inv.id || "").toLowerCase().includes(search.toLowerCase()) ||
          normalizeArabic(customer?.name || "").includes(normSearch) ||
          (customer?.phone || "").includes(search) ||
          normalizeArabic((inv as any).customerName || "")
            .includes(normSearch) ||
          ((inv as any).customerPhone || "").includes(search) ||
          normalizeArabic(productNames).includes(normSearch) ||
          normalizeArabic(noteStr).includes(normSearch);

        if (timeFilter === "all") return matchesSearch;
        const invDate = coerceDateValue(resolveInvoiceDisplayDate(inv));
        if (!invDate) return false;
        const invTime = invDate.getTime();
        const now = new Date();
        if (timeFilter === "today") {
          return matchesSearch && getKuwaitDateInputValue(invDate) === getKuwaitDateInputValue(now);
        }
        if (timeFilter === "week") {
          const weekAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
          return matchesSearch && invTime >= weekAgo;
        }
        if (timeFilter === "month") {
          const monthAgo = now.getTime() - 31 * 24 * 60 * 60 * 1000;
          return matchesSearch && invTime >= monthAgo;
        }
        if (timeFilter === "custom") {
          const startRange = getKuwaitDayRange(startDate);
          const endRange = getKuwaitDayRange(endDate);
          if (!startRange || !endRange) return false;
          return matchesSearch && invTime >= startRange.start && invTime <= endRange.end;
        }
        return matchesSearch;
      })
      .sort((a, b) => {
        const dateA = getInvoiceSortTimestamp(a);
        const dateB = getInvoiceSortTimestamp(b);
        if (dateB !== dateA) return dateB - dateA;
        return String(b.id || "").localeCompare(String(a.id || ""), "en", { numeric: true });
      }), [activeInvoices, customersMap, productsMap, search, timeFilter, startDate, endDate, minute]);
    const siteCount = useMemo(() => matchedInvoices.filter((inv) => saleSource(inv) === "site").length, [matchedInvoices]);
    const filteredInvoices = useMemo(
      () => (source === "all" ? matchedInvoices : matchedInvoices.filter((inv) => saleSource(inv) === source)),
      [matchedInvoices, source],
    );

    // Hundreds of rows at once held the screen for tens of seconds: draw a page, then the next as it is
    // reached. Counts, totals and charts above still read the whole filtered list.
    const rowWindow = useRowWindow(filteredInvoices.length, `${source}|${search}|${timeFilter}|${startDate}|${endDate}`);

    // Each invoice reports the payment actually matched against it by the central
    // settlement engine, instead of subtracting the supplier's lifetime payments from
    // the invoices of the selected period (which hid every unpaid invoice behind an
    // old surplus).
    const supplierFinancialRows = React.useMemo(() => {
      const activeInvoiceIds = new Set(activeInvoices.map((inv: any) => String(inv.id)));
      return (data?.suppliers || []).map((supplier: any) => {
        const settlement = getSupplierSettlementForState(supplier.id, data);
        const rows = settlement.invoices.filter((inv: any) => activeInvoiceIds.has(String(inv.refId)));
        const sum = (pick: (row: any) => number) => rows.reduce((acc: number, row: any) => acc + Number(pick(row) || 0), 0);
        const supplyDue = sum((row) => row.supplyDue);
        const deliveryDue = sum((row) => row.deliveryDue);
        const addonsDue = rows.reduce((acc: number, row: any) => acc + Number(row.entry?.addonsSupplyAmount || 0), 0);
        const paidToSupply = sum((row) => row.paidToSupply);
        const paidToDelivery = sum((row) => row.paidToDelivery);
        return {
          supplier,
          supplyDue,
          deliveryDue,
          addonsDue,
          totalDue: supplyDue + deliveryDue,
          paid: sum((row) => row.paid),
          balance: sum((row) => Math.max(0, row.remaining)),
          unappliedCredit: settlement.unappliedCredit,
          paidToSupply,
          paidToDelivery,
          remainingSupply: Math.max(0, supplyDue - paidToSupply),
          remainingDelivery: Math.max(0, deliveryDue - paidToDelivery),
        };
      }).filter((row: any) => row.totalDue > 0 || row.paid > 0 || row.balance > 0)
        .sort((a: any, b: any) => b.balance - a.balance || b.totalDue - a.totalDue);
    }, [data, activeInvoices]);

    const supplierReportTotals = React.useMemo(() => supplierFinancialRows.reduce((acc: any, row: any) => ({
      supplyDue: acc.supplyDue + row.supplyDue,
      deliveryDue: acc.deliveryDue + row.deliveryDue,
      totalDue: acc.totalDue + row.totalDue,
      paid: acc.paid + row.paid,
      balance: acc.balance + row.balance,
    }), { supplyDue: 0, deliveryDue: 0, totalDue: 0, paid: 0, balance: 0 }), [supplierFinancialRows]);

    const isDeliveryCompanyEntity = (supplier: any) => supplier?.supplierType === 'delivery';
    const isFoodSupplierDelivering = (supplier: any) => supplier?.supplierType !== 'delivery' && supplier?.deliverySettlement === 'supplier';
    const getEligibleDeliveryEntities = () => (data?.suppliers || []).filter((s: any) => isDeliveryCompanyEntity(s) || isFoodSupplierDelivering(s));
    const getDeliveryEntityLabel = (supplier: any) => isDeliveryCompanyEntity(supplier) ? 'شركة توصيل فقط' : 'مورد يوصل طلباته';
    const getDeliveryTypeMeta = (type?: string) => REPORTS_DELIVERY_TYPE_OPTIONS.find((x) => x.id === type) || REPORTS_DELIVERY_TYPE_OPTIONS[0];
    const getInvoiceDeliveryEntityName = (invoice: any) => {
      const explicitId = String(invoice?.deliveryInfo?.settlementSupplierId || invoice?.deliverySettlementSupplierId || '');
      const byId = explicitId ? (data?.suppliers || []).find((s: any) => String(s.id) === explicitId) : null;
      return String(byId?.name || invoice?.deliveryInfo?.settlementSupplierName || invoice?.deliveryInfo?.company || invoice?.deliveryCompany || '').trim();
    };
    const getInvoiceDeliveryCostValue = (invoice: any) => Number(invoice?.deliveryInfo?.cost ?? (invoice as any)?.deliveryCost ?? invoice?.deliveryInfo?.finalPrice ?? (invoice as any)?.deliveryFee ?? 0) || 0;
    const getInvoiceSupplierEntities = (invoice: any) => {
      const supplierIds = Array.from(new Set((invoice?.items || []).map((item: any) => {
        const product = (data?.products || []).find((p: any) => String(p.id) === String(item.productId));
        return String(product?.supplierId || '');
      }).filter(Boolean)));
      return supplierIds.map((id) => (data?.suppliers || []).find((s: any) => String(s.id) === String(id))).filter(Boolean);
    };
    const getDefaultDeliveryEntityId = (invoice: any) => {
      const eligible = getEligibleDeliveryEntities();
      const explicitId = String(invoice?.deliveryInfo?.settlementSupplierId || invoice?.deliverySettlementSupplierId || '');
      if (explicitId && eligible.some((s: any) => String(s.id) === explicitId)) return explicitId;
      const explicitName = String(invoice?.deliveryInfo?.settlementSupplierName || invoice?.deliveryInfo?.company || invoice?.deliveryCompany || '').trim();
      const byName = eligible.find((s: any) => explicitName && String(s.name || '').trim() === explicitName);
      if (byName) return String(byName.id || '');
      const invoiceSuppliers = getInvoiceSupplierEntities(invoice);
      const deliveringFoodSupplier = invoiceSuppliers.find((s: any) => isFoodSupplierDelivering(s));
      if (deliveringFoodSupplier) return String((deliveringFoodSupplier as any).id || '');
      const firstDeliveryCompany = eligible.find((s: any) => isDeliveryCompanyEntity(s));
      return firstDeliveryCompany ? String(firstDeliveryCompany.id || '') : '';
    };
    // كم دُفع فعلياً لجهة التوصيل مقابل هذه الفاتورة (من خلال محرك التسويات مع الموردين/شركات التوصيل).
    // نستخدمها لمنع تعديل جهة/طريقة التوصيل بعد أن تمت تسوية مستحق التوصيل حتى لا تختل الحسابات.
    const getInvoiceDeliveryPaidAmount = (invoice: any) => {
      const invoiceId = String(invoice?.id || '');
      if (!invoiceId) return 0;
      return (data?.suppliers || []).reduce((total: number, supplier: any) => {
        const settlement = getSupplierSettlementForState(supplier.id, data);
        const row = (settlement.invoices || []).find((r: any) => String(r.refId) === invoiceId);
        return total + Number(row?.paidToDelivery || 0);
      }, 0);
    };

    const openDeliveryManager = (invoice: Invoice) => {
      setDeliveryManagerInvoice(invoice);
      setDeliveryManagerType(((invoice as any).deliveryType || 'company') as ReportsDeliveryType);
      setDeliveryManagerSupplierId(getDefaultDeliveryEntityId(invoice));
    };
    const saveDeliveryManager = () => {
      if (!deliveryManagerInvoice) return;
      // حماية الحسابات: إذا تم دفع مستحق التوصيل لجهة التوصيل من الموردين، لا نسمح بالتعديل.
      if (getInvoiceDeliveryPaidAmount(deliveryManagerInvoice) > 0) {
        toast.error('لا يمكن تعديل إدارة التوصيل', {
          description: 'تم دفع مستحق التوصيل لجهة التوصيل من الموردين لهذه الفاتورة. التعديل مقفول حتى لا تختل الحسابات.',
        });
        setDeliveryManagerInvoice(null);
        return;
      }
      const selectedSupplier = (data?.suppliers || []).find((s: any) => String(s.id) === String(deliveryManagerSupplierId));
      const settlementTarget = selectedSupplier
        ? (isDeliveryCompanyEntity(selectedSupplier) ? 'delivery_company' : 'supplier')
        : ((deliveryManagerInvoice as any).deliveryInfo?.settlementTarget || (deliveryManagerInvoice as any).deliverySettlementTarget || 'delivery_company');
      const settlementName = selectedSupplier?.name || (deliveryManagerInvoice as any).deliveryInfo?.company || '';
      // ختم وقت التحديث حتى تفوز النسخة المعدّلة على النسخة القديمة القادمة من مرآة
      // مجموعة "invoices" أثناء الدمج، وإلا سيظهر التعديل ثم يُلغى عند إعادة الفتح.
      const editStamp = new Date().toISOString();
      setData((prev) => {
        const apply = (inv: any) => {
          const currentInfo = inv.deliveryInfo || {};
          return {
            ...inv,
            deliveryType: deliveryManagerType,
            deliveryInfo: {
              ...currentInfo,
              company: settlementName,
              settlementTarget,
              settlementSupplierId: deliveryManagerSupplierId,
              settlementSupplierName: settlementName,
            },
            deliverySettlementTarget: settlementTarget,
            deliverySettlementSupplierId: deliveryManagerSupplierId,
            updatedAt: editStamp,
            updatedAtServer: editStamp,
          };
        };
        return {
          ...prev,
          invoices: (prev.invoices || []).map((inv: any) => String(inv.id) === String(deliveryManagerInvoice.id) ? apply(inv) : inv),
          orders: (prev.orders || []).map((order: any) => (
            String(order.id) === String(deliveryManagerInvoice.id) || String(order.linkedInvoiceId || '') === String(deliveryManagerInvoice.id)
          ) ? apply(order) : order),
        } as any;
      });
      // مزامنة مرآة السجل المعروضة محلياً فوراً حتى لا تُلغي التعديل عند إعادة الفتح.
      setLiveLedgerInvoices((prevRows) =>
        (prevRows || []).map((row: any) =>
          String(row.id) === String(deliveryManagerInvoice.id)
            ? {
                ...row,
                deliveryType: deliveryManagerType,
                deliveryInfo: {
                  ...(row.deliveryInfo || {}),
                  company: settlementName,
                  settlementTarget,
                  settlementSupplierId: deliveryManagerSupplierId,
                  settlementSupplierName: settlementName,
                },
                deliverySettlementTarget: settlementTarget,
                deliverySettlementSupplierId: deliveryManagerSupplierId,
                updatedAt: editStamp,
                updatedAtServer: editStamp,
              }
            : row,
        ),
      );
      toast.success('تم تحديث إدارة التوصيل', { description: 'تم تعديل طريقة التوصيل وجهتها داخليًا فقط دون تغيير إجمالي الفاتورة المدفوع.' });
      setDeliveryManagerInvoice(null);
    };

    const handleDeleteInvoice = async (id: string) => {
      if (isDeletingInvoice) return;
      if (id.startsWith("ORD-")) {
        import("sonner").then((m) =>
          m.toast.error(
            "طلبات الموقع ما تنحذف من هنا. عدّلها من «تجهيز الطلب».",
          ),
        );
        return;
      }
      const invoiceToDeleteObj = unifiedInvoices.find(
        (inv) => inv.id === id,
      );
      if (!invoiceToDeleteObj) return;

      if (isInvoicePaid(invoiceToDeleteObj)) {
        import("sonner").then((m) =>
          m.toast.error(
            "هذه الفاتورة مدفوعة ولا يمكن حذفها نهائياً! 🚫",
          ),
        );
        return;
      }

      const deletedAt = new Date().toISOString();
      setIsDeletingInvoice(true);
      try {
        // The archive is saved separately with a debounce. Write the tombstone first:
        // it also covers invoices that exist only in the live mirror or whose archive
        // has not loaded yet. Never claim success before Firestore confirms the write.
        await setDoc(
          doc(db, "invoices", String(id)),
          { id: String(id), isDeleted: true, deletedAt, updatedAt: deletedAt, updatedAtServer: serverTimestamp() },
          { merge: true },
        );
        setData((prev) => {
          // Pressing delete again must not return the items to stock a second time.
          const alreadyDeleted = (prev?.invoices || []).some(
            (inv) => inv.id === id && (inv as any).isDeleted === true,
          );
          if (alreadyDeleted) return prev;
          const updatedInvoices = (prev?.invoices || []).map((inv) =>
            inv.id === id
              ? ({ ...inv, isDeleted: true, deletedAt, updatedAt: deletedAt } as any)
              : inv,
          );
          const updatedProducts = (prev?.products || []).map((p) => {
            const item = (invoiceToDeleteObj.items || []).find(
              (it) => it.productId === p.id,
            );
            if (item) {
              return { ...p, stock: (p.stock || 0) + item.quantity };
            }
            return p;
          });
          const nextState = {
            ...prev,
            invoices: updatedInvoices,
            products: updatedProducts,
          };
          return recalculateStateBalances(nextState);
        });
        // The ledger also reads the lightweight `invoices` mirror, which still says the
        // invoice is live. Hide it there now and record the deletion in the mirror so
        // it stays hidden on every device and after reopening.
        setLiveLedgerInvoices((prevRows) =>
          (prevRows || []).map((row: any) =>
            String(row.id) === String(id)
              ? { ...row, isDeleted: true, deletedAt, updatedAt: deletedAt }
              : row,
          ),
        );
        toast.info("تم حذف الفاتورة", {
          description: `تم إخفاء الفاتورة #${id} واستعادة المخزون وتحديث الحسابات بنجاح.`,
          position: "bottom-right",
        });
        setInvoiceToDelete(null);
      } catch (error) {
        console.error("Invoice deletion failed:", error);
        toast.error("تعذر حذف الفاتورة. حاول مرة أخرى.");
      } finally {
        setIsDeletingInvoice(false);
      }
    };

    const handlePrint = (invoice: Invoice) => {
      import("../lib/printUtils").then(({ generateInvoiceHTML }) => {
        printHtmlDocument(generateInvoiceHTML(invoice, data));
      });
    };

    const handleEditInvoice = (invoice: Invoice) => {
      if (invoice.id.startsWith("ORD-")) {
        import("sonner").then((m) =>
          m.toast.error(
            "طلبات الموقع ما تتعدل من هنا. عدّلها من «تجهيز الطلب».",
          ),
        );
        return;
      }
      if (isPaidStatus(invoice.paymentStatus)) {
        import("sonner").then((m) =>
          m.toast.error(
            "هذه الفاتورة مدفوعة ولا يمكن تعديل بياناتها! 🚫",
          ),
        );
        return;
      }
      if (onEditInvoice) {
        onEditInvoice(invoice.id);
      } else {
        alert("ميزة تعديل الفاتورة ستكون متوفرة من خلال الصفحة الرئيسية.");
      }
    };


    const handleManageDelivery = (invoice: Invoice) => {
      // إذا تمت تسوية مستحق التوصيل مع الموردين، نقفل التعديل حفاظاً على دقة الحسابات.
      if (getInvoiceDeliveryPaidAmount(invoice) > 0) {
        import("sonner").then((m) =>
          m.toast.error(
            "تم دفع مستحق التوصيل لجهة التوصيل من الموردين، لا يمكن تعديل إدارة التوصيل لهذه الفاتورة حتى لا تختل الحسابات. 🔒",
          ),
        );
        return;
      }
      openDeliveryManager(invoice);
    };

    const handleTogglePaymentStatus = (
      invoiceId: string,
      currentStatus: string | undefined,
    ) => {
      setData((prev) => {
        const newStatus = currentStatus === "paid" ? "pending" : "paid";
        const newInvoices = prev.invoices.map((inv) =>
          inv.id === invoiceId
            ? {
                ...inv,
                paymentStatus: newStatus as any,
                status: newStatus === "paid" ? "مدفوعة" : "بانتظار الدفع",
              }
            : inv,
        );
        const newOrders = (prev.orders || []).map((order) =>
          order.linkedInvoiceId === invoiceId || order.id === invoiceId
            ? {
                ...order,
                status:
                  newStatus === "paid"
                    ? "تم الدفع بنجاح"
                    : "بانتظار الدفع",
                paymentStatus: newStatus as any,
              }
            : order,
        );
        const newState = { ...prev, invoices: newInvoices, orders: newOrders };
        return recalculateStateBalances(newState as AppState);
      });
      toast.success(
        currentStatus === "paid"
          ? "تم تغيير حالة الدفع إلى معلق"
          : "تمت عملية الدفع بنجاح 💸",
      );
    };

    const handleRegeneratePayment = async (invoice: Invoice) => {
      const customer = customersMap.get(String(invoice.customerId));
      const invoiceId = invoice.id;
      const loadingToast = toast.loading("نجهز رابط دفع جديد...");
      try {
        const response = await fetch("/api/create-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: Number(Number(invoice.totalAmount).toFixed(3)),
            isAdmin: true,
            customerName: customer?.name || "Customer",
            customerEmail: customer?.email || "no-email@example.com",
            customerMobile: customer?.phone || "+96500000000",
            orderId: invoiceId,
            description: `Invoice ${invoiceId} (Regenerated)`,
            returnUrl: `https://alturathkw.shop/api/payment-return/${invoiceId}`,
            cancelUrl: `https://alturathkw.shop/api/payment-return/${invoiceId}`,
            notificationUrl: `https://admin.alturathkw.shop/api/webhook/upayments`,
          }),
        });
        const paymentData = await response.json();
        if (response.ok) {
          const createdLink =
            paymentData.paymentLink ||
            paymentData.payment_url ||
            paymentData.paymentURL ||
            paymentData.paymentUrl ||
            paymentData.url ||
            paymentData.link ||
            paymentData.data?.paymentLink ||
            paymentData.data?.payment_url ||
            paymentData.data?.paymentURL ||
            paymentData.data?.paymentUrl ||
            paymentData.data?.url ||
            paymentData.data?.link ||
            (typeof paymentData.data === "string" && /^https?:\/\//i.test(paymentData.data) ? paymentData.data : "") ||
            "";
          const createdPaymentId =
            paymentData.paymentId ||
            paymentData.payment_id ||
            paymentData.session_id ||
            paymentData.id ||
            paymentData.transaction_id ||
            paymentData.transactionId ||
            paymentData.data?.paymentId ||
            paymentData.data?.payment_id ||
            paymentData.data?.session_id ||
            paymentData.data?.id ||
            paymentData.data?.transaction_id ||
            paymentData.data?.transactionId ||
            paymentData.data?.transaction?.payment_id ||
            "";
          const createdTrackId =
            paymentData.paymentTrackId ||
            paymentData.trackId ||
            paymentData.track_id ||
            paymentData.data?.paymentTrackId ||
            paymentData.data?.trackId ||
            paymentData.data?.track_id ||
            paymentData.data?.transaction?.track_id ||
            "";
          const createdGatewayOrderId =
            paymentData.gatewayOrderId ||
            paymentData.gateway_order_id ||
            paymentData.data?.gatewayOrderId ||
            paymentData.data?.gateway_order_id ||
            paymentData.data?.order_id ||
            paymentData.data?.transaction?.order_id ||
            "";
          if (createdLink) {
            setData((prev) => {
              const newInvoices = (prev?.invoices || []).map((inv) =>
                inv.id === invoiceId
                  ? {
                      ...inv,
                      paymentLink: createdLink,
                      paymentId: createdPaymentId || createdTrackId,
                      payment_id: createdPaymentId || createdTrackId,
                      paymentTrackId: createdTrackId || createdPaymentId,
                      trackId: createdTrackId || createdPaymentId,
                      track_id: createdTrackId || createdPaymentId,
                      gatewayOrderId: createdGatewayOrderId,
                      gateway_order_id: createdGatewayOrderId,
                      paymentStatus: "pending",
                      status: "بانتظار الدفع",
                    }
                  : inv,
              );
              const newOrders = (prev?.orders || []).map((o) =>
                o.linkedInvoiceId === invoiceId || o.id === invoiceId
                  ? {
                      ...o,
                      paymentLink: createdLink,
                      paymentId: createdPaymentId || createdTrackId,
                      payment_id: createdPaymentId || createdTrackId,
                      paymentTrackId: createdTrackId || createdPaymentId,
                      trackId: createdTrackId || createdPaymentId,
                      track_id: createdTrackId || createdPaymentId,
                      gatewayOrderId: createdGatewayOrderId,
                      gateway_order_id: createdGatewayOrderId,
                      paymentStatus: "pending",
                      status: "بانتظار الدفع",
                    }
                  : o,
              );
              return { ...prev, invoices: newInvoices, orders: newOrders };
            });
            toast.dismiss(loadingToast);
            toast.success("تم إنشاء رابط الدفع الجديد بنجاح!");
            setTimeout(() => {
              const waLink = getWhatsAppLink({
                ...invoice,
                paymentLink: createdLink,
                paymentId: createdPaymentId || createdTrackId,
                payment_id: createdPaymentId || createdTrackId,
                paymentTrackId: createdTrackId || createdPaymentId,
                trackId: createdTrackId || createdPaymentId,
                track_id: createdTrackId || createdPaymentId,
                gatewayOrderId: createdGatewayOrderId,
                gateway_order_id: createdGatewayOrderId,
              });
              if (waLink && waLink !== "#")
                openWhatsApp(waLink, "noopener,noreferrer");
            }, 500);
          } else {
            toast.dismiss(loadingToast);
            toast.error("ما وصلنا الرابط من الرد");
          }
        } else {
          toast.dismiss(loadingToast);
          toast.error("خطأ: " + (paymentData.message || "ما قدرنا ننشئ الرابط"));
        }
      } catch (error) {
        console.error("Regenerate Error:", error);
        toast.dismiss(loadingToast);
        toast.error("الاتصال بخادم الدفع تعطل");
      }
    };

    const getWhatsAppLink = (invoice: Invoice) => {
      const customer = customersMap.get(String(invoice.customerId));
      const order = (data?.orders || []).find(
        (o) =>
          o.linkedInvoiceId === invoice.id ||
          o.id === (invoice as any).linkedOrderId,
      );

      let phone =
        customer?.phone ||
        (order as any)?.customerPhone ||
        (invoice as any).customerPhone ||
        (invoice as any).phone ||
        "";
      let cleanPhone = phone.replace(/[^0-9]/g, "");
      if (cleanPhone.length === 8) {
        cleanPhone = "965" + cleanPhone;
      }

      if (!cleanPhone) {
        return "#";
      }

      let productsSubtotal = 0;
      let addonsSubtotal = 0;

      const items = (invoice?.items || [])
        .map((item) => {
          const p = (data?.products || []).find(
            (prod) => prod.id === item.productId,
          );
          const price = computeInvoiceItemBasePrice(item, data?.products || []);
          const itemProductTotal = price * (item.quantity || 1);
          productsSubtotal += itemProductTotal;

          let addonsLines: string[] = [];
          const itemAddons = getInvoiceItemAddons(item);
          if (itemAddons.length > 0) {
            itemAddons.forEach((addon: any) => {
              if (addon.selected === false || addon.isSelected === false || addon.enabled === false) return;
              const addonQty = computeAddonQuantity(addon, item);
              if (addonQty > 0) {
                const userQty = addon.quantity !== undefined ? Number(addon.quantity) : (addon.qty !== undefined ? Number(addon.qty) : 1);
                const aTotal = computeAddonRevenue(addon, item, data?.products || []);
                addonsSubtotal += aTotal;
                addonsLines.push(
                  `   - ${addon.name}${userQty > 1 ? ` x ${userQty}` : ""}: ${aTotal > 0 ? `${aTotal.toFixed(3)} د.ك` : "مجاناً"}`,
                );
              }
            });
          }

          return `${p?.name || item.name || item.productName || "منتج غير معروف"}\n   الكمية: ${item.quantity || 1}\n   السعر الفردي: ${price.toFixed(3)} د.ك\n   إجمالي المنتج: ${itemProductTotal.toFixed(3)} د.ك${addonsLines.length > 0 ? "\n\n   الإضافات:\n" + addonsLines.join("\n") : ""}`;
        })
        .join("\n");

      let total = Number((invoice as any).totalAmount || (invoice as any).total || 0);
      try { total = computeInvoiceTotal(invoice, data?.products || []); } catch {}
      const paymentLink =
        invoice.paymentLink ||
        (invoice as any).paymentUrl ||
        (invoice as any).payment_url ||
        (invoice as any).url ||
        (invoice as any).link ||
        (invoice as any).splitLink ||
        (invoice as any).split_link ||
        (invoice as any).split_url;

      const isPaidNow =
        isPaidStatus(invoice.paymentStatus) &&
        !(
          String(invoice.status).includes("تجميع القطية") ||
          invoice.status === "split_pending"
        );
      const invoiceEmoji = "\u2728";
      const linkEmoji = "\u2705";
      const trackingUrl = `https://alturathkw.shop/track?tracked_order=${encodeURIComponent(String(invoice.id))}`;
      const paymentSection =
        paymentLink && paymentLink.trim() !== "" && !isPaidNow
          ? `
${linkEmoji} رابط الدفع:
${paymentLink}
`
          : "";

      const promoCodeName = invoice.appliedPromoCodeName;
      const discount = Number(invoice.discount) || 0;
      const promoLine =
        discount > 0
          ? `الخصم${promoCodeName ? ` (${promoCodeName})` : ""}: ${Number(discount).toFixed(3)} د.ك
`
          : "";

      const addressText =
        invoice.address && invoice.address !== "غير محدد"
          ? `${typeof invoice.address === "object" ? [
              invoice.address.region || "",
              invoice.address.block ? `قطعة ${invoice.address.block}` : "",
              invoice.address.street ? `شارع ${invoice.address.street}` : "",
              invoice.address.building ? `منزل ${invoice.address.building}` : "",
            ].filter(Boolean).join(" - ") : invoice.address}`
          : invoice.deliveryInfo?.zoneName || "غير محدد";

      const customerName = customer?.name || "عميلنا العزيز";
      const message = `${invoiceEmoji} فاتورة طلبكم من مطبخ التراث الكويتي

مرحباً ${customerName}،
تم تجهيز فاتورتكم للطلب رقم: ${invoice.id}

الإجمالي المستحق: ${Number(total).toFixed(3)} د.ك

لتتبع الطلب:
${trackingUrl}
${paymentSection}
شكراً لثقتكم
الاسم التجاري: ${LEGAL_TRADE_NAME_AR}
رقم السجل التجاري: ${COMMERCIAL_REGISTRATION_NUMBER}
Alturath.kw`;

      let finalMessage = message;
      if (
        (invoice as any).splitType === "traditional" &&
        Array.isArray((invoice as any).splitPayments)
      ) {
        const splitText =
          `\n\n*المشاركين بالقطية:*\n` +
          (invoice as any).splitPayments
            .map(
              (sp: any) =>
                `- ${sp.name || "مشارك"} (${sp.phone || "بدون رقم"}) - ${Number(sp.amount || 0).toFixed(3)} د.ك`,
            )
            .join("\n");
        finalMessage = message.replace(
          "شكراً لثقتكم",
          splitText + "\n\nشكراً لتعاملكم",
        );
      } else if (
        (invoice as any).splitType === "roulette" &&
        Array.isArray((invoice as any).splitParticipants)
      ) {
        const participants = (invoice as any).splitParticipants
          .map((p: any) =>
            typeof p === "object"
              ? `${p.name || ""} ${p.phone ? `(${p.phone})` : ""}`.trim()
              : p,
          )
          .join("، ");
        const splitText = `\n\n*الروليت*\nالمشاركون: ${participants}\n*بطل الليلة اللي دفعها:* ${(invoice as any).rouletteLoser || "غير معروف"}`;
        finalMessage = message.replace(
          "شكراً لثقتكم",
          splitText + "\n\nشكراً لتعاملكم",
        );
      }

      const sanitizeWhatsAppText = (text: string) =>
        String(text || "").replace(/[\u{1F000}-\u{1FAFF}]/gu, "").replace(/\uFFFD/g, "");
      return `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(sanitizeWhatsAppText(finalMessage))}`;
    };

    const saleTotal = (inv: any): string => {
      try { return computeInvoiceTotal(inv, data.products || []).toFixed(3); }
      catch { return Number(inv.totalAmount || inv.total || 0).toFixed(3); }
    };
    const customerNameOf = (inv: any) =>
      customersMap.get(String(inv.customerId))?.name || inv.customerName || (inv.customerId ? `عميل #${String(inv.customerId).slice(-4)}` : "عميل عام (غير مسجل)");
    const deliveryWhen = (inv: any): string => {
      const { weekday, date } = getArabicWeekdayAndDate(inv.deliveryDate || inv.invoiceDateKey);
      return [weekday, date, formatDeliveryTimeDisplay(inv.deliveryTime)].filter(Boolean).join(" · ");
    };

    // The website order's own page: supplier, delivery and turning it into an invoice.
    const prepareOrder = (orderId?: string) => {
      try {
        if (orderId) sessionStorage.setItem(NATIVE_ORDER_LINK_KEY, JSON.stringify({ id: orderId, at: Date.now() }));
      } catch {}
      setPreparing(true);
    };

    const sendToCustomer = (inv: any) => {
      const paymentLink = inv.paymentLink || inv.paymentUrl || inv.payment_url || inv.url || inv.link || inv.splitLink || inv.split_link || inv.split_url;
      const isPaidNow = isPaidStatus(inv.paymentStatus) || isPaidStatus(inv.status);
      if ((!paymentLink || paymentLink.trim() === "") && !isPaidNow && !isCancelledStatus(inv.status as string)) {
        handleRegeneratePayment(inv);
        return;
      }
      const waLink = getWhatsAppLink(inv);
      if (waLink && waLink !== "#") openWhatsApp(waLink, "noopener,noreferrer");
      else toast.error("ما نقدر نفتح واتساب لأن رقم العميل مو موجود");
    };

    const renderActions = (inv: any) => {
      const orderId = saleOrderId(inv);
      const canPrepare = Boolean(orderId) && (data?.orders || []).some((o: any) => String(o?.id) === orderId);
      const canChange = !isPartner && !isPaidStatus(inv.paymentStatus) && !inv.id.startsWith("ORD");
      return (
        <div className="sale-actions">
          {canPrepare && (
            <button type="button" className="is-main" onClick={() => prepareOrder(orderId)}><Package size={17} /> تجهيز الطلب</button>
          )}
          <button type="button" onClick={() => sendToCustomer(inv)} title="إرسال الفاتورة عبر واتساب"><MessageSquare size={17} /> واتساب</button>
          <button type="button" onClick={() => handlePrint(inv)}><Printer size={17} /> طباعة</button>
          {!isPartner && onEditInvoice && (
            <button type="button" onClick={() => handleManageDelivery(inv)} title="إدارة التوصيل والمستحقات"><Truck size={17} /> التوصيل</button>
          )}
          {canChange && <button type="button" onClick={() => handleEditInvoice(inv)}><Edit2 size={17} /> تعديل</button>}
          {canChange && <button type="button" className="is-risk" onClick={() => setInvoiceToDelete(inv.id)}><Trash2 size={17} /> حذف</button>}
        </div>
      );
    };

    const renderDetail = (inv: any) => {
      const customer = customersMap.get(String(inv.customerId));
      const phone = customer?.phone || inv.customerPhone;
      const address = getInvoiceAddress(inv, customer);
      const products = data?.products || [];
      const items: any[] = Array.isArray(inv.items) ? inv.items : [];
      const isOn = (a: any) => !(a.selected === false || a.isSelected === false || a.enabled === false);
      let productsSum = 0;
      let addonsSum = 0;
      items.forEach((item) => {
        productsSum += computeInvoiceItemBasePrice(item, products) * (item.quantity || 1);
        getInvoiceItemAddons(item).forEach((a: any) => {
          if (isOn(a) && a.checked !== false) addonsSum += computeAddonRevenue(a, item, products);
        });
      });
      const deliveryCost = getInvoiceDeliveryCostValue(inv);
      const issued = resolveInvoiceDisplayDate(inv);
      const facts: [string, React.ReactNode][] = [
        ["الهاتف", phone && <span className="num" dir="ltr">{phone}</span>],
        ["العنوان", address],
        ["التوصيل", deliveryWhen(inv)],
        ["طريقته", [getDeliveryTypeMeta(inv.deliveryType).label, getInvoiceDeliveryEntityName(inv)].filter(Boolean).join(" · ")],
        ["الدفع", arLabel(inv.paymentMethod)],
        ["الإصدار", [formatKuwaitiDateOnly(issued), formatKuwaitiTimeOnly(issued)].filter(Boolean).join(" · ")],
        ["الرقم", <span className="num" dir="ltr">{inv.id}</span>],
      ];
      const participants: any[] = Array.isArray(inv.splitParticipants) ? inv.splitParticipants : [];
      return (
        <div className="sale-detail">
          <dl className="sale-facts">
            {facts.filter(([, value]) => Boolean(value)).map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
            {participants.length > 0 && (
              <div>
                <dt>المشاركون</dt>
                <dd>{participants.map((p) => (typeof p === "object" ? `${p.name || "مجهول"}${p.phone ? ` (${p.phone})` : ""}` : p)).join("، ")}</dd>
              </div>
            )}
          </dl>
          <div>
            <h4>المنتجات</h4>
            <ul className="sale-items">
              {items.map((item, idx) => {
                const product = products.find((p) => p.id === item.productId);
                const price = Number(computeInvoiceItemBasePrice(item, products));
                const qty = item.quantity || 1;
                const supplier = product?.supplierId && (data.suppliers || []).find((x) => x.id === product.supplierId)?.name;
                return (
                  <li key={idx}>
                    <div className="sale-line">
                      <span>{product?.name || item.name || item.productName || "منتج غير معروف"}</span>
                      <span className="num">{(price * qty).toFixed(3)}</span>
                    </div>
                    <small><span className="num">{qty} × {price.toFixed(3)}</span>{supplier ? ` · ${supplier}` : ""}</small>
                    {item.itemNotes && <em>{item.itemNotes}</em>}
                    {(Array.isArray(item.addons) ? item.addons : []).map((a: any, i: number) => {
                      if (!isOn(a) || computeAddonQuantity(a, item) === 0) return null;
                      const userQty = Number(a.quantity ?? a.qty ?? 1);
                      const total = computeAddonRevenue(a, item, products);
                      return (
                        <div key={i} className="sale-line is-sub">
                          <span>{a.name}{userQty > 1 ? ` × ${userQty}` : ""}</span>
                          <span className="num">{total > 0 ? `+${total.toFixed(3)}` : "مجاني"}</span>
                        </div>
                      );
                    })}
                  </li>
                );
              })}
            </ul>
            <div className="sale-total">
              {(addonsSum > 0 || deliveryCost > 0 || (inv.discount || 0) > 0) && (
                <div className="sale-line is-sub"><span>المنتجات</span><span className="num">{productsSum.toFixed(3)}</span></div>
              )}
              {addonsSum > 0 && <div className="sale-line is-sub"><span>الإضافات</span><span className="num">{addonsSum.toFixed(3)}</span></div>}
              {(inv.discount || 0) > 0 && (
                <div className="sale-line is-sub"><span>الخصم{inv.appliedPromoCodeName ? ` (${inv.appliedPromoCodeName})` : ""}</span><span className="num" dir="ltr">-{Number(inv.discount).toFixed(3)}</span></div>
              )}
              {deliveryCost > 0 && <div className="sale-line is-sub"><span>تكلفة التوصيل</span><span className="num">{deliveryCost.toFixed(3)}</span></div>}
              <div className="sale-line"><span>الإجمالي</span><span className="num">{saleTotal(inv)} د.ك</span></div>
            </div>
          </div>
          {renderActions(inv)}
        </div>
      );
    };

    const { book, stand } = useDuoPosture();
    const [standDismissed, setStandDismissed] = useState(false);
    useEffect(() => { if (!stand) setStandDismissed(false); }, [stand]);
    useKeepPlace(!preparing, expandedInvoiceId);
    const selectedInvoice = expandedInvoiceId ? filteredInvoices.find((inv) => inv.id === expandedInvoiceId) : undefined;
    const closeSelected = React.useCallback(() => setExpandedInvoiceId(null), []);
    // The standing board: today's deliveries only, plus the chosen invoice if it is another day's.
    const standDeliveries = (): StandDelivery[] => {
      const todayKey = getKuwaitDateInputValue(new Date());
      const dueToday = (inv: any) => {
        const raw = String(inv.deliveryDate || "");
        const day = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : raw && coerceDateValue(raw) ? getKuwaitDateInputValue(coerceDateValue(raw)) : "";
        return day === todayKey;
      };
      return activeInvoices
        .filter((inv: any) => inv.id === expandedInvoiceId || (dueToday(inv) && !isCancelledStatus(inv.status) && !isFailedStatus(inv.status) && !isCancelledStatus(inv.paymentStatus) && !isFailedStatus(inv.paymentStatus)))
        .sort((a: any, b: any) => String(a.deliveryTime || "99").localeCompare(String(b.deliveryTime || "99")))
        .map((inv: any) => ({
          id: String(inv.id),
          customer: customerNameOf(inv),
          time: formatDeliveryTimeDisplay(inv.deliveryTime),
          area: inv.deliveryInfo?.zoneName || (typeof inv.address === "object" ? inv.address?.region || inv.address?.area : "") || "",
          lines: (Array.isArray(inv.items) ? inv.items : []).map((item: any) => ({
            quantity: Number(item.quantity || 1),
            name: productsMap.get(String(item.productId))?.name || item.name || item.productName || "منتج غير معروف",
            note: item.itemNotes || undefined,
          })),
        }));
    };
    const standList = stand && !standDismissed && !preparing ? standDeliveries() : [];

    if (preparing) {
      return (
        <div className="space-y-4">
          <button type="button" className="sales__link" onClick={() => setPreparing(false)}><ArrowRight size={18} /> رجوع إلى المبيعات</button>
          <OrderPage
            data={data}
            setData={setData}
            setCurrentPage={(page) => (page === "invoices-list" ? setPreparing(false) : setCurrentPage?.(page))}
            setDeepLinkData={(link) => {
              if (!link?.search) return;
              setSource("all");
              setTimeFilter("all");
              setSearch(String(link.search));
              setExpandedInvoiceId(String(link.search));
            }}
            isPartner={false}
          />
        </div>
      );
    }

    const paidSales = filteredInvoices.filter(isCountedSale);
    const salesTotal = paidSales.reduce((sum, inv) => sum + Math.max(0, Number(inv.totalAmount || 0)), 0);
    const profitTotal = paidSales.reduce((sum, inv) => sum + Math.max(0, computeInvoiceProfit(inv, data?.products || [])), 0);
    // The last 30 Kuwait days of paid sales, and each day's paid total for its heading.
    const paidPerDay = new Map<string, number>();
    paidSales.forEach((inv) => {
      const key = saleDayKey(resolveInvoiceDisplayDate(inv));
      paidPerDay.set(key, (paidPerDay.get(key) || 0) + Math.max(0, Number(inv.totalAmount || 0)));
    });
    const dailySales = Array.from({ length: 30 }, (_, i) => paidPerDay.get(getKuwaitDateInputValue(new Date(Date.now() - (29 - i) * 86400000))) || 0);
    const byMethod = new Map<string, number>();
    filteredInvoices.forEach((inv) => {
      const key = String(inv.paymentMethod || "");
      if (key) byMethod.set(key, (byMethod.get(key) || 0) + 1);
    });
    const days: { key: string; rows: any[] }[] = [];
    filteredInvoices.slice(0, rowWindow.limit).forEach((inv) => {
      const key = saleDayKey(resolveInvoiceDisplayDate(inv));
      if (days[days.length - 1]?.key !== key) days.push({ key, rows: [] });
      days[days.length - 1].rows.push(inv);
    });
    const narrowed = Boolean(search) || timeFilter !== "all" || source !== "all";
    const SOURCES: [SaleFilter, string, number][] = [
      ["all", "الكل", matchedInvoices.length],
      ["ours", "فواتيرنا", matchedInvoices.length - siteCount],
      ["site", "طلبات الموقع", siteCount],
    ];

    return (
      <div className="sales" dir="rtl">
        {/* Partners get one list with everything in it, so there is nothing to choose or get lost in. */}
        {!isPartner && (
          <div className="sales__sources" role="group" aria-label="مصدر المبيعات">
            {SOURCES.map(([id, label, count]) => (
              <button key={id} type="button" aria-pressed={source === id} onClick={() => setSource(id)}>
                {label} <span className="num">{count}</span>
              </button>
            ))}
          </div>
        )}

        <DuoBookPane
          paneKey={book && selectedInvoice ? String(selectedInvoice.id) : null}
          title={selectedInvoice ? customerNameOf(selectedInvoice) : undefined}
          subtitle={selectedInvoice ? `${saleNumber(selectedInvoice)} · ${saleStatus(selectedInvoice).label}` : undefined}
          onClose={closeSelected}
        >
          {book && selectedInvoice ? renderDetail(selectedInvoice) : null}
        </DuoBookPane>
        {standList.length > 0 && (
          <DuoStandBoard deliveries={standList} startId={expandedInvoiceId} onLeave={() => setStandDismissed(true)} />
        )}

        <section className="sales__card sales__sum" aria-label="ملخص المبيعات">
          <div className="sales__sum-top">
            <div>
              <p className="sales__sum-label">إجمالي المبيعات</p>
              <p className="sales__sum-total num"><DnaCountUp playKey="reports:kpi:sales" text={salesTotal.toFixed(3)} /><small>د.ك</small></p>
            </div>
            {dailySales.filter((v) => v > 0).length >= 2 && (
              <DnaSpark values={dailySales} width={220} height={52} tone="accent" playKey="reports:spark:daily" ariaLabel="المبيعات المدفوعة يومياً لآخر 30 يوماً" className="sales__spark" />
            )}
          </div>
          <dl className="sales__facts">
            <div><dt>العمليات</dt><dd className="num"><DnaCountUp text={filteredInvoices.length} playKey="reports:kpi:count" /></dd></div>
            <div><dt>المدفوعة</dt><dd className="num">{paidSales.length}</dd></div>
            <div><dt>الربح</dt><dd className="num"><DnaCountUp playKey="reports:kpi:profit" text={profitTotal.toFixed(3)} /></dd></div>
          </dl>
          {filteredInvoices.length > 0 && (
            <details className="sales__more">
              <summary>نسب وطرق الدفع <ChevronDown size={16} /></summary>
              <ReportsInsights
                invoiceCount={filteredInvoices.length}
                paidCount={paidSales.length}
                salesTotal={salesTotal}
                profitTotal={profitTotal}
                methods={Array.from(byMethod.entries()).map(([k, n]) => ({ key: k, label: arLabel(k), value: n, valueLabel: String(n) }))}
              />
            </details>
          )}
        </section>

        <div className="sales__tools">
          <div className="sales__search">
            <Search size={18} />
            <input
              id="search-input"
              type="text"
              aria-label="بحث في المبيعات"
              placeholder="رقم أو اسم أو هاتف"
              value={search}
              onChange={(e) => {
                let val = normalizeArabicNumerals(e.target.value);
                if (/^[0-9]*$/.test(val)) val = val.slice(0, 8);
                setSearch(val);
              }}
            />
            {search && <button type="button" onClick={() => setSearch("")} aria-label="مسح البحث"><X size={18} /></button>}
          </div>
          <div className="sales__period-wrap">
            <select className="sales__period" aria-label="المدة" value={timeFilter} onChange={(e) => setTimeFilter(e.target.value as any)}>
              <option value="all">كل الوقت</option>
              <option value="today">اليوم</option>
              <option value="week">آخر أسبوع</option>
              <option value="month">آخر شهر</option>
              <option value="custom">مدة محددة</option>
            </select>
            <ChevronDown size={16} />
          </div>
          {timeFilter === "custom" && (
            <div className="sales__range">
              <div>
                <label>من</label>
                <DateField aria-label="من تاريخ" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="bg-white px-3 py-2 rounded-[10px] border border-slate-200/60 text-sm text-slate-800" />
              </div>
              <div>
                <label>إلى</label>
                <DateField aria-label="إلى تاريخ" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="bg-white px-3 py-2 rounded-[10px] border border-slate-200/60 text-sm text-slate-800" />
              </div>
            </div>
          )}
        </div>
        {source === "site" && (
          <div><button type="button" className="sales__link" onClick={() => prepareOrder()}><Package size={17} /> تجهيز الطلبات</button></div>
        )}

        {days.map((day) => (
          <section key={day.key || "none"}>
            <h3 className="sales__day">
              {saleDayLabel(day.key)}
              {(paidPerDay.get(day.key) || 0) > 0 && <span className="num">{(paidPerDay.get(day.key) || 0).toFixed(3)} د.ك</span>}
            </h3>
            <ul className="sales__card sales__list">
              {day.rows.map((inv) => {
                const isExpanded = expandedInvoiceId === inv.id;
                const isSite = saleSource(inv) === "site";
                const status = saleStatus(inv);
                const time = formatKuwaitiTimeOnly(resolveInvoiceDisplayDate(inv));
                const phone = customersMap.get(String(inv.customerId))?.phone || inv.customerPhone;
                const when = deliveryWhen(inv);
                return (
                  <li
                    key={inv.id}
                    id={`inv-row-${inv.id}`}
                    data-invoice-row=""
                    className={cn("sale", isExpanded && "is-open", status.tone === "cancelled" && "is-cancelled", shakingId === inv.id && "is-shaking", book && isExpanded && "inv-selected")}
                  >
                    <button type="button" className="sale__row" aria-expanded={isExpanded} onClick={() => setExpandedInvoiceId(isExpanded ? null : inv.id)}>
                      <span className={cn("sale__mark", isSite && "is-site")} role="img" aria-label={isSite ? "طلب من الموقع" : "فاتورة منا"}>
                        {isSite ? <ShoppingBag size={18} /> : <FileText size={18} />}
                      </span>
                      <span className="sale__who">
                        <b>{customerNameOf(inv)}</b>
                        <span className="sale__meta"><span className="num" dir="ltr">{saleNumber(inv)}</span>{time ? ` · ${time}` : ""}</span>
                      </span>
                      <span className="sale__wide">{when && `التوصيل ${when}`}</span>
                      <span className="sale__wide num">{phone && <span dir="ltr">{phone}</span>}</span>
                      <span className="sale__sum">
                        <b className="num">{saleTotal(inv)} <small>د.ك</small></b>
                        <span className={`sale__state is-${status.tone}`}>{status.label}</span>
                      </span>
                    </button>
                    <AnimatePresence initial={false}>
                      {isExpanded && !book && (
                        <motion.div className="sale__open" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}>
                          {renderDetail(inv)}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {rowWindow.hidden > 0 && (
          <button type="button" ref={rowWindow.sentinelRef} onClick={rowWindow.more} className="sales__link" style={{ justifySelf: "center" }}>
            عرض المزيد (باقي {rowWindow.hidden})
          </button>
        )}
        {filteredInvoices.length === 0 && (
          narrowed ? (
            <DnaEmpty
              icon={<Search />}
              title="ماكو نتائج بهذا البحث."
              action={<button type="button" className="sales__link" onClick={() => { setSearch(""); setTimeFilter("all"); setSource("all"); }}>عرض كل المبيعات</button>}
            />
          ) : (
            <DnaEmpty
              icon={<TrendingUp />}
              title="ماكو مبيعات للحين"
              hint="أول فاتورة أو طلب من الموقع يظهر هنا."
              action={!isPartner && onEditInvoice ? (
                <button type="button" onClick={() => onEditInvoice("new")} className="bg-primary text-white px-5 min-h-[48px] rounded-[10px] font-bold inline-flex items-center gap-2 mx-auto"><Plus size={18} /> فاتورة جديدة</button>
              ) : undefined}
            />
          )
        )}

              {deliveryManagerInvoice && (
                <div className="fixed inset-0 z-[120] bg-white border border-slate-200 text-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4" dir="rtl">
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: 20 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 20 }}
                    className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto bg-white rounded-[2rem] shadow-sm border border-slate-200 border border-slate-100"
                  >
                    <div className="p-6 border-b border-slate-100 flex items-start justify-between gap-4">
                      <button
                        onClick={() => setDeliveryManagerInvoice(null)}
                        className="w-11 h-11 rounded-2xl bg-slate-50 hover:bg-slate-100 text-slate-400 flex items-center justify-center transition-colors"
                      >
                        <X size={20} />
                      </button>
                      <div className="text-right">
                        <div className="text-xs font-black text-blue-500 mb-1">إدارة التوصيل والمستحقات</div>
                        <h3 className="text-2xl font-black text-slate-900">فاتورة #{deliveryManagerInvoice.id}</h3>
                        
                      </div>
                    </div>

                    <div className="p-6 space-y-5">
                      <div>
                        <div className="text-[11px] font-black text-slate-500 mb-2 text-right">طريقة التوصيل</div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                          {REPORTS_DELIVERY_TYPE_OPTIONS.map((type) => (
                            <button
                              key={type.id}
                              type="button"
                              onClick={() => setDeliveryManagerType(type.id)}
                              className={cn(
                                "rounded-2xl border px-3 py-3 text-xs font-bold transition-all shadow-sm min-h-[54px] flex items-center justify-center text-center",
                                deliveryManagerType === type.id
                                  ? type.activeClass
                                  : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                              )}
                            >
                              {type.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-black text-slate-500 mb-2 text-right">اسم الشركة / جهة التوصيل</div>
                        <select
                          value={deliveryManagerSupplierId}
                          onChange={(e) => setDeliveryManagerSupplierId(e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-4 text-right text-sm font-black outline-none focus:ring-4 focus:ring-blue-50 focus:border-blue-300"
                        >
                          <option value="">تحديد تلقائي حسب الفاتورة</option>
                          {getEligibleDeliveryEntities().map((s: any) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        
                      </div>
                    </div>

                    <div className="p-5 bg-slate-50 border-t border-slate-100 grid grid-cols-2 gap-3">
                      <button
                        onClick={() => setDeliveryManagerInvoice(null)}
                        className="h-14 rounded-2xl bg-white border border-slate-200 text-slate-500 font-black hover:bg-slate-100 transition-all"
                      >
                        إلغاء
                      </button>
                      <button
                        onClick={saveDeliveryManager}
                        className="h-14 rounded-2xl bg-emerald-600 text-white font-black hover:bg-emerald-700 transition-all shadow-sm border border-slate-200 shadow-emerald-100"
                      >
                        حفظ إدارة التوصيل
                      </button>
                    </div>
                  </motion.div>
                </div>
              )}

              {invoiceToDelete && (
                <ConfirmModal
                  title="تأكيد الحذف"
                  message="هل أنت متأكد من الحذف؟ لا يمكن التراجع عن هذه الخطوة."
                  onConfirm={() => handleDeleteInvoice(invoiceToDelete)}
                  onCancel={() => setInvoiceToDelete(null)}
                />
              )}
      </div>
    );
  },
);

export default ReportsPage;

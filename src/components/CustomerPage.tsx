import React, { useState } from 'react';
import { MiniRing } from "./ui/MiniRing";
import { 
  Users, Search, Plus, Trash2, UserPlus, Phone, 
  Calendar, ShoppingBag, Edit2, AlertCircle, 
  UserCheck, UserMinus, Sparkles, Clock, X,
  Heart, Crown, Printer, MapPin, Gift, MessageSquare,
  ChevronDown
} from 'lucide-react';
import { AppState, Customer } from '../types';
import { DEFAULT_SQUADS } from '../data';
import { cn, formatCustomerAddress, normalizeArabic, normalizeAddressObject, formatFullAddress, normalizeArabicNumerals, formatKuwaitiDateOnly, normalizePhoneDigits, phonesMatch } from '../lib/utils';
import { isPaidStatus } from '../lib/status-utils';
import { calculateCustomerSentiment, generateCustomerSmartMessage } from '../lib/ai-engine';
import { motion, AnimatePresence } from 'motion/react';
import ConfirmModal from './ui/ConfirmModal';
import SmartEmptyState from './SmartEmptyState';
import { toast } from 'sonner';
import { NumericInput } from './ui/NumericInput';
import { StatCardComponent as StatCard } from './StatCard';
import { openWhatsApp } from '../lib/nativeExternal';

const enforceEnglishNumbers = (val: string) =>
  String(val || '')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());

const sanitizeWhatsAppText = (text: string) =>
  String(text || "").replace(/[\u{1F000}-\u{1FAFF}]/gu, "").replace(/\uFFFD/g, "");

interface CustomerPageProps {
 data: AppState;
 setData: React.Dispatch<React.SetStateAction<AppState>>;
 deepLinkData?: { search?: string; exactId?: string };
 onClearDeepLink?: () => void;
}

const CustomerPage: React.FC<CustomerPageProps> = React.memo(({ data, setData, deepLinkData, onClearDeepLink }) => {
 const [search, setSearch] = useState('');
 const [selectedCustomerInvoices, setSelectedCustomerInvoices] = useState<{name: string, invoices: any[]} | null>(null);
 const [visibleCount, setVisibleCount] = useState(30);
 // Phone cards are compact; one customer at a time shows the secondary details.
 const [openCustomer, setOpenCustomer] = useState<string | null>(null);
 const toggleCustomer = (key: string) => setOpenCustomer(prev => (prev === key ? null : key));
 const customers = React.useMemo<Customer[]>(
  () => (Array.isArray(data?.customers) ? data.customers.filter(Boolean) : []),
  [data?.customers],
 );

 React.useEffect(() => {
  if (deepLinkData?.search) {
   setSearch(deepLinkData.search);
   setTimeout(() => {
    const input = document.getElementById('search-input') as HTMLInputElement;
    if (input) input.focus();
   }, 100);
   if (deepLinkData.exactId) {
    const exactCustomer = customers.find(c => String(c.id) === String(deepLinkData.exactId));
    if (exactCustomer) {
     const custInvs = (data?.invoices || []).filter(inv => !inv.isDeleted && inv.customerId === exactCustomer.id);
     setSelectedCustomerInvoices({ name: String(exactCustomer.name || "عميل بدون اسم"), invoices: custInvs });
    }
   }
   if (onClearDeepLink) onClearDeepLink();
  }
 }, [deepLinkData, customers, data?.invoices, onClearDeepLink]);

 const [filterType, setFilterType] = useState<string>('all');
 const [sentimentFilter, setSentimentFilter] = useState<string>('all');
 const [showModal, setShowModal] = useState(false);
 const [editingId, setEditingId] = useState<string | null>(null);
 const [customerForm, setCustomerForm] = useState({ 
    name: '', 
    phone: '', 
    status: 'active' as Customer['status'], 
    area: '', 
    sentiment: 'neutral' as Customer['sentiment'],
    detailedAddress: {
      block: '',
      street: '',
      jaddah: '',
      building: '',
      floor: '',
      apartment: ''
    }
  });
 const [deleteError, setDeleteError] = useState<string | null>(null);
 const [shakingId, setShakingId] = useState<string | null>(null);
 const [customerToDelete, setCustomerToDelete] = useState<Customer | null>(null);
 const [analyzingCustomer, setAnalyzingCustomer] = useState<Customer | null>(null);

 React.useEffect(() => {
  setVisibleCount(30);
 }, [search, filterType, sentimentFilter]);

 const cancelledOrderInvoiceIds = React.useMemo(() => {
  return new Set((data?.orders || []).filter(o => o && o.status === 'cancelled' && o.isConvertedToInvoice && o.linkedInvoiceId).map(o => o.linkedInvoiceId));
 }, [data?.orders]);

 const activeInvoices = React.useMemo(() => {
  return (data?.invoices || []).filter(inv => inv && !inv.isDeleted && !cancelledOrderInvoiceIds.has(inv.id) && (isPaidStatus(inv.paymentStatus) || inv.paymentStatus === undefined));
 }, [data?.invoices, cancelledOrderInvoiceIds]);

 const invoicesByCustomerMap = React.useMemo(() => {
  const map = new Map<string, any[]>();
  activeInvoices.forEach(inv => {
    if (!inv) return;
    let list = map.get(String(inv.customerId));
    if (!list) {
      list = [];
      map.set(String(inv.customerId), list);
    }
    list.push(inv);
  });
  return map;
 }, [activeInvoices]);

 const customerStatsMap = React.useMemo(() => {
  const stats = new Map<string, { totalOrders: number, totalSpent: number }>();
  customers.forEach(c => {
    if (!c) return;
    stats.set(String(c.id), { totalOrders: 0, totalSpent: 0 });
  });
  activeInvoices.forEach(inv => {
    if (!inv) return;
    let current = stats.get(String(inv.customerId));
    if (!current) {
      current = { totalOrders: 0, totalSpent: 0 };
      stats.set(String(inv.customerId), current);
    }
    current.totalOrders += 1;
    const invVal = Number(inv.totalAmount ?? (inv as any).total ?? (inv as any).amount ?? 0) || 0;
    current.totalSpent += invVal;
  });
  return stats;
 }, [activeInvoices, customers]);

 const getCustomerStats = React.useCallback((customerId: string) => {
  return customerStatsMap.get(String(customerId)) || { totalOrders: 0, totalSpent: 0 };
 }, [customerStatsMap]);

 const now = React.useMemo(() => new Date(), []);
 const normalizedSearch = React.useMemo(() => normalizeArabic(search), [search]);

 const filteredCustomers = React.useMemo(() => {
  return customers.filter(c => {
   if (!c) return false;
   const normalizedPhoneSearch = normalizePhoneDigits(search);
   const matchesSearch = normalizeArabic(String(c.name || '')).includes(normalizedSearch) ||
   (normalizedPhoneSearch.length > 0 && normalizePhoneDigits(c.phone || '').includes(normalizedPhoneSearch));
   
   let matchesStatus = true;
   if (filterType !== 'all') {
    const diff = c.lastOrderDate ? (now.getTime() - new Date(c.lastOrderDate).getTime()) / (1000 * 60 * 60 * 24) : 999;
    if (filterType === 'inactive') matchesStatus = diff > 90;
    if (filterType === 'slow') matchesStatus = diff > 30 && diff <= 90;
    if (filterType === 'active') matchesStatus = diff <= 30;
    
    if (filterType === 'vip') {
     const stats = getCustomerStats(c.id);
     matchesStatus = Number(stats.totalSpent || 0) >= 800 || Number(stats.totalOrders || 0) >= 20;
    }
   }

   let matchesSentiment = true;
   if (sentimentFilter !== 'all') {
    matchesSentiment = (() => {
     const custInvs = invoicesByCustomerMap.get(String(c.id)) || [];
     const sentiment = calculateCustomerSentiment(c, custInvs);
     if (!sentiment) return true;
     if (sentimentFilter === 'positive') return sentiment.score >= 70;
     if (sentimentFilter === 'neutral') return sentiment.score >= 45 && sentiment.score < 70;
     if (sentimentFilter === 'negative') return sentiment.score < 45;
     return true;
    })();
   }

   return matchesSearch && matchesStatus && matchesSentiment;
  }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
 }, [customers, normalizedSearch, search, filterType, sentimentFilter, now, getCustomerStats, invoicesByCustomerMap]);

 const totalCustomers = customers.length;
 const vipCustomers = React.useMemo(() => {
  return customers.filter(c => {
   if (!c) return false;
   const stats = getCustomerStats(c.id);
   return Number(stats.totalSpent || 0) >= 800 || Number(stats.totalOrders || 0) >= 20;
  }).length;
 }, [customers, getCustomerStats]);

 const slowCustomers = React.useMemo(() => {
  return customers.filter(c => {
   if (!c || !c.lastOrderDate) return false;
   const diff = (now.getTime() - new Date(c.lastOrderDate).getTime()) / (1000 * 60 * 60 * 24);
   return diff > 30 && diff <= 90;
  }).length;
 }, [customers, now]);

 const inactiveCustomers = React.useMemo(() => {
  return customers.filter(c => {
   if (!c) return false;
   if (!c.lastOrderDate) return true;
   const diff = (now.getTime() - new Date(c.lastOrderDate).getTime()) / (1000 * 60 * 60 * 24);
   return diff > 90;
  }).length;
 }, [customers, now]);

 const duplicateCustomerInForm = React.useMemo(() => {
  const phone = normalizePhoneDigits(customerForm.phone);
  if (phone.length !== 8) return null;
  return customers.find(c => phonesMatch(c.phone, phone) && String(c.id) !== String(editingId || '')) || null;
 }, [customers, customerForm.phone, editingId]);

 const handleSaveCustomer = () => {
    const normalizedPhone = normalizePhoneDigits(customerForm.phone);
    if (!customerForm.name?.trim() || !normalizedPhone) {
      toast.error("بيانات ناقصة", { description: "اكتب الاسم ورقم التلفون." });
      return;
    }

    if (!editingId) {
      const { block, street, building } = customerForm.detailedAddress;
      if (!customerForm.area || !block || !street || !building) {
        toast.error("بيانات العنوان ناقصة", { 
          description: "كمل بيانات العنوان: المنطقة، القطعة، الشارع، والمنزل." 
        });
        return;
      }
    }
    
    if (normalizedPhone.length !== 8) {
      toast.error("الرقم مو مضبوط", { description: "رقم التلفون لازم يكون 8 أرقام إنجليزية فقط (مثال: 99881122)." });
      return;
    }

    if (duplicateCustomerInForm) {
      toast.warning("العميل موجود مسبقاً", { 
        description: `الرقم مسجل باسم ${duplicateCustomerInForm.name || 'عميل مسجل'}. لا يمكن إنشاء سجل مكرر.`
      });
      return;
    }

    const finalAddress = {
      ...customerForm.detailedAddress,
      region: customerForm.area
    };

    if (editingId) {
      setData(prev => {
        const updatedCustomers = (prev?.customers || []).map(c => 
          c.id === editingId ? { ...c, ...customerForm, name: customerForm.name.trim(), phone: normalizedPhone, address: finalAddress } : c
        );
        return {
          ...prev,
          customers: updatedCustomers
        };
      });
      toast.success("تم التحديث", { description: `تم تعديل بيانات العميل ومزامنة طلباته السابقة.` });
    } else {
      const id = Math.random().toString(36).substr(2, 9);
      setData(prev => ({
        ...prev,
        customers: [...(prev?.customers || []), { 
          id, 
          name: customerForm.name.trim(),
          phone: normalizedPhone,
          status: customerForm.status,
          area: customerForm.area,
          address: finalAddress,
          sentiment: customerForm.sentiment || 'neutral',
          totalOrders: 0, 
          totalSpent: 0 
        }]
      }));
      toast.success("تم الحفظ بنجاح", { description: `تمت إضافة العميل ${customerForm.name.trim()} لقاعدة البيانات.` });
    }
    closeModal();
  };

 const openAddModal = () => {
    setEditingId(null);
    setCustomerForm({ 
      name: '', 
      phone: '', 
      status: 'active', 
      area: '', 
      sentiment: 'neutral',
      detailedAddress: {
        block: '',
        street: '',
        jaddah: '',
        building: '',
        floor: '',
        apartment: ''
      }
    });
    setShowModal(true);
  };

  const openEditModal = (customer: Customer) => {
    setEditingId(customer.id);
    let detailed = {
      block: '',
      street: '',
      jaddah: '',
      building: '',
      floor: '',
      apartment: ''
    };
    
    if (customer.address && typeof customer.address === 'object') {
      detailed = {
        block: (customer.address as any).block || '',
        street: (customer.address as any).street || '',
        jaddah: (customer.address as any).jaddah || '',
        building: (customer.address as any).building || '',
        floor: (customer.address as any).floor || '',
        apartment: (customer.address as any).apartment || ''
      };
    }
    
    setCustomerForm({ 
      name: String(customer.name || ""), 
      phone: normalizePhoneDigits(customer.phone), 
      status: customer.status, 
      area: customer.area || '',
      sentiment: customer.sentiment || 'neutral',
      detailedAddress: detailed
    });
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingId(null);
    setCustomerForm({ 
      name: '', 
      phone: '', 
      status: 'active', 
      area: '', 
      sentiment: 'neutral',
      detailedAddress: {
        block: '',
        street: '',
        jaddah: '',
        building: '',
        floor: '',
        apartment: ''
      }
    });
  };

  const handleDeleteCustomer = (customer: Customer) => {
   const stats = getCustomerStats(customer.id);
   if (stats.totalOrders > 0) {
     toast.error("ما يصير نحذف", { description: "العميل عنده طلبات سابقة." });
     return;
   }
   setData(prev => ({
    ...prev,
    customers: (prev?.customers || []).filter(c => c.id !== customer.id)
   }));
   toast.info("تم الحذف", { description: `تمت إزالة سجل العميل "${customer.name}".` });
   setCustomerToDelete(null);
  };

  const handleSendMessage = (customer: Customer) => {
    const message = `\u2728 ${generateCustomerSmartMessage(customer, data.invoices || [], data.products || [])}\n\nhttps://alturathkw.shop`;
    const encodedMessage = encodeURIComponent(sanitizeWhatsAppText(message));
    openWhatsApp(`https://api.whatsapp.com/send?phone=965${normalizePhoneDigits(customer.phone)}&text=${encodedMessage}`);
    toast.success("تم تجهيز الرسالة الذكية", { 
      description: "تم دمج بيانات العميل مع مقترحات الأطباق المفضلة وعروض التوصيل.",
      icon: <Sparkles className="text-indigo-500" />
    });
  };

 return (
  <div className="space-y-6">
   {/* Header removed: page frame already shows العملاء والولاء */}

   {/* Stats Cards */}
   <details className="bg-white rounded-3xl border border-slate-200/60 shadow-sm p-4">
    <summary className="cursor-pointer list-none font-black text-slate-800 flex items-center justify-between min-h-[44px]">
      <span>مؤشرات العملاء</span>
      <span className="text-xs text-slate-500">اضغط للعرض</span>
    </summary>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6 mt-4">
      <StatCard label="إجمالي المسجلين" value={totalCustomers} icon={<Users className="w-5 h-5 lg:w-6 lg:h-6" />} color="blue" description="كامل قاعدة البيانات" />
      <StatCard label="كبار الشخصيات" value={vipCustomers} icon={<Crown className="w-5 h-5 lg:w-6 lg:h-6" />} color="accent" description="أكثر من 800 د.ك" />
      <StatCard label="عملاء راكدون (30+ يوم)" value={slowCustomers} icon={<Clock className="w-5 h-5 lg:w-6 lg:h-6" />} color="amber" description="راكد" />
      <StatCard label="عملاء مفقودون (90+ يوم)" value={inactiveCustomers} icon={<UserMinus className="w-5 h-5 lg:w-6 lg:h-6" />} color="red" description="مفقود" />
    </div>
   </details>

   <AnimatePresence>
    {deleteError && (
     <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-red-50 text-red-600 p-4 rounded-2xl">
      {deleteError}
     </motion.div>
    )}
   </AnimatePresence>

   {/* Filters & Search */}
   <div className="bg-white rounded-3xl p-4 md:p-6 border border-slate-200/60 shadow-sm">
    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
      <div className="md:col-span-4 relative">
        <Search className="absolute start-4 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
        <input 
          id="search-input"
          type="text" 
          placeholder="ابحث بالاسم أو رقم التلفون..."
          value={search}
          onChange={(e) => {
            let val = normalizeArabicNumerals(e.target.value);
            if (/^[0-9]*$/.test(val)) {
              val = val.slice(0, 8);
            }
            setSearch(val);
          }}
          className="w-full bg-slate-50 border border-slate-200/60 rounded-2xl py-3 ps-11 pe-4 outline-none focus:ring-2 focus:ring-primary/20 transition-all font-medium text-right text-sm"
        />
      </div>
      
      <div className="md:col-span-3">
        <button 
          onClick={openAddModal}
          className="w-full bg-primary hover:bg-primary-dark text-white px-6 py-3 rounded-2xl font-bold flex items-center justify-center gap-2 shadow-lg shadow-primary/20 transition-all active:scale-[0.98] text-sm"
        >
          <UserPlus size={18} />
          <span>إضافة عميل جديد</span>
        </button>
      </div>

      <div className="md:col-span-5 flex flex-col 2xl:flex-row items-stretch gap-2">
        <div className="flex flex-1 overflow-x-auto hide-scrollbar bg-slate-100 p-1 rounded-2xl gap-1">
          {[
            { id: 'all', label: 'الكل' },
            { id: 'vip', label: 'كبار العملاء' },
            { id: 'active', label: 'نشط' },
            { id: 'slow', label: 'راكد' },
            { id: 'inactive', label: 'مفقود' }
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setFilterType(t.id)}
              className={cn(
                "px-2.5 sm:px-3 py-2 min-h-[44px] pointer-fine:min-h-0 whitespace-nowrap rounded-xl text-[11px] font-bold transition-all flex-1",
                filterType === t.id ?"bg-white text-indigo-600 shadow-sm" :"text-slate-500 hover:bg-white/50"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[150px]">
          <select 
            aria-label="تصفية حسب الانطباع"
            value={sentimentFilter}
            onChange={(e) => setSentimentFilter(e.target.value)}
            className="bg-slate-100 border border-slate-200/60 rounded-2xl py-2.5 pr-3 pl-8 w-full min-h-[44px] pointer-fine:min-h-0 text-[11px] font-bold text-slate-600 outline-none appearance-none cursor-pointer"
          >
            <option value="all">كل الانطباعات</option>
            <option value="positive">سعيد</option>
            <option value="neutral">محايد</option>
            <option value="negative">مستاء</option>
          </select>
          <Heart className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={12} />
        </div>
      </div>
    </div>
   </div>

   {/* Table */}
   <div className="bg-white rounded-[2rem] border border-slate-200/60 shadow-xl overflow-hidden">
    <div className="overflow-x-auto">
    <table className="mobile-card-table customers-table w-full text-right min-w-[800px]" dir="rtl">
     <thead>
      <tr className="bg-slate-50/80 backdrop-blur-md border-b border-slate-200 text-slate-500 text-xs uppercase font-black tracking-widest sticky top-0 z-20">
       <th className="p-2.5">العميل</th>
       <th className="p-2.5">العنوان والتفاصيل</th>
       <th className="p-2.5">إجمالي الإنفاق</th>
       <th className="p-2.5">نقاط الولاء</th>
       <th className="p-2.5">رقم التلفون</th>
       <th className="p-2.5">الديوانية</th>
       <th className="p-2.5">الانطباع</th>
       <th className="p-2.5 text-left sticky left-0 bg-slate-50/80 backdrop-blur-md shadow-[-10px_0_15px_-10px_rgba(0,0,0,0.1)]">الإجراءات</th>
      </tr>
     </thead>
     <tbody className="divide-y divide-slate-100">
      {filteredCustomers.length === 0 ? (
       <tr><td colSpan={8} className="p-32 text-center text-slate-400 font-bold">لا يوجد عملاء يطابقون البحث حالياً</td></tr>
      ) : filteredCustomers.slice(0, visibleCount).map(customer => {
       if (!customer) return null;
       const stats = getCustomerStats(customer.id) || { totalOrders: 0, totalSpent: 0 };
       const custInvs = customer.id ? (invoicesByCustomerMap.get(String(customer.id)) || []) : [];
       const sentiment = calculateCustomerSentiment(customer, custInvs) || { score: 50, label: 'محايد', color: 'text-slate-500 bg-slate-50', reason: 'نشاط اعتيادي' };
       return (
        <tr
          key={String(customer.id || customer.phone || customer.name || Math.random())}
          className="customer-row hover:bg-indigo-50/30 transition-all group cursor-default"
          data-open={openCustomer === String(customer.id || customer.phone) || undefined}
          onClick={(e) => {
            // Phones: a tap anywhere on the compact card (except its buttons) shows the rest.
            if ((e.target as HTMLElement).closest('button, a') || !window.matchMedia('(max-width: 767px)').matches) return;
            toggleCustomer(String(customer.id || customer.phone));
          }}
         >
         <td className="p-2.5 cc-name">
          <div className="flex items-center gap-3">
           <div className="w-10 h-10 shrink-0 bg-slate-100 rounded-2xl flex items-center justify-center font-black text-slate-500 group-hover:bg-indigo-600 group-hover:text-white transition-all duration-500 shadow-sm">
            {String(customer.name || "ع").charAt(0)}
           </div>
           <div>
             <div className="font-black text-slate-800 text-base">{customer.name || "عميل بدون اسم"}</div>
            <div className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">{customer.lastOrderDate ? `آخر طلب: ${formatKuwaitiDateOnly(customer.lastOrderDate)}` : 'عميل جديد'}</div>
           </div>
          </div>
         </td>
         <td className="p-2.5 cc-more">
          <div className="bg-slate-50 group-hover:bg-white p-2 rounded-xl border border-slate-100 transition-all inline-block min-w-[120px] max-w-[160px]">
            <div className="flex items-center gap-1.5 text-xs font-black text-slate-700">
              <MapPin size={12} className="text-rose-500" />
              {customer.area || 'غير محدد'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-bold leading-relaxed">
              {formatFullAddress(customer.address) || 'لا يوجد عنوان'}
            </div>
          </div>
         </td>
         <td className="p-2.5 cc-spend">
           <div className="flex flex-col">
             <div className="flex items-baseline gap-1">
               <span className="font-black text-slate-900 text-lg tabular-nums">{(Number(stats?.totalSpent) || 0).toFixed(3)}</span>
               <span className="text-xs text-slate-400 font-bold">د.ك</span>
             </div>
             <span className="text-[11px] font-bold text-slate-400 uppercase tracking-widest">{(stats?.totalOrders || 0)} طلبيات موثقة</span>
           </div>
         </td>
         <td className="p-2.5 cc-more">
           <div className="flex items-center gap-2 bg-white text-slate-800 px-3 py-1.5 rounded-full border border-amber-200 w-fit">
             <Gift size={14} className="text-amber-600" />
             <span className="font-black text-lg tabular-nums">{Math.floor(Number(stats?.totalSpent) || 0)}</span>
           </div>
         </td>
         <td className="p-2.5 text-indigo-700 cc-phone">
           <div className="flex items-center gap-2 font-mono text-sm bg-slate-100 px-3 py-1.5 rounded-full w-fit group-hover:bg-indigo-100 group-hover:text-indigo-700 transition-all font-bold">
             <Phone size={12} />
             {normalizePhoneDigits(customer.phone) || customer.phone || "—"}
           </div>
         </td>
          <td className="p-2.5 cc-more">
            {(() => {
              const normalizePhoneForMatch = (p: any) => p ? String(p).replace(/\D/g, '').slice(-8) : '';
              const cPhone = normalizePhoneForMatch(customer.phone);
              
              const currentSquads = Array.isArray(data?.squads) && data.squads.length > 0 ? data.squads : DEFAULT_SQUADS;
              let matchedSquads = (currentSquads || []).filter(s => 
                s && Array.isArray(s.membersList) && s.membersList.some(m => m && normalizePhoneForMatch(m.phone) === cPhone)
              );

              if (customer.diwaniyaName && matchedSquads.length === 0) {
                 return (
                  <div className="flex flex-col gap-1 items-start">
                    <span className="bg-white text-amber-700 px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 border border-amber-200">
                      <Crown size={12} className="text-amber-500" />
                      {customer.diwaniyaName}
                    </span>
                    <div className="flex flex-col gap-0.5 mr-1">
                      <span className="text-[11px] text-slate-500 font-bold bg-slate-50 px-2 py-0.5 rounded-md border border-slate-100 w-fit">
                        نقاط الديوانية: {customer.diwaniyaPoints?.toLocaleString('en-US') || 0}
                      </span>
                    </div>
                  </div>
               );
              }

              if (matchedSquads.length > 0) {
                return (
                  <div className="flex flex-col gap-2">
                    {matchedSquads.map((squad, i) => {
                       let memberData = (squad?.membersList || []).find(m => m && normalizePhoneForMatch(m.phone) === cPhone);
                       const mPoints = memberData?.points;
                       return (
                        <div key={i} className="flex flex-col gap-1 items-start">
                          <span className="bg-white text-amber-700 px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 border border-amber-200">
                            <Crown size={12} className="text-amber-500" />
                            {squad?.name}
                          </span>
                          <div className="flex flex-col gap-0.5 mr-1">
                            <span className="text-[11px] text-slate-500 font-bold bg-slate-50 px-2 py-0.5 rounded-md border border-slate-100 w-fit">
                              نقاط الديوانية: {squad?.points?.toLocaleString('en-US') || 0}
                            </span>
                            {mPoints !== undefined && mPoints > 0 && (
                              <span className="text-[11px] text-indigo-700 font-bold bg-white px-2 py-0.5 rounded-md border border-indigo-100 w-fit flex items-center gap-1 mt-0.5">
                                <Gift size={10} className="text-indigo-500" />
                                نقاطي: {mPoints?.toLocaleString('en-US') || 0}
                              </span>
                            )}
                          </div>
                        </div>
                       );
                    })}
                  </div>
                );
              } else {
                return (
                  <span className="text-xs text-slate-400 font-bold bg-slate-50 px-3 py-1 rounded-full flex items-center gap-1 w-fit mt-1"><X size={10} />غير مشترك</span>
                );
              }
            })()}
          </td>
         <td className="p-2.5 cc-more">
          <div className={cn(
            "flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-bold transition-all w-fit group/sent relative",
            sentiment?.color || 'text-slate-500 bg-slate-50 border-slate-200'
          )}>
            <Sparkles size={14} />
            <span>{sentiment?.label || 'محايد'}</span>
            <MiniRing percent={Number(sentiment?.score ?? 50)} size={22} stroke={2.5} tone="currentColor" label="درجة القيمة" />
            
            {/* Extended Tooltip on hover - Centered Positioning to stay within frame */}
            <div className="absolute opacity-0 group-hover/sent:opacity-100 transition-all duration-500 bg-slate-950 text-white p-5 rounded-3xl text-sm whitespace-normal z-[100] bottom-[calc(100%+12px)] left-1/2 -translate-x-1/2 pointer-events-none shadow-[0_20px_50px_rgba(0,0,0,0.5)] border border-white/10 scale-90 group-hover/sent:scale-100 origin-bottom w-[280px] sm:w-[350px]">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <span className="font-black text-indigo-400">تحليل التراث الذكي</span>
                  <span className="text-[11px] font-bold bg-white/10 px-2 py-0.5 rounded-full">{sentiment?.score || 50}%</span>
                </div>
                <p className="text-[11px] font-bold leading-relaxed text-right">{sentiment?.reason || 'نشاط اعتيادي'}</p>
                <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                  <div className="bg-gradient-to-r from-indigo-500 to-rose-500 h-full transition-all duration-1000" style={{ width: `${sentiment?.score || 50}%` }} />
                </div>
              </div>
              <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-4 h-4 bg-slate-950 rotate-45 border-r border-b border-white/10"></div>
            </div>
          </div>
         </td>
         <td className="p-2.5 cc-actions text-left sticky left-0 bg-white group-hover:bg-indigo-50/30 transition-all shadow-[-10px_0_15px_-10px_rgba(0,0,0,0.1)]">
          <div className="customer-actions flex items-center gap-1 justify-end opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all duration-300">
           <button
             type="button"
             className="cc-toggle md:hidden w-11 h-11 flex items-center justify-center rounded-lg text-slate-500 border border-slate-200 bg-white"
             aria-expanded={openCustomer === String(customer.id || customer.phone)}
             aria-label={openCustomer === String(customer.id || customer.phone) ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}
             onClick={() => toggleCustomer(String(customer.id || customer.phone))}
           ><ChevronDown size={18} /></button>
           <button onClick={() => handleSendMessage(customer)} className="w-7 h-7 max-md:!w-11 max-md:!h-11 md:w-10 md:h-10 flex items-center justify-center bg-indigo-600 hover:bg-slate-50 border border-slate-200 text-slate-900 rounded-lg text-white shadow-lg shadow-indigo-200 hover:shadow-indigo-500/40 transition-all hover:scale-110 active:scale-95 group/btn relative overflow-hidden" title="إرسال رسالة">
             <div className="absolute inset-0 bg-gradient-to-tr from-white/20 to-transparent opacity-0 group-hover/btn:opacity-100 transition-opacity" />
             <div className="relative flex items-center justify-center">
               <MessageSquare size={15} className="group-hover/btn:scale-110 transition-transform" />
               <Sparkles size={6} className="absolute -top-1 -right-1 text-yellow-300 animate-pulse" />
             </div>
           </button>
           <button onClick={() => openEditModal(customer)} className="w-7 h-7 max-md:!w-11 max-md:!h-11 md:w-10 md:h-10 flex items-center justify-center bg-white hover:bg-slate-50 rounded-lg text-slate-400 hover:text-indigo-600 border border-slate-200 shadow-sm transition-all hover:scale-110"><Edit2 size={15} /></button>
           <button onClick={() => setCustomerToDelete(customer)} className="w-7 h-7 max-md:!w-11 max-md:!h-11 md:w-10 md:h-10 flex items-center justify-center bg-white hover:bg-rose-50 rounded-lg text-slate-400 hover:text-rose-600 border border-slate-200 shadow-sm transition-all hover:scale-110"><Trash2 size={15} /></button>
          </div>
         </td>
        </tr>
       );
      })}
     </tbody>
    </table>
    </div>
    {filteredCustomers.length > visibleCount && (
     <div className="flex justify-center p-6 border-t border-slate-100 bg-slate-50/30">
      <button 
        onClick={() => setVisibleCount(c => c + 50)}
        className="px-6 py-3 bg-white hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 text-indigo-600 hover:text-indigo-700 font-black rounded-2xl shadow-sm transition-all text-xs active:scale-95 cursor-pointer flex items-center gap-2"
      >
        <span>عرض المزيد ({filteredCustomers.length - visibleCount} عملاء متبقين...)</span>
      </button>
     </div>
    )}
   </div>

   {/* Create/Edit Modal */}
   <AnimatePresence>
    {showModal && (
     <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
      <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
       <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
         <button onClick={closeModal} className="p-2 hover:bg-slate-200 rounded-full transition-colors"><X size={20}/></button>
         <h2 className="text-xl font-bold text-slate-800">{editingId ? 'تعديل عميل' : 'إضافة عميل'}</h2>
       </div>

       <div className="p-6 overflow-y-auto space-y-6 text-right" dir="rtl">
         <div className="space-y-2">
           <label className="text-xs font-bold text-slate-500 uppercase mr-1">الاسم بالكامل *</label>
           <input value={customerForm.name} onChange={e => setCustomerForm({...customerForm, name: e.target.value})} className="w-full bg-slate-50 border border-slate-200/60 rounded-2xl py-3 px-4 outline-none focus:ring-2 focus:ring-primary/20 text-sm font-bold" />
         </div>

         <div className="space-y-2">
           <label className="text-xs font-bold text-slate-500 uppercase mr-1">رقم التلفون *</label>
           <NumericInput value={customerForm.phone} onChange={val => setCustomerForm({...customerForm, phone: normalizePhoneDigits(val)})} className={cn("w-full bg-slate-50 border rounded-2xl py-3 px-4 outline-none focus:ring-2 text-sm font-bold font-mono text-left", duplicateCustomerInForm ? "border-rose-400 ring-2 ring-rose-100 focus:ring-rose-100" : "border-slate-200/60 focus:ring-primary/20")} maxLength={8} />
           {duplicateCustomerInForm && (
             <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3">
               <div className="font-black text-rose-700">هذا الرقم مسجل باسم: {duplicateCustomerInForm.name || 'عميل مسجل'}</div>
               <div dir="ltr" className="mt-1 text-xs font-bold text-slate-500">{normalizePhoneDigits(duplicateCustomerInForm.phone)}</div>
               {(duplicateCustomerInForm.area || duplicateCustomerInForm.address) && (
                 <div className="mt-1 text-xs font-bold text-slate-500">{[duplicateCustomerInForm.area, formatFullAddress(duplicateCustomerInForm.address)].filter(Boolean).join(' · ')}</div>
               )}
               <div className="mt-2 text-[11px] font-bold text-rose-600">لن يقبل النظام حفظ سجل مكرر.</div>
             </div>
           )}
         </div>

         <div className="grid grid-cols-1 gap-4">
           <div className="space-y-2">
             <label className="text-xs font-bold text-slate-500 uppercase mr-1">المنطقة *</label>
             <select value={customerForm.area} onChange={e => setCustomerForm({...customerForm, area: e.target.value})} className="w-full bg-slate-50 border border-slate-200/60 rounded-2xl py-3 px-4 outline-none focus:ring-2 focus:ring-primary/20 text-sm font-bold appearance-none cursor-pointer">
               <option value="">اختر المنطقة...</option>
               {(data?.zones || []).map(z => <option key={z.id} value={z.name}>{z.name}</option>)}
             </select>
           </div>
         </div>

         <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 space-y-4">
           <h3 className="text-[11px] font-bold text-slate-400 uppercase flex items-center gap-2"><MapPin size={12}/> تفاصيل العنوان</h3>
           <div className="grid grid-cols-3 gap-3">
             <div className="space-y-1">
               <label className="text-[11px] font-bold text-slate-400 mr-1">القطعة *</label>
               <input value={customerForm.detailedAddress.block} onChange={e => setCustomerForm({...customerForm, detailedAddress: {...customerForm.detailedAddress, block: enforceEnglishNumbers(e.target.value)}})} className="w-full bg-white border border-slate-200/60 rounded-xl py-2 px-3 outline-none text-xs font-bold" placeholder="ق" />
             </div>
             <div className="space-y-1">
               <label className="text-[11px] font-bold text-slate-400 mr-1">الشارع *</label>
               <input value={customerForm.detailedAddress.street} onChange={e => setCustomerForm({...customerForm, detailedAddress: {...customerForm.detailedAddress, street: enforceEnglishNumbers(e.target.value)}})} className="w-full bg-white border border-slate-200/60 rounded-xl py-2 px-3 outline-none text-xs font-bold" placeholder="ش" />
             </div>
             <div className="space-y-1">
               <label className="text-[11px] font-bold text-slate-400 mr-1">المنزل *</label>
               <input value={customerForm.detailedAddress.building} onChange={e => setCustomerForm({...customerForm, detailedAddress: {...customerForm.detailedAddress, building: enforceEnglishNumbers(e.target.value)}})} className="w-full bg-white border border-slate-200/60 rounded-xl py-2 px-3 outline-none text-xs font-bold" placeholder="م" />
             </div>
           </div>
         </div>
       </div>

       <div className="p-6 bg-slate-50 border-t border-slate-100 flex gap-3">
         <button onClick={closeModal} className="flex-1 py-3 bg-white border border-slate-200 text-slate-500 font-bold rounded-2xl hover:bg-slate-50 transition-all">إلغاء</button>
         <button onClick={handleSaveCustomer} className="flex-1 py-3 bg-primary text-white font-bold rounded-2xl shadow-lg shadow-primary/20 hover:bg-primary-dark transition-all">حفظ</button>
       </div>
      </motion.div>
     </motion.div>
    )}
   </AnimatePresence>

   {customerToDelete && (
    <ConfirmModal 
      title="حذف العميل" 
      message={`هل أنت متأكد من حذف ${customerToDelete.name}؟`} 
      onConfirm={() => handleDeleteCustomer(customerToDelete)} 
      onCancel={() => setCustomerToDelete(null)} 
    />
   )}
  </div>
 );
});

export default CustomerPage;

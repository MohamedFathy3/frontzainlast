/* eslint-disable @typescript-eslint/no-explicit-any */
// POS.tsx - النسخة الكاملة المعدلة مع الخصومات

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useLanguage } from '@/contexts/LanguageContext';
import { useApp } from '@/contexts/AppContext';
import { useRegionalSettings } from '@/contexts/RegionalSettingsContext';
import { useCurrencyTax } from '@/hooks/useCurrencyTax';
import { cn } from '@/lib/utils';
import {
  Search, Barcode, Home, LogOut, Loader2, Crown, Clock, User,
  Truck, RotateCcw, DollarSign, Building2, Wifi, WifiOff, RefreshCw,
  ShoppingBag, AlertCircle, CheckCircle2,
  UserCheck, TrendingDown
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { useCategories, useProducts, useProductByBarcode, Product } from '@/hooks/usePOSData';
import { useNavigate } from 'react-router-dom';
import POSProductGrid from '@/components/pos/POSProductGrid';
import POSCart from '@/components/pos/POSCart';
import POSPaymentModal from '@/components/pos/POSPaymentModal';
import POSHeldOrders from '@/components/pos/POSHeldOrders';
import POSCategories from '@/components/pos/POSCategories';
import POSVariantSelector from '@/components/pos/POSVariantSelector';
import POSCustomerSelector from '@/components/pos/POSCustomerSelector';
import POSShiftManagement from '@/components/pos/POSShiftManagement';
import POSReturns from '@/components/pos/POSReturns';
import POSShortcutsBar from '@/components/pos/POSShortcutsBar';
import { useAuth } from '@/contexts/AuthContext';
import { usePOSKeyboardShortcuts, getPOSShortcuts } from '@/hooks/usePOSKeyboardShortcuts';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Link } from 'react-router-dom';
import {
  saveOrderOffline,
  getUnsyncedOrders,
  markOrderSynced,
  getOfflineStats
} from '@/lib/offlineDB';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { format } from 'date-fns';
import POSDeliverySelector from '@/components/pos/POSDeliverySelector';
import POSSalesRepSelector from '@/components/pos/POSSalesRepSelector';
import api from '@/lib/api';
import { useLoyaltySettings } from '@/hooks/useLoyaltySettings';
import { useWarehouses } from '@/hooks/usePurchaseFormData';
import { useActiveOffers, offerPercent, pickBestOffer, pickDisplayOffer } from '@/hooks/useActiveOffers';

// ==================== Interfaces ====================
interface DeliveryMan {
  id: number;
  name: string;
  nameAr?: string;
  phone: string;
  vehicle_type: string;
  vehicle_number?: string;
  created_at?: string;
}

interface CartItem {
  id: string;
  variantId?: string;
  name: string;
  nameAr: string;
  price: number;
  quantity: number;
  sku: string;
  sizeName?: string;
  colorName?: string;
  unitId?: number;
  colorId?: number;
  stock?: number;
  discount_percentage?: number;  // ✅ خصم المنتج % (يدوي، أو من العرض لو offer_id موجود)
  offer_id?: number;             // ✅ العرض المطبّق تلقائياً
  offer_name?: string;
  offer_hint?: string;           // تلميح: اشترِ N قطع كمان عشان العرض يتطبّق
}

interface SalesRepresentative {
  id: number;
  name: string;
  phone: string;
  email: string;
  commission_rate: string;
  active: boolean;
  branch_id: number;
  branch_name: string;
  employee_id: number;
  employee_name: string;
}

interface HeldOrder {
  id: string;
  items: CartItem[];
  total: number;
  heldAt: Date;
  note?: string;
}

interface Customer {
  id: string;
  name: string;
  name_ar: string | null;
  phone: string | null;
  address: string | null;
  loyalty_points: number | null;
}

interface DeliveryPerson {
  id: string;
  name: string;
  nameAr: string;
  phone: string;
}

interface OfflineStats {
  products: number;
  customers: number;
  orders: number;
  categories: number;
  unsyncedOrders: number;
  lastUpdated: string;
}

// ==================== Main Component ====================
const POS: React.FC = () => {
  const { language } = useLanguage();
  const { userBranch, currentBranch, } = useApp();
  const { formatCurrency } = useRegionalSettings();
  const { taxRates } = useCurrencyTax();
  const { settings: loyaltySettings } = useLoyaltySettings(language);
  const navigate = useNavigate();
  // ==================== States ====================
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  // ✅ rawCartItems = اللي الكاشير ضافه (بخصمه اليدوي فقط)
  //    cartItems    = السلة الفعلية بعد تطبيق العروض الشغالة تلقائياً
  const [rawCartItems, setCartItems] = useState<CartItem[]>([]);
  const { offerByProduct } = useActiveOffers();

  const cartItems = useMemo<CartItem[]>(() => rawCartItems.map(item => {
    const offer = pickBestOffer(offerByProduct.get(item.id), item.price, item.quantity);
    if (!offer) {
      // فيه عرض على المنتج بس الكمية لسه أقل من الحد الأدنى؟ نقول للكاشير
      const potential = pickBestOffer(offerByProduct.get(item.id), item.price, Number.MAX_SAFE_INTEGER);
      const needed = potential ? potential.min_quantity - item.quantity : 0;
      const hint = potential && needed > 0
        ? (language === 'ar'
          ? `أضف ${needed} قطعة كمان للحصول على عرض "${potential.name_ar || potential.name}"`
          : `Add ${needed} more to get "${potential.name}"`)
        : undefined;
      return { ...item, offer_id: undefined, offer_name: undefined, offer_hint: hint };
    }
    const pct = offerPercent(offer, item.price, item.quantity);
    return {
      ...item,
      discount_percentage: pct,
      offer_id: offer.id,
      offer_name: language === 'ar' ? (offer.name_ar || offer.name) : offer.name,
    };
  }), [rawCartItems, offerByProduct, language]);
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);
  const [showPayment, setShowPayment] = useState(false);
  const [showHeldOrders, setShowHeldOrders] = useState(false);
  const [showVariantSelector, setShowVariantSelector] = useState(false);
  const [showCustomerSelector, setShowCustomerSelector] = useState(false);
  const [showSalesRepSelector, setShowSalesRepSelector] = useState(false);
  const [showDeliverySelector, setShowDeliverySelector] = useState(false);
  const [selectedProductForVariant, setSelectedProductForVariant] = useState<Product | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedDelivery, setSelectedDelivery] = useState<DeliveryPerson | null>(null);
  const [selectedSalesRep, setSelectedSalesRep] = useState<SalesRepresentative | null>(null);
  const [currentShift, setCurrentShift] = useState<any>(null);
  const [showReturns, setShowReturns] = useState(false);
  const [showShiftPanel, setShowShiftPanel] = useState(false);
  const [openExpenseOnShiftPanel, setOpenExpenseOnShiftPanel] = useState(false);
  const [selectedCartItemIndex, setSelectedCartItemIndex] = useState<number>(-1);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [offlineStats, setOfflineStats] = useState<OfflineStats | null>(null);
  const [showOfflineStats, setShowOfflineStats] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState<string>('');

  // ✅ خصومات المنتجات والفاتورة
  const [invoiceDiscountPercentage, setInvoiceDiscountPercentage] = useState(0);
  const [invoiceDiscountAmount, setInvoiceDiscountAmount] = useState(0);
  const [redeemedLoyaltyPoints, setRedeemedLoyaltyPoints] = useState(0);

  useEffect(() => {
    setRedeemedLoyaltyPoints(0);
  }, [selectedCustomer?.id]);

  useEffect(() => {
    if (isOffline) setRedeemedLoyaltyPoints(0);
  }, [isOffline]);

  // ✅ متغيرات للتمييز بين مسح الباركود والبحث اليدوي
  const [isBarcodeScanning, setIsBarcodeScanning] = useState(false);
  const lastScannedBarcode = useRef<string>('');
  const scanTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const { signOut, user } = useAuth();

  const [branchDetails, setBranchDetails] = useState<{
    phone?: string | null;
    address?: string | null;
    address_ar?: string | null;
  } | null>(null);

  useEffect(() => {
    const fetchBranchDetails = async () => {
      const branch = userBranch || currentBranch;
      if (!branch?.id) return;

      try {
        const response = await api.get(`/branch/${branch.id}`);
        if (response.data?.data) {
          setBranchDetails({
            phone: response.data.data.phone,
            address: response.data.data.address,
            address_ar: response.data.data.address_ar
          });
        }
      } catch (error) {
        console.error('Error fetching branch details:', error);
      }
    };

    fetchBranchDetails();
  }, [userBranch, currentBranch]);

  // ==================== Branch Data ====================
  // ==================== Branch Data ====================
  const posBranchId = userBranch?.id || currentBranch?.id;

  // ✅ مخزن الفرع (للأرصدة في الـ variant selector)
  const { data: branchWarehouses = [] } = useWarehouses(
    posBranchId ? String(posBranchId) : '',
    true,
  );
  const selectedWarehouseId = branchWarehouses[0]?.id ?? null;

  const branchData = useMemo(() => {
    const branch = userBranch || currentBranch;
    if (!branch) return null;

    return {
      id: branch.id,
      name: branch.name,
      nameAr: branch.name_ar || branch.name,
      phone: branchDetails?.phone || null,
      address: branchDetails?.address || null,
      addressAr: branchDetails?.address_ar || branchDetails?.address || null
    };
  }, [userBranch, currentBranch, branchDetails]);
  // ==================== Tax Logic ====================
  const getActiveTax = () => {
    if (!taxRates || taxRates.length === 0) return null;
    const activeTaxes = taxRates.filter(tax => tax.active === true);
    if (activeTaxes.length === 0) return null;
    return activeTaxes.find(tax => tax.default === true) || activeTaxes[0];
  };

  const activeTax = getActiveTax();
  const taxRate = Number(activeTax?.rate ?? 0);

  // ==================== Offline Mode Management ====================
  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      toast({
        title: language === 'ar' ? 'تم الاتصال بالإنترنت' : 'Back online',
        description: language === 'ar' ? 'سيتم مزامنة البيانات تلقائياً' : 'Data will sync automatically',
      });
      checkUnsyncedOrders();
      loadOfflineStats();
      syncOfflineOrders();
    };

    const handleOffline = () => {
      setIsOffline(true);
      toast({
        title: language === 'ar' ? 'أنت الآن في وضع عدم الاتصال' : 'You are offline',
        description: language === 'ar'
          ? 'سيتم حفظ الفواتير محلياً ومزامنتها لاحقاً'
          : 'Invoices will be saved locally and synced later',
        variant: 'destructive',
      });
      loadOfflineStats();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    checkUnsyncedOrders();
    loadOfflineStats();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [language]);

  const loadOfflineStats = async () => {
    try {
      const stats = await getOfflineStats();
      setOfflineStats(stats);
    } catch (error) {
      console.error('Error loading offline stats:', error);
    }
  };

  const checkUnsyncedOrders = async () => {
    try {
      const orders = await getUnsyncedOrders();
      setUnsyncedCount(orders.length);
    } catch (error) {
      console.error('Error checking unsynced orders:', error);
      setUnsyncedCount(0);
    }
  };

  const syncOfflineOrders = async () => {
    if (!navigator.onLine) {
      toast({
        title: language === 'ar' ? 'لا يوجد اتصال بالإنترنت' : 'No internet connection',
        variant: 'destructive',
      });
      return;
    }

    setSyncing(true);
    try {
      const unsyncedOrders = await getUnsyncedOrders();

      if (unsyncedOrders.length === 0) {
        toast({
          title: language === 'ar' ? 'لا توجد طلبات للمزامنة' : 'No orders to sync',
        });
        return;
      }

      let successCount = 0;
      let failCount = 0;

      for (const order of unsyncedOrders) {
        try {
          await api.post('/invoice/store', {
            customer_id: parseInt(order.customer_id || '1'),
            items: order.items.map((item: any) => ({
              product_id: parseInt(item.id),
              quantity: item.quantity,
              price: item.price,
              color: item.colorName || null,
              size: item.sizeName || null,
              unit_id: item.unitId || null,
              color_id: item.colorId || null,
              offer_id: item.offer_id || null, // ✅ العرض اللي اتطبق وقت البيع
              discount_amount: Number((((item.price * item.quantity) * (item.discount_percentage || 0)) / 100).toFixed(2)),
            })),
            offline_sync: true, // السيرفر ما يفحصش وقت العرض لفواتير الأوفلاين
            payments: order.payments || [],
            subtotal: order.subtotal,
            tax: order.tax,
            total: order.total,
          });

          await markOrderSynced(order.id);
          successCount++;
        } catch (error) {
          failCount++;
        }
      }

      await checkUnsyncedOrders();
      await loadOfflineStats();

      toast({
        title: language === 'ar' ? 'تمت المزامنة' : 'Sync completed',
        description: language === 'ar'
          ? `تمت مزامنة ${successCount} طلب، فشل ${failCount}`
          : `${successCount} orders synced, ${failCount} failed`,
        variant: failCount > 0 ? 'destructive' : 'default',
      });
    } catch (error) {
      toast({
        title: language === 'ar' ? 'حدث خطأ في المزامنة' : 'Sync failed',
        variant: 'destructive',
      });
    } finally {
      setSyncing(false);
    }
  };

  // ==================== Data Fetching ====================
  const { data: categories, isLoading: categoriesLoading, isOffline: categoriesOffline } = useCategories();
  const { data: products, isLoading: productsLoading, isOffline: productsOffline } = useProducts(selectedCategory);

  const { data: barcodeProduct } = useProductByBarcode(searchQuery);

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);

    if (value.length >= 3) {
      setIsBarcodeScanning(true);

      if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = setTimeout(() => {
        setIsBarcodeScanning(false);
      }, 1000);
    } else {
      setIsBarcodeScanning(false);
    }
  };

  useEffect(() => {
    console.log('🔍 Barcode scan result:', {
      barcodeProduct,
      searchQuery,
    });

    if (barcodeProduct && barcodeProduct.id) {
      console.log('✅ Adding product to cart:', barcodeProduct.name);

      addToCart(barcodeProduct as Product);
      setSearchQuery('');

      toast({
        title: language === 'ar' ? 'تمت الإضافة' : 'Added to cart',
        description: language === 'ar'
          ? (barcodeProduct.name_ar || barcodeProduct.name)
          : barcodeProduct.name,
      });
    }
  }, [barcodeProduct]);

  // ==================== Data Transformation ====================
  const transformedCategories = useMemo(() => [
    { id: 'all', name: 'All', nameAr: 'الكل', icon: '🏷️' },
    ...(categories?.map(cat => ({
      id: cat.id,
      name: cat.name,
      nameAr: cat.name_ar || cat.name,
      icon: getIconEmoji(cat.icon)
    })) || [])
  ], [categories]);

  const transformedProducts = useMemo(() => {
    if (!products) return [];

    return products.map((prod: Product) => ({
      id: prod.id.toString(),
      name: prod.name,
      nameAr: prod.name_ar || prod.name,
      price: prod.price,
      sku: prod.sku,
      barcode: prod.barcode || '',
      stock: prod.stock || 0,
      category_id: prod.category_id,
      image_url: prod.image_url,
      imageUrl: prod.imageUrl,
      image: prod.image,
      hasVariants: prod.has_variants,
      units: prod.units || [],
      offer: pickDisplayOffer(offerByProduct.get(prod.id.toString()), Number(prod.price)),
    }));
  }, [products, offerByProduct]);

  useEffect(() => {
    setSearchQuery('');
    setIsBarcodeScanning(false);
  }, [selectedCategory]);

  // ==================== Cart Operations ====================
  const addToCart = (product: Product) => {
    // إذا كان المنتج عنده متغيرات، افتح نافذة اختيار المتغيرات
    if (product.units && product.units.length > 0) {
      setSelectedProductForVariant(product);
      setShowVariantSelector(true);
      return;
    }

    // إضافة منتج عادي (بدون متغيرات)
    setCartItems(prev => {
      const existing = prev.find(item => item.id === product.id && !item.variantId);
      if (existing) {
        // التحقق من المخزون قبل الزيادة
        if (existing.stock !== undefined && existing.quantity >= existing.stock) {
          toast({
            title: language === 'ar' ? 'الكمية المطلوبة غير متوفرة' : 'Quantity not available',
            description: language === 'ar'
              ? `الحد الأقصى ${existing.stock} قطعة فقط`
              : `Maximum ${existing.stock} items only`,
            variant: 'destructive',
          });
          return prev;
        }
        return prev.map(item =>
          item.id === product.id && !item.variantId
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [...prev, {
        id: product.id,
        name: product.name,
        nameAr: product.name_ar || product.name,
        price: product.price,
        quantity: 1,
        sku: product.sku,
        stock: product.stock,
        discount_percentage: 0, // ✅ initialize discount
      }];
    });
  };

  const addVariantToCart = (variant: {
    productId: string;
    unitId: number;
    colorId: number;
    size: string;
    color: string;
    price: number;
    sku: string;
    stock: number;
  }) => {
    if (!selectedProductForVariant) return;

    const variantId = `${selectedProductForVariant.id}-${variant.unitId}-${variant.colorId}`;

    setCartItems(prev => {
      const existing = prev.find(item => item.variantId === variantId);
      if (existing) {
        // التحقق من المخزون قبل الزيادة
        if (existing.stock !== undefined && existing.quantity >= existing.stock) {
          toast({
            title: language === 'ar' ? 'الكمية المطلوبة غير متوفرة' : 'Quantity not available',
            variant: 'destructive',
          });
          return prev;
        }
        return prev.map(item =>
          item.variantId === variantId
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [...prev, {
        id: selectedProductForVariant.id,
        variantId: variantId,
        name: selectedProductForVariant.name,
        nameAr: selectedProductForVariant.name_ar || selectedProductForVariant.name,
        price: variant.price,
        quantity: 1,
        sku: variant.sku,
        sizeName: variant.size,
        colorName: variant.color,
        unitId: variant.unitId,
        colorId: variant.colorId,
        stock: variant.stock,
        discount_percentage: 0, // ✅ initialize discount
      }];
    });

    setShowVariantSelector(false);
    setSelectedProductForVariant(null);
  };

  const updateQuantity = (itemKey: string, quantity: number, variantId?: string) => {
    if (quantity < 1) {
      removeItem(itemKey, variantId);
    } else {
      setCartItems(prev =>
        prev.map(item => {
          const match = variantId
            ? item.variantId === variantId
            : item.id === itemKey && !item.variantId;
          if (match) {
            // التحقق من المخزون
            if (item.stock !== undefined && quantity > item.stock) {
              toast({
                title: language === 'ar' ? 'الكمية المطلوبة غير متوفرة' : 'Quantity not available',
                description: language === 'ar'
                  ? `الحد الأقصى ${item.stock} قطعة فقط`
                  : `Maximum ${item.stock} items only`,
                variant: 'destructive',
              });
              return item;
            }
            return { ...item, quantity };
          }
          return item;
        })
      );
    }
  };

  const removeItem = (itemKey: string, variantId?: string) => {
    setCartItems(prev => prev.filter(item => {
      if (variantId) {
        return item.variantId !== variantId;
      }
      return !(item.id === itemKey && !item.variantId);
    }));
  };

  const clearCart = () => {
    setCartItems([]);
    setRedeemedLoyaltyPoints(0);
  };

  const holdOrder = () => {
    if (cartItems.length === 0) return;

    const subtotal = calculateSubtotalAfterItemDiscounts();
    const tax = (subtotal * taxRate) / 100;
    const total = subtotal + tax;

    const newHeldOrder: HeldOrder = {
      id: `HOLD-${Date.now()}`,
      items: [...rawCartItems], // ✅ الخام: العرض يتحسب من جديد عند الاسترجاع
      total,
      heldAt: new Date()
    };

    setHeldOrders(prev => [...prev, newHeldOrder]);
    setCartItems([]);
    setRedeemedLoyaltyPoints(0);

    toast({
      title: language === 'ar' ? 'تم تعليق الطلب' : 'Order held',
      description: language === 'ar' ? `رقم الطلب: ${newHeldOrder.id.slice(-4)}` : `Order #${newHeldOrder.id.slice(-4)}`
    });
  };

  const restoreOrder = (order: HeldOrder) => {
    setCartItems(order.items);
    setHeldOrders(prev => prev.filter(o => o.id !== order.id));
  };

  const deleteHeldOrder = (orderId: string) => {
    setHeldOrders(prev => prev.filter(o => o.id !== orderId));
  };

  // ✅ دالة خصم المنتج
  const handleItemDiscountChange = (itemId: string, percentage: number, variantId?: string) => {
    setCartItems(prev => prev.map(item => {
      const match = variantId
        ? item.variantId === variantId
        : item.id === itemId && !item.variantId;
      if (match) {
        return { ...item, discount_percentage: percentage };
      }
      return item;
    }));
  };

  // ✅ دالة خصم الفاتورة
  const handleInvoiceDiscountChange = (percentage: number, amount: number) => {
    setInvoiceDiscountPercentage(percentage);
    setInvoiceDiscountAmount(amount);
  };

  // ==================== Calculations ====================
  const calculateSubtotalAfterItemDiscounts = () => {
    return cartItems.reduce((sum, item) => {
      const itemTotal = item.price * item.quantity;
      const discountRate = (item.discount_percentage || 0) / 100;
      return sum + (itemTotal * (1 - discountRate));
    }, 0);
  };

  const calculateSubtotal = () => cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const calculateItemDiscountsTotal = () => {
    return cartItems.reduce((sum, item) => {
      const itemTotal = item.price * item.quantity;
      const discountRate = (item.discount_percentage || 0) / 100;
      return sum + (itemTotal * discountRate);
    }, 0);
  };

  const calculateSubtotalAfterAllDiscounts = () => {
    const afterItemDiscounts = calculateSubtotalAfterItemDiscounts();
    const invoiceDiscount = (afterItemDiscounts * invoiceDiscountPercentage) / 100;
    return afterItemDiscounts - invoiceDiscount;
  };

  const calculateTax = () => (calculateSubtotalAfterAllDiscounts() * taxRate) / 100;
  const calculateTotal = () => calculateSubtotalAfterAllDiscounts() + calculateTax();
  const calculateLoyaltyDiscount = () => Number(Math.min(
    calculateTotal(),
    calculateTotal() * redeemedLoyaltyPoints * Number(loyaltySettings?.point_value || 0) / 100
  ).toFixed(2));
  const calculatePayableTotal = () => Math.max(0, Number((calculateTotal() - calculateLoyaltyDiscount()).toFixed(2)));

  // ==================== Payment Handlers ====================
  const handlePaymentComplete = async (payments: { method: string; amount: number }[], invoiceNum?: string) => {
    const finalInvoiceNumber = invoiceNum || invoiceNumber || `INV-${format(new Date(), 'yyyyMMdd')}-${Math.floor(Math.random() * 10000)}`;

    if (invoiceNum) {
      setInvoiceNumber(invoiceNum);
    }

    const orderData = {
      items: cartItems.map(item => ({
        ...item,
        discount_percentage: item.discount_percentage || 0,
        item_total: (item.price * item.quantity) * (1 - (item.discount_percentage || 0) / 100)
      })),
      invoice_number: finalInvoiceNumber,
      subtotal: calculateSubtotal(),
      item_discounts_total: calculateItemDiscountsTotal(),
      invoice_discount_percentage: invoiceDiscountPercentage,
      invoice_discount_amount: invoiceDiscountAmount,
      subtotal_after_discounts: calculateSubtotalAfterAllDiscounts(),
      tax: calculateTax(),
      total: calculateTotal(),
      customer_id: selectedCustomer?.id,
      delivery_id: selectedDelivery?.id,
      sales_rep_id: selectedSalesRep?.id,
      shift_id: currentShift?.id,
      payments
    };

    console.log('📦 Order Data:', orderData);

    if (!navigator.onLine || isOffline) {
      try {
        const orderId = await saveOrderOffline({
          ...orderData,
          subtotal: calculateSubtotal(),
          tax: calculateTax(),
          total: calculateTotal(),
          customer_id: selectedCustomer?.id,
          delivery_id: selectedDelivery?.id,
          payment_method: payments[0]?.method,
          payments
        });

        if (orderId) {
          await checkUnsyncedOrders();
          await loadOfflineStats();

          toast({
            title: language === 'ar' ? 'تم حفظ الطلب محلياً' : 'Order saved locally',
            description: language === 'ar'
              ? `رقم الطلب: ${orderId.slice(-8)}`
              : `Order #: ${orderId.slice(-8)}`,
          });
        }
      } catch (error) {
        toast({
          title: language === 'ar' ? 'حدث خطأ في حفظ الطلب' : 'Error saving order',
          variant: 'destructive',
        });
      }
    } else {
      // TODO: إرسال الطلب للـ API
      toast({
        title: language === 'ar' ? 'تمت العملية بنجاح' : 'Payment successful',
        description: language === 'ar'
          ? `المبلغ: ${formatCurrency(calculateTotal())}`
          : `Amount: ${formatCurrency(calculateTotal())}`
      });
    }

    setShowPayment(false);
    setCartItems([]);
    setSelectedCustomer(null);
    setSelectedDelivery(null);
    setInvoiceDiscountPercentage(0);
    setInvoiceDiscountAmount(0);
  };

  // ==================== Delivery Selection Handler ====================
  const handleSelectDelivery = (delivery: DeliveryMan | null) => {
    if (delivery) {
      setSelectedDelivery({
        id: String(delivery.id),
        name: delivery.name,
        nameAr: delivery.nameAr || delivery.name,
        phone: delivery.phone || ''
      });
    } else {
      setSelectedDelivery(null);
    }
  };

  // ==================== UI Handlers ====================
  const handleLogout = async () => {
    await signOut(); // الدالة هتتعامل مع كل حاجة (كوكيز، تخزين محلي، توجيه)
  };


  const handleFocusSearch = useCallback(() => {
    searchInputRef.current?.focus();
  }, []);

  const handleCloseAllModals = useCallback(() => {
    if (showPayment) setShowPayment(false);
    else if (showHeldOrders) setShowHeldOrders(false);
    else if (showCustomerSelector) setShowCustomerSelector(false);
    else if (showDeliverySelector) setShowDeliverySelector(false);
    else if (showReturns) setShowReturns(false);
    else if (showShiftPanel) setShowShiftPanel(false);
    else if (showVariantSelector) setShowVariantSelector(false);
  }, [showPayment, showHeldOrders, showCustomerSelector, showDeliverySelector, showReturns, showShiftPanel, showVariantSelector]);

  const handleIncreaseQuantity = useCallback(() => {
    if (cartItems.length > 0) {
      const index = selectedCartItemIndex >= 0 ? selectedCartItemIndex : cartItems.length - 1;
      const item = cartItems[index];
      if (item) {
        updateQuantity(item.id, item.quantity + 1, item.variantId);
      }
    }
  }, [cartItems, selectedCartItemIndex]);

  const handleDecreaseQuantity = useCallback(() => {
    if (cartItems.length > 0) {
      const index = selectedCartItemIndex >= 0 ? selectedCartItemIndex : cartItems.length - 1;
      const item = cartItems[index];
      if (item) {
        updateQuantity(item.id, item.quantity - 1, item.variantId);
      }
    }
  }, [cartItems, selectedCartItemIndex]);

  // ==================== Keyboard Shortcuts ====================
  const isAnyModalOpen = showPayment || showHeldOrders || showCustomerSelector || showDeliverySelector || showReturns || showShiftPanel || showVariantSelector;

  const posShortcuts = getPOSShortcuts({
    onPay: () => cartItems.length > 0 && setShowPayment(true),
    onHold: holdOrder,
    onClearCart: clearCart,
    onFocusSearch: handleFocusSearch,
    onShowHeldOrders: () => setShowHeldOrders(true),
    onShowCustomer: () => setShowCustomerSelector(true),
    onShowDelivery: () => setShowDeliverySelector(true),
    onShowReturns: () => setShowReturns(true),
    onShowShift: () => setShowShiftPanel(true),
    onGoHome: () => navigate('/'),
    onEscape: handleCloseAllModals,
    onIncreaseQuantity: handleIncreaseQuantity,
    onDecreaseQuantity: handleDecreaseQuantity,
  });

  usePOSKeyboardShortcuts(posShortcuts, !isAnyModalOpen);

  const isLoading = categoriesLoading || productsLoading;

  // ==================== Render ====================
  return (
    <TooltipProvider delayDuration={300}>
      <div className="h-screen flex flex-col bg-background overflow-hidden">
        {/* POS Header */}
        <header className="h-14 bg-sidebar flex items-center justify-between px-4 flex-shrink-0">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-5 w-5 text-white" />
              <h1 className="text-xl font-bold text-white">
                {language === 'ar' ? 'نقطة البيع' : 'Point of Sale'}
              </h1>
            </div>

            {/* Offline/Online Status */}
            <div className={cn(
              "flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium",
              isOffline ? "bg-red-500/20 text-red-400" : "bg-green-500/20 text-green-400"
            )}>
              {isOffline ? <WifiOff size={14} /> : <Wifi size={14} />}
              <span>{isOffline ? (language === 'ar' ? 'بدون نت' : 'Offline') : (language === 'ar' ? 'متصل' : 'Online')}</span>
            </div>

            {/* Branch Info */}
            {(userBranch || currentBranch) && (
              <div className="flex items-center gap-1.5 px-3 py-1 bg-primary/20 text-primary rounded-full text-sm font-medium">
                <Building2 size={14} />
                <span>
                  {userBranch
                    ? (language === 'ar' && userBranch.name_ar ? userBranch.name_ar : userBranch.name)
                    : currentBranch
                      ? (language === 'ar' && currentBranch.name_ar ? currentBranch.name_ar : currentBranch.name)
                      : null
                  }
                </span>
              </div>
            )}

            {/* User Info */}
            <div className="flex items-center gap-2 px-3 py-1 bg-gray-50 rounded-xl shadow-sm">
              <div className="w-5 h-5 flex items-center justify-center rounded-full bg-blue-500 text-white">
                <User size={18} />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-semibold text-gray-800">{user?.name}</span>
              </div>
            </div>

            {currentShift && (
              <span className="px-2 py-1 bg-violet-500/20 text-violet-400 rounded text-xs font-medium">
                {language === 'ar' ? 'الوردية نشطة' : 'Shift Active'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {/* Quick Action Buttons */}
            <div className="flex items-center gap-1.5 me-2 border-e border-white/20 pe-3">
              {/* Sync Button */}
              {unsyncedCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={syncOfflineOrders}
                  disabled={syncing || isOffline}
                  className="text-blue-400 hover:text-blue-300 hover:bg-blue-500/20 relative gap-1.5 px-2"
                >
                  <RefreshCw size={16} className={syncing ? 'animate-spin' : ''} />
                  <span className="text-xs font-medium">{language === 'ar' ? 'مزامنة' : 'Sync'}</span>
                  <span className="absolute -top-1 -end-1 w-4 h-4 bg-blue-500 text-white text-[10px] rounded-full flex items-center justify-center font-bold">
                    {unsyncedCount}
                  </span>
                </Button>
              )}

              {/* Held Orders */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowHeldOrders(true)}
                className="text-amber-400 hover:text-amber-300 hover:bg-amber-500/20 relative gap-1.5 px-2"
              >
                <Clock size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'المعلقة' : 'Held'}</span>
                {heldOrders.length > 0 && (
                  <span className="absolute -top-1 -end-1 w-4 h-4 bg-warning text-warning-foreground text-[10px] rounded-full flex items-center justify-center font-bold">
                    {heldOrders.length}
                  </span>
                )}
              </Button>

              {/* Customer */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowCustomerSelector(true)}
                className={cn(
                  "gap-1.5 px-2",
                  selectedCustomer
                    ? "text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/20"
                    : "text-cyan-400/70 hover:text-cyan-300 hover:bg-cyan-500/20"
                )}
              >
                <User size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'العميل' : 'Customer'}</span>
              </Button>

              {/* Delivery Man Button */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowDeliverySelector(true)}
                className={cn(
                  "gap-1.5 px-2",
                  selectedDelivery
                    ? "text-orange-400 hover:text-orange-300 hover:bg-orange-500/20"
                    : "text-orange-400/70 hover:text-orange-300 hover:bg-orange-500/20"
                )}
              >
                <Truck size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'التوصيل' : 'Delivery'}</span>
                {selectedDelivery && (
                  <span className="absolute -top-1 -end-1 w-2 h-2 bg-orange-500 rounded-full" />
                )}
              </Button>

              {/* Sales Rep */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowSalesRepSelector(true)}
                className={cn(
                  "gap-1.5 px-2",
                  selectedSalesRep
                    ? "text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/20"
                    : "text-emerald-400/70 hover:text-emerald-300 hover:bg-emerald-500/20"
                )}
              >
                <UserCheck size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'مندوب المبيعات' : 'Sales Rep'}</span>
                {selectedSalesRep && (
                  <span className="absolute -top-1 -end-1 w-2 h-2 bg-emerald-500 rounded-full" />
                )}
              </Button>

              {/* Returns */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowReturns(true)}
                className="text-rose-400 hover:text-rose-300 hover:bg-rose-500/20 gap-1.5 px-2"
              >
                <RotateCcw size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'مرتجع' : 'Returns'}</span>
              </Button>

              {/* Shift */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowShiftPanel(true)}
                className={cn(
                  "gap-1.5 px-2",
                  currentShift
                    ? "text-violet-400 hover:text-violet-300 hover:bg-violet-500/20"
                    : "text-violet-400/70 hover:text-violet-300 hover:bg-violet-500/20"
                )}
              >
                <DollarSign size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'الوردية' : 'Shift'}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOpenExpenseOnShiftPanel(true);
                  setShowShiftPanel(true);
                }}
                disabled={!currentShift}
                className="gap-1.5 px-2 text-orange-400 hover:text-orange-300 hover:bg-orange-500/20 disabled:opacity-40"
              >
                <TrendingDown size={16} />
                <span className="text-xs font-medium">{language === 'ar' ? 'مصروفات' : 'Expenses'}</span>
              </Button>
            </div>

            {/* Selected Customer Display */}
            {selectedCustomer && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-white/10 rounded-lg">
                <span className="text-white/90 text-sm">
                  {language === 'ar' ? selectedCustomer.name_ar || selectedCustomer.name : selectedCustomer.name}
                </span>
                <div className="flex items-center gap-1">
                  <Crown size={14} className="text-warning" />
                  <span className="text-warning font-semibold text-xs">
                    {selectedCustomer.loyalty_points || 0}
                  </span>
                </div>
              </div>
            )}

            {/* Selected Delivery Display */}
            {selectedDelivery && (
              <div className="flex items-center gap-1 px-3 py-1.5 bg-white/10 rounded-lg">
                <span className="text-white/90 text-sm">
                  {language === 'ar' ? selectedDelivery.nameAr : selectedDelivery.name}
                </span>
              </div>
            )}

            {/* Selected Sales Rep Display */}
            {selectedSalesRep && (
              <div className="flex items-center gap-1 px-3 py-1.5 bg-white/10 rounded-lg">
                <span className="text-white/90 text-sm">{selectedSalesRep.name}</span>
                {selectedSalesRep.commission_rate && (
                  <span className="text-xs bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded">
                    {selectedSalesRep.commission_rate}%
                  </span>
                )}
              </div>
            )}

            {/* Offline Stats Button */}
            {isOffline && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowOfflineStats(!showOfflineStats)}
                    className="text-amber-400 hover:text-amber-300 hover:bg-amber-500/20"
                  >
                    <AlertCircle size={18} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <span>{language === 'ar' ? 'إحصائيات محلية' : 'Offline Stats'}</span>
                </TooltipContent>
              </Tooltip>
            )}

            {/* Home */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link to="/">
                  <Button variant="ghost" size="sm" className="text-white/80 hover:text-white hover:bg-white/10">
                    <Home size={20} />
                  </Button>
                </Link>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="bg-card border border-border">
                <span>{language === 'ar' ? 'الرئيسية' : 'Home'} (F12)</span>
              </TooltipContent>
            </Tooltip>

            {/* Logout */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleLogout}
                  className="text-white/80 hover:text-white hover:bg-white/10"
                >
                  <LogOut size={20} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="bg-card border border-border">
                <span>{language === 'ar' ? 'خروج' : 'Logout'}</span>
              </TooltipContent>
            </Tooltip>
          </div>
        </header>

        {/* Main Content */}
        <div className="flex-1 flex overflow-hidden">
          {/* Products Section */}
          <div className="flex-1 flex flex-col p-4 overflow-hidden">
            <div className="space-y-3 mb-4 flex-shrink-0">
              <div className="relative flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={20} />
                  <Input
                    ref={searchInputRef}
                    type="text"
                    placeholder={language === 'ar' ? 'بحث بالاسم، الباركود، أو SKU...' : 'Search by name, barcode, or SKU...'}
                    value={searchQuery}
                    onChange={handleSearchChange}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && searchQuery.length >= 3) {
                        setIsBarcodeScanning(true);
                      }
                    }}
                    className="ps-10 pe-10 h-12 text-base"
                  />
                  <Barcode className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={20} />
                </div>

                {searchQuery.length >= 3 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setIsBarcodeScanning(true)}
                    className="h-12 px-4"
                  >
                    <Barcode size={18} className="me-1" />
                    {language === 'ar' ? 'إضافة' : 'Add'}
                  </Button>
                )}
              </div>

              {isBarcodeScanning && (
                <div className="flex items-center gap-1 text-xs text-green-500">
                  <Loader2 size={12} className="animate-spin" />
                  <span>{language === 'ar' ? 'جاري معالجة الباركود...' : 'Processing barcode...'}</span>
                </div>
              )}

              {categoriesOffline && (
                <div className="flex items-center gap-1 text-xs text-amber-500">
                  <WifiOff size={12} />
                  <span>{language === 'ar' ? 'الفئات من الذاكرة المحلية' : 'Categories from offline storage'}</span>
                </div>
              )}

              <POSCategories
                categories={transformedCategories}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
              />
            </div>

            {/* Offline Stats Panel */}
            {showOfflineStats && offlineStats && (
              <Card className="mb-4 border-amber-200 bg-amber-50/50 dark:bg-amber-950/20">
                <CardContent className="p-3">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="font-medium text-sm flex items-center gap-1">
                      <AlertCircle size={14} className="text-amber-600" />
                      {language === 'ar' ? 'إحصائيات محلية' : 'Offline Stats'}
                    </h4>
                    <Badge variant="outline" className="text-xs">
                      {format(new Date(offlineStats.lastUpdated), 'HH:mm')}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{language === 'ar' ? 'منتجات' : 'Products'}:</span>
                      <span className="font-medium">{offlineStats.products}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{language === 'ar' ? 'عملاء' : 'Customers'}:</span>
                      <span className="font-medium">{offlineStats.customers}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{language === 'ar' ? 'فئات' : 'Categories'}:</span>
                      <span className="font-medium">{offlineStats.categories}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{language === 'ar' ? 'غير متزامنة' : 'Unsynced'}:</span>
                      <span className="font-medium text-amber-600">{offlineStats.unsyncedOrders}</span>
                    </div>
                  </div>
                  {unsyncedCount > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={syncOfflineOrders}
                      disabled={syncing}
                      className="w-full mt-2 h-7 text-xs"
                    >
                      {syncing ? (
                        <Loader2 className="h-3 w-3 animate-spin mr-1" />
                      ) : (
                        <RefreshCw className="h-3 w-3 mr-1" />
                      )}
                      {language === 'ar' ? 'مزامنة' : 'Sync Now'}
                    </Button>
                  )}
                </CardContent>
              </Card>
            )}

            <div className="flex-1 overflow-y-auto">
              {isLoading ? (
                <div className="flex items-center justify-center h-full">
                  <Loader2 className="w-8 h-8 animate-spin text-primary" />
                </div>
              ) : (
                <>
                  {productsOffline && (
                    <div className="mb-2 flex items-center gap-1 text-xs text-amber-500">
                      <WifiOff size={12} />
                      <span>{language === 'ar' ? 'المنتجات من الذاكرة المحلية' : 'Products from offline storage'}</span>
                    </div>
                  )}
                  <POSProductGrid
                    products={transformedProducts}
                    onAddToCart={addToCart}
                    searchQuery={searchQuery}
                    selectedCategory={selectedCategory}
                  />
                </>
              )}
            </div>
          </div>

          {/* Cart Section */}
          <div className="w-[380px] p-4 ps-0 flex-shrink-0">
            <POSCart
              items={cartItems}
              onUpdateQuantity={updateQuantity}
              onRemoveItem={removeItem}
              onClearCart={clearCart}
              onHoldOrder={holdOrder}
              onPay={() => setShowPayment(true)}
              heldOrdersCount={heldOrders.length}
              invoiceDiscountPercentage={invoiceDiscountPercentage}
              invoiceDiscountAmount={invoiceDiscountAmount}
              onInvoiceDiscountChange={handleInvoiceDiscountChange}
              onItemDiscountChange={handleItemDiscountChange}
              customer={selectedCustomer}
              loyaltyPointValue={Number(loyaltySettings?.point_value || 0)}
              redeemedLoyaltyPoints={redeemedLoyaltyPoints}
              onRedeemedLoyaltyPointsChange={setRedeemedLoyaltyPoints}
              isOffline={isOffline}
            />
          </div>
        </div>

        {/* Shortcuts Bar */}
        <POSShortcutsBar
          onPay={() => cartItems.length > 0 && setShowPayment(true)}
          onHold={holdOrder}
          onClearCart={clearCart}
          onShowHeldOrders={() => setShowHeldOrders(true)}
          onShowCustomer={() => setShowCustomerSelector(true)}
          onShowDelivery={() => setShowDeliverySelector(true)}
          onShowReturns={() => setShowReturns(true)}
          onShowShift={() => setShowShiftPanel(true)}
          onFocusSearch={handleFocusSearch}
          onGoHome={() => navigate('/')}
          cartItemsCount={cartItems.length}
          heldOrdersCount={heldOrders.length}
          hasShift={!!currentShift}
        />

        {/* Modals */}
        <POSPaymentModal
          isOpen={showPayment}
          onClose={() => setShowPayment(false)}
          total={calculatePayableTotal()}
          invoiceTotal={calculateTotal()}
          redeemedLoyaltyPoints={redeemedLoyaltyPoints}
          loyaltyPointValue={Number(loyaltySettings?.point_value || 0)}
          pointsPerReward={Number(loyaltySettings?.points || 0)}
          subtotal={calculateSubtotalAfterAllDiscounts()}
          tax={calculateTax()}
          cartItems={cartItems}
          onComplete={(payments, invoiceNum) => {
            console.log('📄 Invoice Number from modal:', invoiceNum);
            handlePaymentComplete(payments, invoiceNum);
          }}
          customer={selectedCustomer ? {
            id: selectedCustomer.id,
            name: selectedCustomer.name,
            loyalty_points: selectedCustomer.loyalty_points
          } : null}
          deliveryPerson={selectedDelivery ? {
            id: selectedDelivery.id,
            name: selectedDelivery.name
          } : null}
          salesRepresentative={selectedSalesRep ? {
            id: selectedSalesRep.id,
            name: selectedSalesRep.name,
            commission_rate: selectedSalesRep.commission_rate
          } : null}
          shiftId={currentShift?.id || null}
          branchId={branchData?.id || null}
          branchName={branchData?.name}
          branchNameAr={branchData?.nameAr}
          branchPhone={branchData?.phone}
          branchAddress={branchData?.address}
          branchAddressAr={branchData?.addressAr}
          companyInfo={{
            name: user?.name || 'متجرك',
            nameAr: user?.name,
            logo: user?.logoUrl,
            address: user?.address,
            addressAr: user?.address,
            phone: user?.phone,
            email: user?.email,
            tax_id: user?.tax_id,
            commercial_register: user?.commercial_register,
            website: user?.website,
            currency: user?.currency || 'YER'
          }}
          invoiceDiscountPercentage={invoiceDiscountPercentage}
          invoiceDiscountAmount={invoiceDiscountAmount}
          itemDiscountsTotal={calculateItemDiscountsTotal()}
        />

        <POSHeldOrders
          isOpen={showHeldOrders}
          onClose={() => setShowHeldOrders(false)}
          orders={heldOrders}
          onRestoreOrder={restoreOrder}
          onDeleteOrder={deleteHeldOrder}
        />

        {selectedProductForVariant && (
          <POSVariantSelector
            isOpen={showVariantSelector}
            onClose={() => {
              setShowVariantSelector(false);
              setSelectedProductForVariant(null);
            }}
            product={selectedProductForVariant}
            warehouseId={selectedWarehouseId}
            onSelectVariant={addVariantToCart}
          />
        )}

        <POSCustomerSelector
          isOpen={showCustomerSelector}
          onClose={() => setShowCustomerSelector(false)}
          onSelectCustomer={setSelectedCustomer}
          selectedCustomer={selectedCustomer}
        />

        {showSalesRepSelector && (
          <POSSalesRepSelector
            isOpen={showSalesRepSelector}
            onClose={() => setShowSalesRepSelector(false)}
            onSelectRep={setSelectedSalesRep}
            selectedRep={selectedSalesRep}
            branchId={userBranch?.id || currentBranch?.id}
          />
        )}

        <POSDeliverySelector
          isOpen={showDeliverySelector}
          onClose={() => setShowDeliverySelector(false)}
          onSelectDelivery={handleSelectDelivery}
          selectedDelivery={selectedDelivery ? {
            id: Number(selectedDelivery.id),
            name: selectedDelivery.name,
            nameAr: selectedDelivery.nameAr,
            phone: selectedDelivery.phone,
            vehicle_type: ''
          } : null}
        />

        <Dialog open={showShiftPanel} onOpenChange={(open) => {
          setShowShiftPanel(open);
          if (!open) setOpenExpenseOnShiftPanel(false);
        }}>
          <DialogContent className="sm:max-w-md">
            <POSShiftManagement
              onShiftChange={setCurrentShift}
              openExpenseOnLoad={openExpenseOnShiftPanel}
              onExpenseDialogOpened={() => setOpenExpenseOnShiftPanel(false)}
            />
          </DialogContent>
        </Dialog>

        <POSReturns
          isOpen={showReturns}
          onClose={() => setShowReturns(false)}
          currentShiftId={currentShift?.id}
          onReturnComplete={(amount) => {
            toast({
              title: language === 'ar' ? 'تم الإرجاع' : 'Return completed',
              description: `${amount.toLocaleString()} ${language === 'ar' ? 'ر.ي' : 'YER'}`
            });
          }}
        />
      </div>
    </TooltipProvider>
  );
};

// ==================== Helper Functions ====================
function getIconEmoji(iconName: string | null): string {
  const iconMap: Record<string, string> = {
    'Smartphone': '📱',
    'Shirt': '👔',
    'Coffee': '☕',
    'Home': '🏠',
    'Dumbbell': '🏋️',
    'Package': '📦',
  };
  return iconMap[iconName || ''] || '📦';
}

export default POS;
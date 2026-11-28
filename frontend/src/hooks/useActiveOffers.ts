import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';

export interface ActiveOffer {
    id: number;
    name: string;
    name_ar: string | null;
    description?: string | null;
    discount_type: 'percentage' | 'fixed';
    discount_value: number;
    min_quantity: number;
    start_at: string | null;
    end_at: string | null;
    remaining_uses: number | null;
    product_ids: number[];
}

const CACHE_KEY = 'pos_active_offers';
const MAX_QTY = Number.MAX_SAFE_INTEGER;

/** خصم الوحدة الواحدة (بالمبلغ) - نفس منطق Offer::unitDiscount في الباك إند */
export const unitOfferDiscount = (offer: ActiveOffer, price: number, qty: number): number => {
    if (price <= 0 || qty < Math.max(1, offer.min_quantity)) return 0;
    const value = Number(offer.discount_value) || 0;
    const d =
        offer.discount_type === 'percentage'
            ? (price * Math.min(100, value)) / 100
            : Math.min(price, value);
    return Math.round(d * 100) / 100;
};

/** نسبة الخصم المكافئة (بتتحول لنسبة عشان السلة شغالة بـ discount_percentage) */
export const offerPercent = (offer: ActiveOffer, price: number, qty: number): number =>
    price > 0 ? (unitOfferDiscount(offer, price, qty) / price) * 100 : 0;

/** أفضل عرض (أعلى خصم) من قائمة عروض لسعر وكمية معينين */
export const pickBestOffer = (
    offers: ActiveOffer[] | undefined,
    price: number,
    qty: number,
): ActiveOffer | null => {
    if (!offers?.length) return null;
    let best: ActiveOffer | null = null;
    let bestDiscount = 0;
    for (const o of offers) {
        const d = unitOfferDiscount(o, price, qty);
        if (d > bestDiscount) {
            best = o;
            bestDiscount = d;
        }
    }
    return best;
};

/** للعرض في الشبكة: العرض السارى على كمية 1 لو موجود، وإلا أفضل عرض بالكمية */
export const pickDisplayOffer = (offers: ActiveOffer[] | undefined, price: number): ActiveOffer | null =>
    pickBestOffer(offers, price, 1) ?? pickBestOffer(offers, price, MAX_QTY);

const readCache = (): ActiveOffer[] => {
    try {
        return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]');
    } catch {
        return [];
    }
};

export const useActiveOffers = () => {
    const { data = [], refetch } = useQuery<ActiveOffer[]>({
        queryKey: ['active-offers'],
        queryFn: async () => {
            try {
                const res = await api.get('/offers/active');
                const list: ActiveOffer[] = res.data?.data ?? [];
                try {
                    localStorage.setItem(CACHE_KEY, JSON.stringify(list));
                } catch {
                    /* ignore */
                }
                return list;
            } catch {
                // وضع أوفلاين / خطأ شبكة: نستخدم آخر نسخة محفوظة
                return readCache();
            }
        },
        refetchInterval: 60_000,
        refetchOnWindowFocus: true,
        staleTime: 30_000,
    });

    // tick كل 30 ثانية: العرض يبدأ/يخلص في وقته بالظبط حتى قبل ما الـ refetch يحصل
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(t);
    }, []);

    const offerByProduct = useMemo(() => {
        const map = new Map<string, ActiveOffer[]>();
        data
            .filter(
                (o) =>
                    (!o.start_at || new Date(o.start_at).getTime() <= now) &&
                    (!o.end_at || new Date(o.end_at).getTime() > now),
            )
            .forEach((o) =>
                o.product_ids.forEach((pid) => {
                    const key = String(pid);
                    map.set(key, [...(map.get(key) ?? []), o]);
                }),
            );
        return map;
    }, [data, now]);

    return { offers: data, offerByProduct, refetchOffers: refetch };
};
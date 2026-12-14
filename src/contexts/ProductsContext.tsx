'use client';

import { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import {
  PRODUCTS as DEFAULT_PRODUCTS,
  PRODUCT_CATEGORIES,
  INDUSTRIA_PRODUCTS,
  INDUSTRIA_CATEGORIES,
} from '@/lib/constants';
import { useAuth } from '@/contexts/AuthContext';

export interface ProductItem {
  code: string;
  label: string;
  color: string;
  emoji: string;
  category: string;
  active: boolean;
  custom: boolean;
  sort: number;
}

export interface ProductGroup {
  key: string;
  label: string;
  options: { value: string; label: string }[];
}

interface ProductsCtx {
  products: ProductItem[];
  map: Record<string, ProductItem>;
  groups: ProductGroup[];
  categories: { key: string; label: string }[];
  defaultProductCode: string;
  loading: boolean;
  refresh: () => Promise<void>;
}

const fallbackSegurosProducts: ProductItem[] = Object.entries(DEFAULT_PRODUCTS).map(
  ([code, p], i) => ({ code, ...p, active: true, custom: false, sort: i }),
);

const fallbackIndustriaProducts: ProductItem[] = Object.entries(INDUSTRIA_PRODUCTS).map(
  ([code, p], i) => ({ code, ...p, active: true, custom: true, sort: i }),
);

function buildMap(list: ProductItem[]) {
  return Object.fromEntries(list.map((p) => [p.code, p])) as Record<string, ProductItem>;
}

function buildGroups(list: ProductItem[], categories: { key: string; label: string }[]): ProductGroup[] {
  const knownKeys = new Set(categories.map((c) => c.key));
  const groups = categories
    .map((cat) => ({
      key: cat.key,
      label: cat.label,
      options: list
        .filter((p) => p.active && p.category === cat.key)
        .map((p) => ({ value: p.code, label: `${p.emoji} ${p.label}` })),
    }))
    .filter((g) => g.options.length > 0);

  const extraOptions = list
    .filter((p) => p.active && !knownKeys.has(p.category))
    .map((p) => ({ value: p.code, label: `${p.emoji} ${p.label}` }));

  if (extraOptions.length > 0) {
    groups.push({ key: '_OUTROS', label: 'Outros', options: extraOptions });
  }
  return groups;
}

const Ctx = createContext<ProductsCtx>({} as ProductsCtx);

export function ProductsProvider({ children }: { children: React.ReactNode }) {
  const { user, org } = useAuth();
  const isIndustria = org?.segment === 'INDUSTRIA_DISTRIBUIDORA';
  const categories = isIndustria ? INDUSTRIA_CATEGORIES : PRODUCT_CATEGORIES;
  const fallbackList = isIndustria ? fallbackIndustriaProducts : fallbackSegurosProducts;

  const [products, setProducts] = useState<ProductItem[]>(fallbackList);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/products');
      if (res.ok) {
        const { data } = await res.json();
        if (Array.isArray(data) && data.length) {
          setProducts(data);
        } else {
          setProducts(fallbackList);
        }
      }
    } catch {
      // mantém o fallback do segmento
    } finally {
      setLoading(false);
    }
  }, [fallbackList]);

  useEffect(() => {
    setProducts(fallbackList);
    refresh();
  }, [user?.id, org?.segment, fallbackList, refresh]);

  const defaultProductCode = useMemo(() => {
    const firstActive = products.find((p) => p.active);
    return firstActive?.code || (isIndustria ? 'FABRICACAO_PROPRIA' : 'AUTO');
  }, [products, isIndustria]);

  const value = useMemo<ProductsCtx>(
    () => ({
      products,
      map: buildMap(products),
      groups: buildGroups(products, categories),
      categories,
      defaultProductCode,
      loading,
      refresh,
    }),
    [products, categories, defaultProductCode, loading, refresh],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useProducts = () => useContext(Ctx);

import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  safeAddMoney,
  safeMultiplyMoney,
  safeRoundCurrency,
  safeSubtractMoney,
  safeSumMoney,
} from '../../shared/inventoryHelpers';
import { mergeSalesRecords } from '../../shared/salesAggregation';
import type {
  Business,
  BusinessMemberRole,
  BusinessPortfolioCurrencyGroup,
  BusinessPortfolioRow,
  BusinessPortfolioSummary,
  Expense,
  Income,
  Product,
  Sale,
  SupportedCurrency,
} from '../types/domain';

export function computeMultiBusinessPortfolio(params: {
  businesses: readonly Business[];
  rolesByBusinessId?: Record<string, BusinessMemberRole>;
  salesByBusinessId: Record<string, readonly Sale[]>;
  expensesByBusinessId: Record<string, readonly Expense[]>;
  incomesByBusinessId: Record<string, readonly Income[]>;
  productsByBusinessId: Record<string, readonly Product[]>;
}): BusinessPortfolioSummary {
  const rows: BusinessPortfolioRow[] = [];
  const currencyMap = new Map<SupportedCurrency, BusinessPortfolioCurrencyGroup>();

  for (const biz of params.businesses) {
    const sales = params.salesByBusinessId[biz.id] || [];
    const expenses = params.expensesByBusinessId[biz.id] || [];
    const incomes = params.incomesByBusinessId[biz.id] || [];
    const products = params.productsByBusinessId[biz.id] || [];

    const revenue = safeRoundCurrency(
      safeSumMoney(sales, (s) => Math.max(0, Number(s.totalAmount) || 0)),
    );
    const cogs = safeRoundCurrency(
      safeSumMoney(sales, (s) => Math.max(0, Number(s.totalCost) || 0)),
    );
    const otherIncome = safeRoundCurrency(
      safeSumMoney(incomes, (inc) => Math.max(0, Number(inc.amount) || 0)),
    );
    const totalExpenses = safeRoundCurrency(
      safeSumMoney(expenses, (exp) => Math.max(0, Number(exp.amount) || 0)),
    );
    const grossAndOther = safeAddMoney(safeSubtractMoney(revenue, cogs), otherIncome);
    const netProfit = safeRoundCurrency(safeSubtractMoney(grossAndOther, totalExpenses));
    const inventoryValue = safeRoundCurrency(
      safeSumMoney(products, (p) =>
        p.status === 'archived'
          ? 0
          : safeMultiplyMoney(Math.max(0, Number(p.costPrice) || 0), Math.max(0, Number(p.quantity) || 0)),
      ),
    );
    const receivables = safeRoundCurrency(
      safeSumMoney(sales, (s) => Math.max(0, Number(s.balanceDue) || 0)),
    );

    const row: BusinessPortfolioRow = {
      business: biz,
      role: params.rolesByBusinessId?.[biz.id] || 'owner',
      revenue,
      otherIncome,
      expenses: totalExpenses,
      cogs,
      netProfit,
      inventoryValue,
      productCount: products.filter((p) => p.status !== 'archived').length,
      salesCount: sales.length,
      receivables,
    };
    rows.push(row);

    const cur = biz.currency || 'TZS';
    const existingGroup = currencyMap.get(cur) || {
      currency: cur,
      businessCount: 0,
      totalRevenue: 0,
      totalOtherIncome: 0,
      totalExpenses: 0,
      totalNetProfit: 0,
      totalInventoryValue: 0,
      totalReceivables: 0,
      totalSalesCount: 0,
    };

    currencyMap.set(cur, {
      currency: cur,
      businessCount: existingGroup.businessCount + 1,
      totalRevenue: safeRoundCurrency(safeAddMoney(existingGroup.totalRevenue, revenue)),
      totalOtherIncome: safeRoundCurrency(safeAddMoney(existingGroup.totalOtherIncome, otherIncome)),
      totalExpenses: safeRoundCurrency(safeAddMoney(existingGroup.totalExpenses, totalExpenses)),
      totalNetProfit: safeRoundCurrency(safeAddMoney(existingGroup.totalNetProfit, netProfit)),
      totalInventoryValue: safeRoundCurrency(
        safeAddMoney(existingGroup.totalInventoryValue, inventoryValue),
      ),
      totalReceivables: safeRoundCurrency(safeAddMoney(existingGroup.totalReceivables, receivables)),
      totalSalesCount: existingGroup.totalSalesCount + sales.length,
    });
  }

  return {
    rows,
    currencyGroups: Array.from(currencyMap.values()).sort((a, b) => b.totalRevenue - a.totalRevenue),
    totalBusinesses: params.businesses.length,
    activeBusinesses: params.businesses.filter((b) => (b.status || 'active') === 'active').length,
    generatedAtIso: new Date().toISOString(),
  };
}

export async function fetchAccessibleBusinessesSummary(
  businesses: readonly Business[],
  rolesByBusinessId: Record<string, BusinessMemberRole> = {},
): Promise<BusinessPortfolioSummary> {
  const salesByBusinessId: Record<string, Sale[]> = {};
  const expensesByBusinessId: Record<string, Expense[]> = {};
  const incomesByBusinessId: Record<string, Income[]> = {};
  const productsByBusinessId: Record<string, Product[]> = {};

  await Promise.all(
    businesses.map(async (biz) => {
      const [subSalesSnap, topSalesSnap, expSnap, incSnap, prodSnap] = await Promise.all([
        getDocs(query(collection(db, 'businesses', biz.id, 'sales'), limit(500))).catch(() => null),
        getDocs(query(collection(db, 'sales'), where('businessId', '==', biz.id), limit(500))).catch(
          () => null,
        ),
        getDocs(query(collection(db, 'expenses'), where('businessId', '==', biz.id), limit(500))).catch(
          () => null,
        ),
        getDocs(query(collection(db, 'incomes'), where('businessId', '==', biz.id), limit(500))).catch(
          () => null,
        ),
        getDocs(query(collection(db, 'products'), where('businessId', '==', biz.id), limit(500))).catch(
          () => null,
        ),
      ]);

      const subSales = subSalesSnap ? subSalesSnap.docs.map((d) => d.data() as Sale) : [];
      const topSales = topSalesSnap ? topSalesSnap.docs.map((d) => d.data() as Sale) : [];
      salesByBusinessId[biz.id] = mergeSalesRecords(subSales, topSales);
      expensesByBusinessId[biz.id] = expSnap ? expSnap.docs.map((d) => d.data() as Expense) : [];
      incomesByBusinessId[biz.id] = incSnap ? incSnap.docs.map((d) => d.data() as Income) : [];
      productsByBusinessId[biz.id] = prodSnap ? prodSnap.docs.map((d) => d.data() as Product) : [];
    }),
  );

  return computeMultiBusinessPortfolio({
    businesses,
    rolesByBusinessId,
    salesByBusinessId,
    expensesByBusinessId,
    incomesByBusinessId,
    productsByBusinessId,
  });
}

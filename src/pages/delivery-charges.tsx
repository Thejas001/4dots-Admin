import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Select } from 'antd';
import ProtectedRoute from '@/components/ProtectedRoute';
import api from '@/lib/axios';
import { DELIVERY_CHARGES, DELIVERY_CHARGE_DEFAULT, DELIVERY_CHARGE_PRODUCT } from '@/config/api';
import { DeliveryChargeConfig, ProductDeliveryCharge, ServiceResponse } from '@/types/deliveryCharge';

type Product = {
  ProductID: number;
  ProductName: string;
};

type Message = { type: 'success' | 'error'; text: string } | null;

const MAX_CHARGE = 100000;

const formatInr = (value: number) =>
  value === 0 ? 'Free' : `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Parses a rupee amount typed by the admin. Returns null if it is not a valid charge. */
const parseCharge = (raw: string): number | null => {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > MAX_CHARGE) return null;
  return Math.round(value * 100) / 100;
};

/** Pulls a readable message out of the API's error shapes (ServiceResponse or validation ProblemDetails). */
const apiErrorMessage = (err: any, fallback: string): string => {
  const data = err?.response?.data;
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (data.Message || data.message) return data.Message || data.message;
  if (data.errors) {
    const first = Object.values(data.errors as Record<string, string[]>).flat()[0];
    if (first) return first;
  }
  return data.title || fallback;
};

const Spinner = () => (
  <svg className="animate-spin h-5 w-5 inline text-gray-400" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
  </svg>
);

const RupeeInput = ({
  value,
  onChange,
  onEnter,
  disabled,
  ariaLabel,
  className = '',
}: {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
}) => (
  <div className={`relative ${className}`}>
    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-gray-500">₹</span>
    <input
      type="number"
      inputMode="decimal"
      min={0}
      max={MAX_CHARGE}
      step="0.01"
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onEnter) onEnter();
      }}
      className="w-full rounded-xl border border-gray-200 py-2 pl-7 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
    />
  </div>
);

export default function DeliveryChargesPage() {
  const [config, setConfig] = useState<DeliveryChargeConfig | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<Message>(null);

  // Default charge form
  const [defaultInput, setDefaultInput] = useState('');
  const [savingDefault, setSavingDefault] = useState(false);

  // Add-override form
  const [newProductId, setNewProductId] = useState<number | undefined>(undefined);
  const [newCharge, setNewCharge] = useState('');
  const [adding, setAdding] = useState(false);

  // Inline edit of an existing override
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCharge, setEditCharge] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadConfig = useCallback(async () => {
    const res = await api.get<ServiceResponse<DeliveryChargeConfig>>(DELIVERY_CHARGES);
    const data = res.data?.Data ?? { DefaultCharge: 0, ProductCharges: [] };
    setConfig(data);
    setDefaultInput(String(data.DefaultCharge ?? 0));
  }, []);

  useEffect(() => {
    const init = async () => {
      try {
        setLoading(true);
        const [, productsRes] = await Promise.all([loadConfig(), api.get<Product[]>('/api/products')]);
        setProducts(Array.isArray(productsRes.data) ? productsRes.data : []);
      } catch (err: any) {
        console.warn('Failed to load delivery charges', err);
        const notDeployed = err?.response?.status === 404 && err?.config?.url === DELIVERY_CHARGES;
        setMessage({
          type: 'error',
          text: notDeployed
            ? `Delivery charge settings are not available on this API yet (${api.defaults.baseURL}). Deploy the API version with the delivery-charge endpoints, or point NEXT_PUBLIC_API_BASE_URL at an API that has them.`
            : apiErrorMessage(err, 'Failed to load delivery charges'),
        });
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [loadConfig]);

  const overriddenIds = useMemo(
    () => new Set((config?.ProductCharges ?? []).map((p) => p.ProductId)),
    [config],
  );

  const productOptions = useMemo(
    () =>
      products
        .filter((p) => !overriddenIds.has(p.ProductID))
        .sort((a, b) => a.ProductName.localeCompare(b.ProductName))
        .map((p) => ({ value: p.ProductID, label: `${p.ProductName} (ID: ${p.ProductID})` })),
    [products, overriddenIds],
  );

  const defaultCharge = config?.DefaultCharge ?? 0;
  const defaultChanged = parseCharge(defaultInput) !== null && parseCharge(defaultInput) !== defaultCharge;

  const handleSaveDefault = async () => {
    const charge = parseCharge(defaultInput);
    if (charge === null) {
      setMessage({ type: 'error', text: `Enter a default charge between ₹0 and ₹${MAX_CHARGE.toLocaleString('en-IN')}.` });
      return;
    }
    try {
      setSavingDefault(true);
      setMessage(null);
      await api.put(DELIVERY_CHARGE_DEFAULT, { Charge: charge });
      await loadConfig();
      setMessage({ type: 'success', text: `Default delivery charge set to ${formatInr(charge)}.` });
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'Failed to save the default delivery charge') });
    } finally {
      setSavingDefault(false);
    }
  };

  const saveProductCharge = async (productId: number, charge: number, productName: string) => {
    await api.put(DELIVERY_CHARGE_PRODUCT(productId), { Charge: charge });
    await loadConfig();
    setMessage({ type: 'success', text: `${productName}: delivery charge set to ${formatInr(charge)}.` });
  };

  const handleAddOverride = async () => {
    if (!newProductId) {
      setMessage({ type: 'error', text: 'Choose a product.' });
      return;
    }
    const charge = parseCharge(newCharge);
    if (charge === null) {
      setMessage({ type: 'error', text: `Enter a charge between ₹0 and ₹${MAX_CHARGE.toLocaleString('en-IN')}.` });
      return;
    }
    const name = products.find((p) => p.ProductID === newProductId)?.ProductName ?? `Product ${newProductId}`;
    try {
      setAdding(true);
      setMessage(null);
      await saveProductCharge(newProductId, charge, name);
      setNewProductId(undefined);
      setNewCharge('');
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'Failed to save the product delivery charge') });
    } finally {
      setAdding(false);
    }
  };

  const startEdit = (item: ProductDeliveryCharge) => {
    setEditingId(item.ProductId);
    setEditCharge(String(item.Charge));
  };

  const handleSaveEdit = async (item: ProductDeliveryCharge) => {
    const charge = parseCharge(editCharge);
    if (charge === null) {
      setMessage({ type: 'error', text: `Enter a charge between ₹0 and ₹${MAX_CHARGE.toLocaleString('en-IN')}.` });
      return;
    }
    try {
      setBusyId(item.ProductId);
      setMessage(null);
      await saveProductCharge(item.ProductId, charge, item.ProductName);
      setEditingId(null);
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'Failed to update the product delivery charge') });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (item: ProductDeliveryCharge) => {
    const confirmed = window.confirm(
      `Remove the custom delivery charge for "${item.ProductName}"?\n\nIt will use the default delivery charge (${formatInr(defaultCharge)}) instead.`,
    );
    if (!confirmed) return;
    try {
      setBusyId(item.ProductId);
      setMessage(null);
      await api.delete(DELIVERY_CHARGE_PRODUCT(item.ProductId));
      await loadConfig();
      setMessage({ type: 'success', text: `${item.ProductName} now uses the default delivery charge.` });
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'Failed to remove the product delivery charge') });
    } finally {
      setBusyId(null);
    }
  };

  const productCharges = config?.ProductCharges ?? [];

  return (
    <ProtectedRoute>
      <div className="space-y-6 max-w-5xl">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-gray-900">Delivery Charges</h1>
          <p className="text-gray-500">
            Set a default delivery charge for all products, and a custom charge for specific products.
          </p>
        </div>

        {message && (
          <div
            role={message.type === 'error' ? 'alert' : 'status'}
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              message.type === 'success'
                ? 'border-green-200 bg-green-50 text-green-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            <span>{message.text}</span>
            <button
              type="button"
              onClick={() => setMessage(null)}
              className="text-current opacity-60 hover:opacity-100"
              aria-label="Dismiss message"
            >
              ✕
            </button>
          </div>
        )}

        {/* How charges are calculated */}
        <div className="rounded-2xl border border-blue-100 bg-blue-50 px-5 py-4 text-sm text-blue-900">
          <p className="font-semibold mb-1">How the delivery charge is calculated at checkout</p>
          <ul className="list-disc pl-5 space-y-0.5 text-blue-800">
            <li>A product with a custom charge uses that charge, even if it is lower than the default. ₹0 means free delivery.</li>
            <li>Every other product uses the default charge.</li>
            <li>When a cart has several products, the customer pays the <strong>highest</strong> of their charges (not the sum).</li>
            <li>Store pickup is always free.</li>
          </ul>
        </div>

        {/* Default charge */}
        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-gray-900">Default delivery charge</h2>
              <p className="text-sm text-gray-500">Applies to every product that has no custom charge below.</p>
              {!loading && (
                <p className="text-sm text-gray-700">
                  Current: <span className="font-semibold">{formatInr(defaultCharge)}</span>
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <RupeeInput
                value={defaultInput}
                onChange={setDefaultInput}
                onEnter={handleSaveDefault}
                disabled={loading || savingDefault}
                ariaLabel="Default delivery charge in rupees"
                className="w-40"
              />
              <button
                type="button"
                onClick={handleSaveDefault}
                disabled={loading || savingDefault || !defaultChanged}
                className="inline-flex items-center rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {savingDefault ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </section>

        {/* Product-specific charges */}
        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-6 border-b border-gray-100 space-y-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-gray-900">Product-specific charges</h2>
              <p className="text-sm text-gray-500">These override the default charge for the chosen products.</p>
            </div>

            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              <Select
                showSearch
                allowClear
                placeholder="Choose a product"
                optionFilterProp="label"
                value={newProductId}
                onChange={(v) => setNewProductId(v)}
                options={productOptions}
                disabled={loading || adding}
                notFoundContent={products.length === 0 ? 'No products loaded' : 'Every product already has a custom charge'}
                className="w-full md:w-80"
                size="large"
              />
              <RupeeInput
                value={newCharge}
                onChange={setNewCharge}
                onEnter={handleAddOverride}
                disabled={loading || adding}
                ariaLabel="Custom delivery charge in rupees"
                className="w-full md:w-40"
              />
              <button
                type="button"
                onClick={handleAddOverride}
                disabled={loading || adding || !newProductId || newCharge.trim() === ''}
                className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {adding ? 'Adding...' : '+ Add custom charge'}
              </button>
            </div>
          </div>

          <table className="min-w-full divide-y divide-gray-100">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Product</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Delivery charge</th>
                <th className="px-6 py-3" />
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={3} className="px-6 py-10 text-center text-gray-500">
                    <Spinner />
                  </td>
                </tr>
              ) : productCharges.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-6 py-10 text-center text-gray-500">
                    No custom charges. Every product uses the default ({formatInr(defaultCharge)}).
                  </td>
                </tr>
              ) : (
                productCharges.map((item) => {
                  const isEditing = editingId === item.ProductId;
                  const isBusy = busyId === item.ProductId;
                  return (
                    <tr key={item.ProductId} className="hover:bg-gray-50">
                      <td className="px-6 py-4">
                        <div className="font-medium text-gray-900">{item.ProductName}</div>
                        <div className="text-xs text-gray-500">ID: {item.ProductId}</div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {isEditing ? (
                          <RupeeInput
                            value={editCharge}
                            onChange={setEditCharge}
                            onEnter={() => handleSaveEdit(item)}
                            disabled={isBusy}
                            ariaLabel={`Delivery charge for ${item.ProductName}`}
                            className="w-36"
                          />
                        ) : (
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-medium ${
                              item.Charge === 0 ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-800'
                            }`}
                          >
                            {formatInr(item.Charge)}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm">
                        <div className="inline-flex items-center gap-2">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(item)}
                                disabled={isBusy}
                                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                              >
                                {isBusy ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                disabled={isBusy}
                                className="px-3 py-1.5 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEdit(item)}
                                disabled={isBusy}
                                className="px-3 py-1.5 rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemove(item)}
                                disabled={isBusy}
                                className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50"
                              >
                                {isBusy ? 'Removing...' : 'Use default'}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </section>
      </div>
    </ProtectedRoute>
  );
}

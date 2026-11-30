import { useState, useEffect, useCallback, useMemo } from 'react';
import { productsAPI, ordersAPI } from '../services/api';
import { useLanguage } from '../i18n/LanguageContext';
import { normalizeDateString } from '../utils/dateUtils';
import {
  Plus,
  X,
  Trash2,
  ShoppingCart,
  Package,
  AlertCircle,
  CheckCircle,
  ArrowLeft,
  Truck,
  DollarSign,
  Save
} from 'lucide-react';

/**
 * Computes line_total per item using the cross-item 3x$1.00 promo
 * across ALL is_small items in the order.
 */
const computeOrderPreview = (items, products) => {
  const productMap = new Map(products.map((p) => [Number(p.id), p]));
  const smallUnits = [];

  const priced = items.map((item) => {
    const product = productMap.get(Number(item.product_id));
    const unitPrice = product ? Number.parseFloat(product.price) : 0;
    const qty = Number.parseInt(item.quantity, 10) || 0;
    const isSmall = Boolean(product?.is_small);
    return {
      ...item,
      product,
      unitPrice,
      qty,
      isSmall,
      lineTotal: isSmall ? 0 : Number((qty * unitPrice).toFixed(2))
    };
  });

  priced.forEach((entry, idx) => {
    if (entry.isSmall) {
      for (let i = 0; i < entry.qty; i++) {
        smallUnits.push({ idx, unitPrice: entry.unitPrice });
      }
    }
  });

  const fullGroups = Math.floor(smallUnits.length / 3);
  const discountedCount = fullGroups * 3;

  for (let i = 0; i < smallUnits.length; i++) {
    const { idx, unitPrice } = smallUnits[i];
    if (i < discountedCount) {
      const pos = i % 3;
      const promoUnit = pos === 2 ? 0.34 : 0.33;
      priced[idx].lineTotal = Number((priced[idx].lineTotal + promoUnit).toFixed(2));
    } else {
      priced[idx].lineTotal = Number((priced[idx].lineTotal + unitPrice).toFixed(2));
    }
  }

  const itemsTotal = Number(priced.reduce((sum, entry) => sum + entry.lineTotal, 0).toFixed(2));
  return { priced, itemsTotal };
};

function NewOrder({ onNavigate, editingOrder, selectedDate }) {
  const { t } = useLanguage();
  const [loading, setLoading] = useState(false);
  const [productsLoading, setProductsLoading] = useState(true);
  const [products, setProducts] = useState([]);
  const [items, setItems] = useState([]);
  const [isDelivery, setIsDelivery] = useState(false);
  const [deliveryCost, setDeliveryCost] = useState('');
  const [orderBusinessDay, setOrderBusinessDay] = useState(selectedDate);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const [newItem, setNewItem] = useState({
    product_id: '',
    masa: 'maíz',
    quantity: 1
  });

  const loadProducts = useCallback(async () => {
    try {
      setProductsLoading(true);
      const response = await productsAPI.getAll();
      const productsList = response.data?.data?.data || response.data?.data || [];
      setProducts(productsList);

      if (productsList.length === 0) {
        setError(t('newOrder.noProducts'));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setProductsLoading(false);
    }
  }, [t]);

  const loadOrderForEdit = useCallback(async () => {
    if (!editingOrder?.id) return;
    try {
      const response = await ordersAPI.getById(editingOrder.id);
      const order = response.data.data;

      setItems(
        (order.items || []).map((item) => ({
          product_id: item.product_id,
          masa: item.masa || '',
          quantity: Number.parseInt(item.quantity, 10) || 1
        }))
      );
      setIsDelivery(Boolean(order.is_delivery));
      setDeliveryCost(order.delivery_cost > 0 ? String(order.delivery_cost) : '');
      setOrderBusinessDay(normalizeDateString(order.business_day) || selectedDate);
    } catch (err) {
      setError(err.message);
    }
  }, [editingOrder, selectedDate]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (editingOrder) {
      loadOrderForEdit();
    } else {
      setItems([]);
      setIsDelivery(false);
      setDeliveryCost('');
      setOrderBusinessDay(selectedDate);
      setNewItem({ product_id: '', masa: 'maíz', quantity: 1 });
      setError(null);
      setSuccess(null);
    }
  }, [editingOrder, selectedDate, loadOrderForEdit]);

  const selectedProduct = useMemo(
    () => products.find((p) => String(p.id) === String(newItem.product_id)),
    [products, newItem.product_id]
  );

  const productHasNoMasa = Boolean(selectedProduct && !selectedProduct.masa);

  const handleProductSelect = (productId) => {
    const prod = products.find((p) => String(p.id) === String(productId));
    setNewItem((prev) => ({
      ...prev,
      product_id: productId,
      masa: prod ? prod.masa || '' : 'maíz'
    }));
  };

  const { priced: pricedItems, itemsTotal } = useMemo(
    () => computeOrderPreview(items, products),
    [items, products]
  );

  const calculateTotal = () => {
    const delivery = isDelivery ? Number.parseFloat(deliveryCost) || 0 : 0;
    return Number((itemsTotal + delivery).toFixed(2));
  };

  const addItem = () => {
    if (!newItem.product_id) {
      setError(t('newOrder.selectProductErr'));
      setTimeout(() => setError(null), 3000);
      return;
    }

    const parsedQty = Number.parseInt(newItem.quantity, 10);
    if (!Number.isInteger(parsedQty) || parsedQty < 1) {
      setError(t('newOrder.invalidQtyErr'));
      setTimeout(() => setError(null), 3000);
      return;
    }

    setItems([
      ...items,
      {
        product_id: Number(newItem.product_id),
        masa: productHasNoMasa ? null : newItem.masa || null,
        quantity: parsedQty
      }
    ]);
    setNewItem({ product_id: '', masa: 'maíz', quantity: 1 });
    setError(null);
  };

  const removeItem = (index) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (items.length === 0) {
      setError(t('newOrder.emptyItemsErr'));
      return;
    }

    if (isDelivery && (deliveryCost === '' || Number.parseFloat(deliveryCost) < 0 || Number.isNaN(Number(deliveryCost)))) {
      setError(t('newOrder.invalidDeliveryErr'));
      return;
    }

    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const orderData = {
        items: items.map((it) => ({
          product_id: Number(it.product_id),
          masa: it.masa || null,
          quantity: Number.parseInt(it.quantity, 10)
        })),
        is_delivery: isDelivery,
        delivery_cost: isDelivery ? Number.parseFloat(deliveryCost) || 0 : 0,
        business_day: editingOrder ? orderBusinessDay : selectedDate
      };

      if (editingOrder) {
        await ordersAPI.update(editingOrder.id, orderData);
        setSuccess(t('newOrder.updatedSuccess'));
      } else {
        await ordersAPI.create(orderData);
        setSuccess(t('newOrder.createdSuccess'));
      }

      setTimeout(() => onNavigate('orders'), 1000);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (productsLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-200 border-t-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600 text-sm">{t('newOrder.loadingProducts')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4 md:space-y-6 animate-fadeIn px-2 md:px-0">
      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl md:text-2xl font-bold text-gray-800 flex items-center">
            <ShoppingCart className="w-5 h-5 md:w-6 md:h-6 mr-2 text-blue-600" />
            {editingOrder ? t('newOrder.editTitle') : t('newOrder.newTitle')}
          </h2>
          <button
            onClick={() => onNavigate('orders')}
            className="text-gray-500 hover:text-gray-700 transition-colors flex items-center text-sm md:text-base"
          >
            <ArrowLeft className="w-4 h-4 md:w-5 md:h-5 mr-1" />
            <span className="hidden sm:inline">{t('common.back')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 animate-slideDown">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-red-700 flex-1">{error}</p>
          </div>
        </div>
      )}

      {success && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 animate-slideDown">
          <div className="flex items-start space-x-3">
            <CheckCircle className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-emerald-700 flex-1">{success}</p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <h3 className="text-base md:text-lg font-semibold text-gray-800 mb-4 flex items-center">
          <Package className="w-4 h-4 md:w-5 md:h-5 mr-2 text-blue-600" />
          {t('newOrder.addProductTitle')}
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 md:gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs md:text-sm font-medium text-gray-700 mb-2">
              {t('newOrder.product')}
            </label>
            <select
              value={newItem.product_id}
              onChange={(e) => handleProductSelect(e.target.value)}
              className="w-full px-3 md:px-4 py-2 md:py-2.5 text-sm md:text-base border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
            >
              <option value="">{t('newOrder.selectOption')}</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                  {product.masa ? ` (${product.masa})` : ''} - $
                  {Number.parseFloat(product.price).toFixed(2)}
                  {product.is_small ? ` (${t('common.promoBadge')})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs md:text-sm font-medium text-gray-700 mb-2">
              {t('newOrder.masa')}
            </label>
            <select
              value={productHasNoMasa ? '' : newItem.masa}
              disabled={productHasNoMasa}
              onChange={(e) => setNewItem({ ...newItem, masa: e.target.value })}
              className="w-full px-3 md:px-4 py-2 md:py-2.5 text-sm md:text-base border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all disabled:bg-gray-100 disabled:text-gray-500"
            >
              {productHasNoMasa ? (
                <option value="">{t('newOrder.notApplicable')}</option>
              ) : (
                <>
                  <option value="maíz">{t('products.maiz')}</option>
                  <option value="arroz">{t('products.arroz')}</option>
                </>
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs md:text-sm font-medium text-gray-700 mb-2">
              {t('newOrder.quantity')}
            </label>
            <input
              type="number"
              min="1"
              step="1"
              value={newItem.quantity}
              onChange={(e) =>
                setNewItem({
                  ...newItem,
                  quantity: e.target.value === '' ? '' : Number.parseInt(e.target.value, 10) || 1
                })
              }
              className="w-full px-3 md:px-4 py-2 md:py-2.5 text-sm md:text-base border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={addItem}
          className="mt-4 w-full md:w-auto bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold py-2.5 px-6 rounded-lg transition-all duration-300 transform hover:scale-105 flex items-center justify-center space-x-2 text-sm md:text-base"
        >
          <Plus className="w-4 h-4 md:w-5 md:h-5" />
          <span>{t('newOrder.addToOrder')}</span>
        </button>
      </div>

      {pricedItems.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-blue-50 overflow-hidden animate-slideUp">
          <div className="px-4 md:px-6 py-3 md:py-4 bg-gradient-to-r from-blue-50 to-cyan-50 border-b border-blue-100">
            <h3 className="text-base md:text-lg font-semibold text-gray-800 flex items-center">
              <ShoppingCart className="w-4 h-4 md:w-5 md:h-5 mr-2" />
              {t('newOrder.orderItemsTitle')} ({pricedItems.length})
            </h3>
          </div>

          <div className="block md:hidden divide-y divide-gray-200">
            {pricedItems.map((item, index) => (
              <div key={index} className="p-4 hover:bg-blue-50 transition-colors">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1">
                    <div className="flex items-center space-x-2 mb-1">
                      <span className="font-semibold text-gray-900 text-sm">
                        {item.product?.name || t('dashboard.product')}
                      </span>
                      {item.isSmall && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-gradient-to-r from-green-400 to-emerald-500 text-white">
                          {t('common.promoBadge')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 capitalize">
                      {item.masa ? `${item.masa} • ` : ''}
                      {item.qty} {t('common.unitsFull')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeItem(index)}
                    className="text-red-500 hover:text-red-700 p-2 hover:bg-red-50 rounded transition-colors"
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex items-center justify-between pt-2 border-t">
                  <span className="text-xs text-gray-600">{t('common.subtotal')}:</span>
                  <span className="text-sm font-bold text-blue-600">
                    ${item.lineTotal.toFixed(2)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                    {t('dashboard.product')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                    {t('dashboard.masa')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">
                    {t('dashboard.quantity')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">
                    {t('common.subtotal')}
                  </th>
                  <th className="px-4 lg:px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">
                    {t('common.action')}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {pricedItems.map((item, index) => (
                  <tr key={index} className="hover:bg-blue-50 transition-colors duration-150">
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-900">
                      <div className="flex items-center space-x-2">
                        <span>{item.product?.name || t('dashboard.product')}</span>
                        {item.isSmall && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
                            {t('common.promoBadge')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600 capitalize">
                      {item.masa || '-'}
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-900 text-center font-medium">
                      {item.qty}
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-sm text-blue-600 text-right font-semibold">
                      ${item.lineTotal.toFixed(2)}
                    </td>
                    <td className="px-4 lg:px-6 py-3 lg:py-4 text-center">
                      <button
                        type="button"
                        onClick={() => removeItem(index)}
                        className="text-red-500 hover:text-red-700 p-1 hover:bg-red-50 rounded transition-colors mx-auto"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-blue-50 p-4 md:p-6">
        <div className="flex items-center space-x-3 mb-4">
          <input
            type="checkbox"
            id="delivery"
            checked={isDelivery}
            onChange={(e) => setIsDelivery(e.target.checked)}
            className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
          />
          <label
            htmlFor="delivery"
            className="text-sm md:text-base font-medium text-gray-700 flex items-center"
          >
            <Truck className="w-4 h-4 md:w-5 md:h-5 mr-2 text-indigo-600" />
            {t('newOrder.isDelivery')}
          </label>
        </div>

        {isDelivery && (
          <div className="pl-8 animate-slideDown">
            <label className="block text-xs md:text-sm font-medium text-gray-700 mb-2">
              {t('newOrder.deliveryCost')}
            </label>
            <div className="flex items-center space-x-2 max-w-xs">
              <DollarSign className="w-5 h-5 text-gray-400" />
              <input
                type="number"
                step="0.01"
                min="0"
                value={deliveryCost}
                onChange={(e) => setDeliveryCost(e.target.value)}
                placeholder="0.00"
                className="flex-1 px-3 md:px-4 py-2 text-sm md:text-base border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
              />
            </div>
          </div>
        )}
      </div>

      <div className="bg-gradient-to-br from-blue-50 to-cyan-50 rounded-xl shadow-sm border border-blue-100 p-4 md:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <span className="text-xl md:text-2xl font-bold text-gray-800">
            {t('newOrder.orderTotal')}
          </span>
          <span className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-blue-600 to-cyan-600 bg-clip-text text-transparent">
            ${calculateTotal().toFixed(2)}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="flex-1 bg-gray-200 hover:bg-gray-300 text-gray-800 font-semibold py-3 px-6 rounded-lg transition-all duration-300 flex items-center justify-center space-x-2 text-sm md:text-base"
          >
            <X className="w-4 h-4 md:w-5 md:h-5" />
            <span>{t('common.cancel')}</span>
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading || items.length === 0}
            className="flex-1 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold py-3 px-6 rounded-lg transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed transform hover:scale-105 disabled:transform-none flex items-center justify-center space-x-2 shadow-lg text-sm md:text-base"
          >
            {loading ? (
              <>
                <div className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent"></div>
                <span>{t('common.saving')}</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4 md:w-5 md:h-5" />
                <span>
                  {editingOrder ? t('newOrder.updateOrder') : t('newOrder.saveOrder')}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default NewOrder;
export { computeOrderPreview };

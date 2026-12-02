import { supabase } from "./supabase";
import {
  calculateItemCost,
  calculateOrderTotals,
  type BuilderItem,
  type CustomerInfoInput,
  type PaymentInput,
} from "./orderBuilder";
import { sendSystemPush } from "./pushNotifications";

type ExtendedBuilderItem = BuilderItem & {
  contentValue?: number;
  packagingStatus?: "pending" | "in_progress" | "completed";

  wrappingOptions?: Array<{
    tempId: string;
    productDetailId: number;
    materialName: string;
  }>;

  externalContents?: Array<{
    tempId: string;
    itemName: string;
    description: string;
    quantity: number;
    unitCost: number;
    unitSellPrice: number;
    supplierName: string;
    notes: string;
    paymentMethod?: "cash" | "bank";
  }>;
};

export function buildOrderPayload(input: {
  customer: CustomerInfoInput;
  payment: PaymentInput;
  items: ExtendedBuilderItem[];
  branchId?: string | null;
  deferInventory?: boolean;
  allowStockShortage?: boolean;
}) {
  const { customer, payment, items, branchId, deferInventory = false, allowStockShortage = false } = input;

  if (!branchId) throw new Error("لا يمكن حفظ الطلب بدون تحديد الفرع");
  if (!items.length) throw new Error("يجب إضافة بند واحد على الأقل");

  const todayKey = new Date().toISOString().slice(0, 10);
  const deliveryDate = String(customer.deliveryDate || "");
  const isFutureOrder = Boolean(deferInventory);

  if (isFutureOrder) {
    if (!deliveryDate) {
      throw new Error("حدد تاريخ تنفيذ الطلب المستقبلي");
    }

    if (deliveryDate <= todayKey) {
      throw new Error("تاريخ الحجز المستقبلي يجب أن يكون بعد تاريخ اليوم");
    }
  }

  const totals = calculateOrderTotals(items);

  const externalCostTotal = items.reduce(
    (sum, item) =>
      sum +
      (item.externalContents || []).reduce(
        (inner, external) =>
          inner +
          Number(external.unitCost || 0) *
            Number(external.quantity || 0),
        0
      ),
    0
  );

  const totalPaid =
    Number(payment.cashAmount || 0) +
    Number(payment.bankAmount || 0) +
    Number(payment.transferAmount || 0) +
    Number(payment.balanceAmount || 0) +
    Number(payment.depositAmount || 0);

  const orderTotal =
    Number(totals.productsTotal || 0) +
    Number(payment.deliveryFee || 0) -
    Number(payment.discount || 0);

  const remainingAmount = orderTotal - totalPaid;

  const deliveryCashExpense =
    payment.deliveryPaidCash &&
    payment.deliveryPaymentMethod !== "customer_paid"
      ? Number(payment.deliveryFee || 0)
      : 0;

  /*
   * الباقات دائمًا تمر على واجهة موظف التغليف حتى يكتب
   * عدد أوراق الغلاف الفعلي، حتى لو كانت الباقة بدون غلاف.
   * البوكس يمر عليها إذا كانت له قيمة محتوى.
   */
  const hasPackagingItems = items.some(
    (item) =>
      item.itemType === "bouquet" ||
      (item.itemType === "box" && Number(item.contentValue || 0) > 0)
  );

  const order = {
    order_number: `ORD-${Date.now()}`,
    customer_name: customer.customerName,
    customer_phone: customer.customerPhone,
    recipient_phone: customer.recipientPhone || null,
    occasion: customer.occasion || null,
    delivery_date: customer.deliveryDate || null,
    delivery_time: customer.deliveryTime || null,
    delivery_address: payment.deliveryAddress || customer.address || null,
    products_total: totals.productsTotal,
    cost_total:
      Number(totals.costTotal || 0) + externalCostTotal,
    profit:
      Number(totals.productsTotal || 0) -
      Number(totals.costTotal || 0) -
      externalCostTotal +
      Number(payment.deliveryFee || 0) -
      Number(payment.discount || 0) -
      deliveryCashExpense,
    delivery_fee: payment.deliveryFee,
    discount: payment.discount,
    paid_amount: totalPaid,
    remaining_amount: remainingAmount,
    payment_method: payment.paymentMethod,
    cash_amount: payment.cashAmount,
    bank_amount: payment.bankAmount,
    transfer_amount: payment.transferAmount,
    balance_amount: payment.balanceAmount,
    deposit_method: payment.depositMethod,
    deposit_amount: payment.depositAmount,
    delivery_paid_cash: payment.deliveryPaidCash,
    delivery_payment_method: payment.deliveryPaymentMethod,
    delivery_status: payment.deliveryStatus,
    delivery_driver_name: payment.deliveryDriverName || null,
    delivery_company_name: payment.deliveryCompanyName || null,
    shop_income: totals.productsTotal,
    delivery_cash_expense: deliveryCashExpense,
    total: orderTotal,
    notes: customer.notes || null,
    status: isFutureOrder
      ? "reserved"
      : hasPackagingItems
        ? "packaging"
        : "ready",
    inventory_allocated: !isFutureOrder,
    inventory_allocated_at: isFutureOrder ? null : new Date().toISOString(),
    branch_id: branchId,
    allow_stock_shortage: allowStockShortage,
  };

  const lines = items.map((item) => {
    const wrappingIds = new Set<number>();
    const wrapping = (item.wrappingOptions || []).map((option) => {
      const id = Number(option.productDetailId);
      if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`يوجد لون غلاف غير صحيح داخل العنصر: ${item.title}`);
      }
      if (wrappingIds.has(id)) {
        throw new Error(`لون الغلاف مكرر داخل العنصر: ${item.title}`);
      }
      wrappingIds.add(id);
      return {
        product_detail_id: id,
        material_name: option.materialName || "غلاف",
        actual_quantity: null,
        confirmed_at: null,
        confirmed_by: null,
      };
    });

    const itemExternalCost = (
      item.externalContents || []
    ).reduce(
      (sum, external) =>
        sum +
        Number(external.unitCost || 0) *
          Number(external.quantity || 0),
      0
    );

    const itemCost =
      calculateItemCost(item) + itemExternalCost;

    const itemProfit =
      Number(item.sellPrice || 0) - itemCost;

    const needsPackaging =
      item.itemType === "bouquet" ||
      (item.itemType === "box" && Number(item.contentValue || 0) > 0);

    const components = item.components.map((component) => {
      const quantity = Number(component.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new Error(`كمية ${component.componentName} غير صحيحة`);
      }
      const totalCost = Number(component.unitCost || 0) * quantity;
      const totalPrice = Number(component.unitPrice || 0) * quantity;
      return {
        product_detail_id: component.productDetailId,
        component_name: component.componentName,
        section: component.section,
        quantity: component.quantity,
        unit_cost: component.unitCost,
        unit_price: component.unitPrice,
        total_cost: totalCost,
        total_price: totalPrice,
        is_external: Boolean(component.isExternal),
      };
    });

    const externalContents = item.externalContents || [];
    return {
      item: {
        item_name: item.title,
        item_type: item.itemType,
        size: "",
        quantity: 1,
        unit_price: item.sellPrice,
        total_price: item.sellPrice,
        template_id: item.templateId,
        title: item.title,
        sell_price: item.sellPrice,
        cost_price: itemCost,
        profit: itemProfit,
        notes: item.notes || null,
        content_value: Number(item.contentValue || 0),
        packaging_status: needsPackaging
          ? "pending"
          : "completed",
      },
      custom_item: {
        item_type: item.itemType,
        template_id: item.templateId,
        title: item.title,
        sell_price: item.sellPrice,
        cost_price: itemCost,
        profit: itemProfit,
        notes: item.notes || null,
      },
      wrapping,
      components: [
        ...components,
        ...externalContents.map((external) => ({
          product_detail_id: null,
          component_name: external.itemName,
          section: "external",
          quantity: external.quantity,
          unit_cost: external.unitCost,
          unit_price: external.unitSellPrice,
          total_cost:
            Number(external.unitCost || 0) *
            Number(external.quantity || 0),
          total_price:
            Number(external.unitSellPrice || 0) *
            Number(external.quantity || 0),
          is_external: true,
        })),
      ],
      external_contents: externalContents.map((external) => ({
        item_name: external.itemName,
        description: external.description || "",
        quantity: external.quantity,
        unit_cost: external.unitCost,
        unit_sell_price: external.unitSellPrice,
        supplier_name: external.supplierName || "",
        notes: external.notes || "",
        payment_method: external.paymentMethod || "cash",
      })),
    };
  });

  return { order, lines };
}

export async function saveBuiltOrder(input: Parameters<typeof buildOrderPayload>[0]) {
  const { order, lines } = buildOrderPayload(input);

  const { data: orderData, error } = await supabase.rpc("save_built_order", {
    p_order: order,
    p_lines: lines,
  });
  if (error) throw new Error(error.message);
  if (!orderData?.id) throw new Error("لم ترجع قاعدة البيانات رقم الطلب");

  void sendSystemPush({
    title: "طلب جديد",
    message: `تم إنشاء الطلب #${orderData.order_number || orderData.id} للعميل ${input.customer.customerName}`,
    url: "/",
    tag: `new-order-${orderData.id}`,
  });

  return orderData;
}

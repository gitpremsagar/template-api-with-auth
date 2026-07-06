"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateOrderReceivingStatus = exports.updateOrderNarration = exports.applyLedgerBalance = exports.applyCashDiscount = exports.applyItemSchemeDiscount = exports.getOrderSchemes = exports.deleteDistributorDraftOrder = exports.deleteOrder = exports.getOrdersByDistributorId = exports.finalizeDistributorOrder = exports.updateAdminUnverifiedOrder = exports.updateDistributorDraftOrder = exports.updateOrder = exports.updateOrderStatus = exports.applyOrderDiscount = exports.updateOrderDeliveryDate = exports.updateOrderDriver = exports.updateOrderVehicle = exports.getOrdersByOriginalOrderId = exports.getWarehouseManagerOrderById = exports.getOrderById = exports.getOrderStats = exports.getOrdersByDriverId = exports.getSalesHistoryForSalesOfficer = exports.getSalesHistory = exports.getOrdersForSalesOfficer = exports.getWarehouseManagerOrdersForBoard = exports.getOrdersForWarehouseManager = exports.getOrders = exports.createSalesHistory = exports.verifyOrderForStock = exports.createOrder = void 0;
const prisma_1 = require("../lib/prisma");
const orderItemPriceSnapshot_1 = require("../lib/orderItemPriceSnapshot");
const stockRecordChangeMeta_1 = require("../lib/stockRecordChangeMeta");
// Order status type IDs (from OrderStatusType collection - anshGroupErp.OrderStatusType)
const PENDING_ORDER_STATUS_TYPE_ID = "699f1bcc58a2f2472223b361";
const MODIFYING_ORDER_STATUS_TYPE_ID = "699f1bff58a2f2472223b362";
const COMPLETED_ORDER_STATUS_TYPE_ID = "699fac111dcdb78a50623ee9";
async function withSalesHistoryDriver(orders) {
    const driverIds = [
        ...new Set(orders.map((o) => o.driverId).filter((id) => Boolean(id))),
    ];
    const drivers = driverIds.length === 0
        ? []
        : await prisma_1.prisma.user.findMany({
            where: { id: { in: driverIds } },
            select: { id: true, name: true },
        });
    const nameById = new Map(drivers.map((d) => [d.id, d.name]));
    return orders.map((o) => ({
        ...o,
        Driver: o.driverId
            ? { id: o.driverId, name: nameById.get(o.driverId) ?? "" }
            : null,
    }));
}
const createOrder = async (req, res) => {
    try {
        // console.log("createOrder req.body", req.body);
        const { customerId, orderItems, vehicleId, driverId, orderGeneratorId, orderDate, orderStatusTypeId, isVerifiedByAdmin, deliveryAddressId } = req.body;
        if (!orderItems?.length) {
            return res.status(400).json({ message: "At least one order item is required" });
        }
        const productIds = orderItems.map((item) => item.productId);
        const uniqueProductIds = [...new Set(productIds)];
        if (uniqueProductIds.length !== productIds.length) {
            return res.status(400).json({ message: "Duplicate product IDs in order items" });
        }
        for (const item of orderItems) {
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
                return res.status(400).json({ message: `Invalid quantity for product ${item.productId}` });
            }
        }
        const currentUser = req.user;
        let isAdmin = false;
        let adminId = orderGeneratorId;
        let creatorUserType = currentUser?.userType;
        if (currentUser) {
            isAdmin = currentUser.userType === "ADMIN";
            adminId = currentUser.id ?? orderGeneratorId;
        }
        else if (orderGeneratorId) {
            const creator = await prisma_1.prisma.user.findUnique({
                where: { id: orderGeneratorId },
                select: { userType: true },
            });
            isAdmin = creator?.userType === "ADMIN";
            adminId = orderGeneratorId;
            creatorUserType = creator?.userType;
        }
        if (!creatorUserType && currentUser?.id) {
            const row = await prisma_1.prisma.user.findUnique({
                where: { id: currentUser.id },
                select: { userType: true },
            });
            creatorUserType = row?.userType;
        }
        const isFinalizedByDistributor = creatorUserType !== "CUSTOMER";
        const shouldVerifyAndDeductNow = isAdmin && (isVerifiedByAdmin === undefined ? true : isVerifiedByAdmin === true);
        const productPriceSelect = {
            id: true,
            name: true,
            productCode: true,
            isDiscontinued: true,
            gstPercentage: true,
            packetsPerCarton: true,
            costPricePerCarton: true,
            costPricePerPacket: true,
            sellingPricePerCartonForDb: true,
            sellingPricePerPacketForDb: true,
            sellingPricePerCartonForRss: true,
            sellingPricePerPacketForRss: true,
        };
        // --- Phase 1: All reads OUTSIDE the transaction (parallel) ---
        const validationQueries = [
            prisma_1.prisma.user.findUnique({
                where: { id: customerId },
                select: { id: true, CustomerDetail: { select: { dbCategory: true } } },
            }),
            prisma_1.prisma.product.findMany({ where: { id: { in: uniqueProductIds } }, select: { ...productPriceSelect } }),
        ];
        if (shouldVerifyAndDeductNow) {
            validationQueries.push(prisma_1.prisma.stockBatch.findMany({
                where: {
                    productId: { in: uniqueProductIds },
                    stockQuantity: { gt: 0 },
                    // isArchived: false,
                },
                orderBy: { arrivalDate: "asc" },
            }));
        }
        if (orderStatusTypeId) {
            validationQueries.push(prisma_1.prisma.orderStatusType.findUnique({ where: { id: orderStatusTypeId }, select: { id: true } }));
        }
        if (vehicleId) {
            validationQueries.push(prisma_1.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } }));
        }
        if (driverId) {
            validationQueries.push(prisma_1.prisma.user.findUnique({ where: { id: driverId }, select: { id: true, userType: true } }));
        }
        const [customer, products, ...rest] = await Promise.all(validationQueries);
        if (!customer) {
            return res.status(404).json({ message: "Customer not found" });
        }
        // If a delivery address is provided, ensure it belongs to the selected customer.
        if (deliveryAddressId) {
            const deliveryAddress = await prisma_1.prisma.deliveryAddress.findFirst({
                where: { id: deliveryAddressId, userId: customerId },
                select: { id: true },
            });
            if (!deliveryAddress) {
                return res.status(400).json({
                    message: "Delivery address not found for the selected customer",
                });
            }
        }
        const productList = products;
        if (productList.length !== uniqueProductIds.length) {
            const foundIds = new Set(productList.map((p) => p.id));
            const missing = uniqueProductIds.filter((id) => !foundIds.has(id));
            return res.status(404).json({ message: `Products not found: ${missing.join(", ")}` });
        }
        if (currentUser?.userType === "CUSTOMER") {
            const discontinued = productList.filter((p) => p.isDiscontinued === true);
            if (discontinued.length > 0) {
                const labels = discontinued.map((p) => `${p.name} (${p.productCode})`).join(", ");
                return res.status(400).json({
                    message: `Discontinued products cannot be ordered: ${labels}`,
                });
            }
        }
        const dbCategoryForPricing = (0, orderItemPriceSnapshot_1.resolveDbCategory)(customer);
        const priceSnapshotByProductId = new Map(productList.map((p) => [p.id, (0, orderItemPriceSnapshot_1.buildOrderItemPriceSnapshot)(p, dbCategoryForPricing)]));
        let restIdx = 0;
        let prefetchedBatches = [];
        if (shouldVerifyAndDeductNow) {
            prefetchedBatches = rest[restIdx];
            restIdx++;
        }
        if (orderStatusTypeId) {
            if (!rest[restIdx]) {
                return res.status(404).json({ message: "Order status type not found" });
            }
            restIdx++;
        }
        if (vehicleId) {
            if (!rest[restIdx]) {
                return res.status(404).json({ message: "Vehicle not found" });
            }
            restIdx++;
        }
        if (driverId) {
            const driver = rest[restIdx];
            if (!driver) {
                return res.status(404).json({ message: "Driver not found" });
            }
            if (driver.userType !== "DRIVER") {
                return res.status(400).json({ message: "Selected user is not a driver" });
            }
        }
        const productMap = new Map(productList.map((p) => [p.id, p.name]));
        const parsedOrderDate = orderDate ? new Date(orderDate) : new Date();
        const effectiveStatusId = orderStatusTypeId || PENDING_ORDER_STATUS_TYPE_ID;
        const isCompleted = effectiveStatusId === COMPLETED_ORDER_STATUS_TYPE_ID;
        const createdBy = currentUser?.id ?? orderGeneratorId;
        // --- Phase 2: Pre-compute all stock deduction decisions in memory ---
        // This way the transaction body does ONLY writes — zero reads.
        let stockDeductionPlan = [];
        if (shouldVerifyAndDeductNow) {
            const adminItems = orderItems.filter((item) => item.quantity > 0);
            if (adminItems.length > 0) {
                const batchesByProduct = new Map();
                for (const batch of prefetchedBatches) {
                    const arr = batchesByProduct.get(batch.productId) ?? [];
                    arr.push(batch);
                    batchesByProduct.set(batch.productId, arr);
                }
                for (const item of adminItems) {
                    const batches = batchesByProduct.get(item.productId) ?? [];
                    const stockAvailable = batches.reduce((sum, b) => sum + b.stockQuantity, 0);
                    if (stockAvailable < item.quantity) {
                        const productLabel = productMap.get(item.productId) ?? item.productId;
                        // console.log("batches", batches);
                        return res.status(400).json({
                            message: `Insufficient stock for product "${productLabel}". Available: ${stockAvailable}, Required: ${item.quantity}`,
                        });
                    }
                    let remaining = item.quantity;
                    for (const batch of batches) {
                        if (remaining <= 0)
                            break;
                        const deduction = Math.min(batch.stockQuantity, remaining);
                        const newQty = batch.stockQuantity - deduction;
                        stockDeductionPlan.push({
                            batchId: batch.id,
                            newQty,
                            archive: newQty === 0,
                            productId: item.productId,
                            deduction,
                        });
                        batch.stockQuantity = newQty;
                        remaining -= deduction;
                    }
                }
            }
        }
        const capturePriceSnapshot = shouldVerifyAndDeductNow && stockDeductionPlan.length > 0;
        // --- Phase 3: Transaction — writes only, no reads ---
        const completeOrder = await prisma_1.prisma.$transaction(async (tx) => {
            const newOrder = await tx.order.create({
                data: {
                    customerId,
                    vehicleId,
                    ...(driverId ? { driverId } : {}),
                    orderDate: parsedOrderDate,
                    orderStatusTypeId: effectiveStatusId,
                    orderCreatorId: createdBy,
                    isFinalizedByDistributor,
                    ...(deliveryAddressId ? { deliveryAddressId } : {}),
                    ...(shouldVerifyAndDeductNow && adminId
                        ? {
                            isVerifiedByAdmin: true,
                            verifiedByAdminId: adminId,
                            verifiedAt: new Date(),
                        }
                        : {}),
                },
            });
            const writeOps = [
                tx.orderItem.createMany({
                    data: orderItems.map((item) => {
                        const snap = priceSnapshotByProductId.get(item.productId);
                        const priceFields = capturePriceSnapshot && snap ? { ...snap } : {};
                        return {
                            orderId: newOrder.id,
                            productId: item.productId,
                            quantity: item.quantity,
                            customerId,
                            orderCompleted: isCompleted,
                            orderDate: parsedOrderDate,
                            ...priceFields,
                        };
                    }),
                }),
            ];
            if (stockDeductionPlan.length > 0) {
                for (const plan of stockDeductionPlan) {
                    writeOps.push(tx.stockBatch.update({
                        where: { id: plan.batchId },
                        data: {
                            stockQuantity: plan.newQty,
                            ...(plan.archive ? { isArchived: true } : {}),
                        },
                    }));
                }
                writeOps.push(tx.stockRecord.createMany({
                    data: stockDeductionPlan.map((plan) => ({
                        productId: plan.productId,
                        changeInStock: -plan.deduction,
                        createdBy,
                        orderId: newOrder.id,
                        stockBatchId: plan.batchId,
                        reason: "ASSIGNED_TO_ORDER",
                        ...(0, stockRecordChangeMeta_1.buildStockRecordChangeFields)({
                            changeInStock: -plan.deduction,
                            changeDate: new Date(),
                        }),
                    })),
                }));
            }
            await Promise.all(writeOps);
            // Return the order with all relations in one query instead of a separate post-transaction fetch
            return tx.order.findUniqueOrThrow({
                where: { id: newOrder.id },
                include: {
                    Customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            phone: true,
                            CustomerDetail: { select: { dbName: true, dbCategory: true } },
                        },
                    },
                    Vehicle: {
                        select: {
                            id: true,
                            vehicleName: true,
                            vehicleNumber: true,
                            VehicleType: { select: { name: true } },
                        },
                    },
                    DeliveryAddress: true,
                    OrderStatusType: true,
                    StockRecord: { select: { id: true, reason: true, changeInStock: true, productId: true } },
                    OrderItem: {
                        include: {
                            Product: {
                                select: {
                                    id: true,
                                    name: true,
                                    productCode: true,
                                    mrp: true,
                                    costPricePerCarton: true,
                                    costPricePerCartonWithGst: true,
                                    sellingPricePerCartonForDb: true,
                                    sellingPricePerCartonForDbWithGst: true,
                                    sellingPricePerCartonForRss: true,
                                    sellingPricePerCartonForRssWithGst: true,
                                },
                            },
                        },
                    },
                },
            });
        }, {
            timeout: 90000,
        });
        return res.status(201).json({ order: completeOrder });
    }
    catch (error) {
        const err = error;
        if (err.statusCode === 400) {
            return res.status(400).json({ message: err.message });
        }
        console.error("Error creating order:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
exports.createOrder = createOrder;
/**
 * Verify order for stock - Admin-only endpoint.
 * For orders created by sales officers or distributors (no stock deducted at creation),
 * admin can verify stock availability and deduct from stock batches.
 * Uses FIFO logic. Initial stock deduction happens only here, not in update/modification.
 *
 * Accepts optional body: { orderItems, customerId, vehicleId, orderStatusTypeId }
 * When orderItems is provided (e.g. from modify form), replaces order items with these before deducting.
 * When not provided, uses existing order items (e.g. from order detail "Verify Stock" button).
 */
const verifyOrderForStock = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { orderItems: bodyOrderItems, customerId: bodyCustomerId, vehicleId: bodyVehicleId, driverId: bodyDriverId, orderStatusTypeId: bodyOrderStatusTypeId, orderDate: bodyOrderDate, } = req.body;
        const currentUser = req.user;
        const adminId = currentUser?.id;
        // Note: `requireAdmin` middleware allows both `ADMIN` and `SUPER_ADMIN`.
        // Keep this controller check aligned, otherwise SUPER_ADMIN users can fail here.
        const isAdmin = currentUser?.userType === "ADMIN" || currentUser?.userType === "SUPER_ADMIN";
        if (!isAdmin || !adminId) {
            return res.status(403).json({ message: "Admin access required to verify order stock" });
        }
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            include: {
                OrderItem: {
                    include: { Product: true },
                },
                OrderStatusType: true,
            },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (existingOrder.orderStatusTypeId === COMPLETED_ORDER_STATUS_TYPE_ID) {
            return res.status(400).json({
                message: "Cannot verify stock for completed orders",
            });
        }
        if (existingOrder.isVerifiedByAdmin) {
            return res.status(400).json({
                message: "Order stock has already been verified and reserved",
            });
        }
        // Use form orderItems if provided, else existing DB order items
        const itemsToVerify = bodyOrderItems && bodyOrderItems.length > 0
            ? bodyOrderItems
            : (existingOrder.OrderItem ?? []).map((oi) => ({
                productId: oi.productId,
                quantity: oi.quantity,
            }));
        const filteredItems = itemsToVerify.filter((i) => i.quantity > 0);
        if (filteredItems.length === 0) {
            return res.status(400).json({ message: "Order has no items to verify" });
        }
        const customerIdToUse = bodyCustomerId ?? existingOrder.customerId;
        const vehicleIdToUse = bodyVehicleId !== undefined ? bodyVehicleId : existingOrder.vehicleId;
        const driverIdToUse = bodyDriverId !== undefined ? bodyDriverId : existingOrder.driverId;
        const orderStatusTypeIdToUse = bodyOrderStatusTypeId !== undefined ? bodyOrderStatusTypeId : existingOrder.orderStatusTypeId;
        const orderDateToUse = bodyOrderDate ? new Date(bodyOrderDate) : existingOrder.orderDate;
        if (driverIdToUse) {
            const driver = await prisma_1.prisma.user.findUnique({
                where: { id: driverIdToUse },
                select: { id: true, userType: true },
            });
            if (!driver) {
                return res.status(404).json({ message: "Driver not found" });
            }
            if (driver.userType !== "DRIVER") {
                return res.status(400).json({ message: "Selected user is not a driver" });
            }
        }
        const uniqueVerifyProductIds = [...new Set(filteredItems.map((i) => i.productId))];
        const verifyProductSelect = {
            id: true,
            name: true,
            gstPercentage: true,
            packetsPerCarton: true,
            costPricePerCarton: true,
            costPricePerPacket: true,
            sellingPricePerCartonForDb: true,
            sellingPricePerPacketForDb: true,
            sellingPricePerCartonForRss: true,
            sellingPricePerPacketForRss: true,
        };
        const [verifyProducts, verifyCustomer] = await Promise.all([
            prisma_1.prisma.product.findMany({
                where: { id: { in: uniqueVerifyProductIds } },
                select: { ...verifyProductSelect },
            }),
            prisma_1.prisma.user.findUnique({
                where: { id: customerIdToUse },
                select: { CustomerDetail: { select: { dbCategory: true } } },
            }),
        ]);
        if (verifyProducts.length !== uniqueVerifyProductIds.length) {
            const found = new Set(verifyProducts.map((p) => p.id));
            const missing = uniqueVerifyProductIds.filter((id) => !found.has(id));
            return res.status(404).json({
                message: `Product(s) not found: ${missing.join(", ")}`,
            });
        }
        const verifyDbCategory = (0, orderItemPriceSnapshot_1.resolveDbCategory)(verifyCustomer);
        const verifyPriceSnapshotByProductId = new Map(verifyProducts.map((p) => [p.id, (0, orderItemPriceSnapshot_1.buildOrderItemPriceSnapshot)(p, verifyDbCategory)]));
        const verifyProductById = new Map(verifyProducts.map((p) => [p.id, p]));
        // Validate stock availability
        for (const item of filteredItems) {
            const product = verifyProductById.get(item.productId);
            const stockBatches = await prisma_1.prisma.stockBatch.findMany({
                where: {
                    productId: item.productId,
                    stockQuantity: { gt: 0 },
                    // isArchived: false,
                },
            });
            const totalAvailableStock = stockBatches.reduce((sum, b) => sum + b.stockQuantity, 0);
            if (totalAvailableStock < item.quantity) {
                return res.status(400).json({
                    message: `Insufficient stock for product ${product?.name ?? item.productId}. Available: ${totalAvailableStock}, Required: ${item.quantity}`,
                });
            }
        }
        await prisma_1.prisma.$transaction(async (tx) => {
            // Update order metadata (including verification fields)
            await tx.order.update({
                where: { id: orderId },
                data: {
                    customerId: customerIdToUse,
                    vehicleId: vehicleIdToUse,
                    driverId: driverIdToUse,
                    orderStatusTypeId: orderStatusTypeIdToUse,
                    orderDate: orderDateToUse,
                    isVerifiedByAdmin: true,
                    verifiedByAdminId: adminId,
                    verifiedAt: new Date(),
                },
            });
            // Replace order items when form provided new ones
            if (bodyOrderItems && bodyOrderItems.length > 0) {
                await tx.orderItem.deleteMany({ where: { orderId } });
                const orderItemsData = filteredItems.map((item) => {
                    const snap = verifyPriceSnapshotByProductId.get(item.productId);
                    return {
                        orderId,
                        productId: item.productId,
                        quantity: item.quantity,
                        customerId: customerIdToUse,
                        orderCompleted: false,
                        orderDate: orderDateToUse,
                        ...snap,
                    };
                });
                await tx.orderItem.createMany({
                    data: orderItemsData,
                });
            }
            // Deduct stock (FIFO)
            const assignedRecordsData = [];
            for (const item of filteredItems) {
                const stockBatches = await tx.stockBatch.findMany({
                    where: {
                        productId: item.productId,
                        stockQuantity: { gt: 0 },
                        // isArchived: false,
                    },
                    orderBy: { arrivalDate: "asc" },
                });
                let remainingQuantity = item.quantity;
                for (const stockBatch of stockBatches) {
                    if (remainingQuantity <= 0)
                        break;
                    if (stockBatch.stockQuantity >= remainingQuantity) {
                        await tx.stockBatch.update({
                            where: { id: stockBatch.id },
                            data: { stockQuantity: stockBatch.stockQuantity - remainingQuantity },
                        });
                        assignedRecordsData.push({
                            productId: item.productId,
                            changeInStock: -remainingQuantity,
                            createdBy: adminId,
                            orderId,
                            stockBatchId: stockBatch.id,
                            reason: "ASSIGNED_TO_ORDER",
                        });
                        remainingQuantity = 0;
                    }
                    else {
                        await tx.stockBatch.update({
                            where: { id: stockBatch.id },
                            data: { stockQuantity: 0, isArchived: true },
                        });
                        assignedRecordsData.push({
                            productId: item.productId,
                            changeInStock: -stockBatch.stockQuantity,
                            createdBy: adminId,
                            orderId,
                            stockBatchId: stockBatch.id,
                            reason: "ASSIGNED_TO_ORDER",
                        });
                        remainingQuantity -= stockBatch.stockQuantity;
                    }
                }
            }
            if (assignedRecordsData.length > 0) {
                await tx.stockRecord.createMany({
                    data: assignedRecordsData.map((r) => ({
                        ...r,
                        ...(0, stockRecordChangeMeta_1.buildStockRecordChangeFields)({
                            changeInStock: r.changeInStock,
                            changeDate: new Date(),
                        }),
                    })),
                });
            }
            if (!bodyOrderItems || bodyOrderItems.length === 0) {
                await Promise.all(filteredItems.map((item) => {
                    const snap = verifyPriceSnapshotByProductId.get(item.productId);
                    return tx.orderItem.updateMany({
                        where: { orderId, productId: item.productId },
                        data: { ...snap },
                    });
                }));
            }
        }, { timeout: 90000 } // 90 seconds timeout
        );
        const completeOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            include: {
                Customer: { include: { CustomerDetail: { select: { dbName: true } } } },
                Vehicle: { include: { VehicleType: true } },
                DeliveryAddress: true,
                OrderStatusType: true,
                StockRecord: true,
                OrderItem: {
                    include: {
                        Product: true,
                        Customer: true,
                    },
                },
            },
        });
        res.status(200).json({
            message: "Order stock verified and reserved successfully",
            order: completeOrder,
        });
    }
    catch (error) {
        console.error("Error verifying order for stock:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.verifyOrderForStock = verifyOrderForStock;
// Create sales history (without stock operations)
// Bulk insert by admin: set isVerifiedByAdmin=true when creator is admin
const createSalesHistory = async (req, res) => {
    try {
        const { customerId, orderItems, vehicleId, orderDate, orderStatusTypeId, orderGeneratorId } = req.body;
        let isAdmin = false;
        let verifiedById = orderGeneratorId;
        const currentUser = req.user;
        if (currentUser) {
            isAdmin = currentUser.userType === "ADMIN";
            verifiedById = currentUser.id ?? orderGeneratorId;
        }
        else if (orderGeneratorId) {
            const creator = await prisma_1.prisma.user.findUnique({
                where: { id: orderGeneratorId },
                select: { userType: true },
            });
            isAdmin = creator?.userType === "ADMIN";
            verifiedById = orderGeneratorId;
        }
        if (orderStatusTypeId) {
            const statusType = await prisma_1.prisma.orderStatusType.findUnique({
                where: { id: orderStatusTypeId },
            });
            if (!statusType) {
                return res.status(404).json({ message: "Order status type not found" });
            }
        }
        //Comment it out if needed ===================================================
        // Normalize order date to start of day for comparison
        const normalizedOrderDate = orderDate ? new Date(orderDate) : new Date();
        normalizedOrderDate.setHours(0, 0, 0, 0);
        const nextDay = new Date(normalizedOrderDate);
        nextDay.setDate(nextDay.getDate() + 1);
        // Check if an order already exists with the same customerId and orderDate
        const existingOrder = await prisma_1.prisma.order.findFirst({
            where: {
                customerId,
                orderDate: {
                    gte: normalizedOrderDate,
                    lt: nextDay,
                },
            },
        });
        if (existingOrder) {
            return res.status(409).json({
                message: "An order already exists for this customer on the specified date"
            });
        }
        // Check if customer exists
        const customer = await prisma_1.prisma.user.findUnique({
            where: { id: customerId },
        });
        if (!customer) {
            return res.status(404).json({ message: "Customer not found" });
        }
        // Check if vehicle exists if provided
        if (vehicleId) {
            const vehicle = await prisma_1.prisma.vehicle.findUnique({
                where: { id: vehicleId },
            });
            if (!vehicle) {
                return res.status(404).json({ message: "Vehicle not found" });
            }
        }
        // Check if all products exist
        for (const item of orderItems) {
            const product = await prisma_1.prisma.product.findUnique({
                where: { id: item.productId },
            });
            if (!product) {
                return res
                    .status(404)
                    .json({ message: `Product with ID ${item.productId} not found` });
            }
        }
        //============================================================================
        // Create order and order items in a transaction (without stock operations)
        const order = await prisma_1.prisma.$transaction(async (tx) => {
            // Create the order
            const newOrder = await tx.order.create({
                data: {
                    customerId,
                    vehicleId,
                    orderDate: orderDate ? new Date(orderDate) : new Date(),
                    orderStatusTypeId: orderStatusTypeId || COMPLETED_ORDER_STATUS_TYPE_ID,
                    ...(isAdmin && verifiedById
                        ? {
                            isVerifiedByAdmin: true,
                            verifiedByAdminId: verifiedById,
                            verifiedAt: orderDate ? new Date(orderDate) : new Date(),
                        }
                        : {}),
                },
            });
            // Create order items (without stock updates)
            for (const item of orderItems) {
                await tx.orderItem.create({
                    data: {
                        orderId: newOrder.id,
                        productId: item.productId,
                        quantity: item.quantity,
                        customerId,
                        orderCompleted: true,
                        orderDate: orderDate ? new Date(orderDate) : new Date(),
                    },
                });
            }
            return newOrder;
        }, {
            timeout: 90000, // 90 seconds timeout
        });
        // Get the complete order with items
        const completeOrder = await prisma_1.prisma.order.findUnique({
            where: { id: order.id },
            include: {
                Customer: true,
                Vehicle: { include: { VehicleType: true } },
                OrderStatusType: true,
                OrderItem: {
                    include: {
                        Product: true,
                        Customer: true,
                    },
                },
            },
        });
        res.status(201).json({ order: completeOrder });
    }
    catch (error) {
        console.error("Error creating sales history:\n", error);
        res.status(500).json({ message: error });
    }
};
exports.createSalesHistory = createSalesHistory;
// Get all orders with pagination and filtering
const getOrders = async (req, res) => {
    try {
        const { page = 1, limit = 1000, orderStatusTypeId, customerId, startDate, endDate, } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        const where = {};
        if (orderStatusTypeId) {
            where.orderStatusTypeId = orderStatusTypeId;
        }
        else {
            where.orderStatusTypeId = { not: COMPLETED_ORDER_STATUS_TYPE_ID };
        }
        if (customerId) {
            where.customerId = customerId;
        }
        if (startDate || endDate) {
            where.orderDate = {};
            if (startDate) {
                where.orderDate.gte = new Date(startDate);
            }
            if (endDate) {
                where.orderDate.lte = new Date(endDate);
            }
        }
        // Hide distributor draft orders (self-service, not yet "Send to SS") from admin listing.
        where.NOT = {
            AND: [
                { isFinalizedByDistributor: false },
                { OrderCreator: { is: { userType: "CUSTOMER" } } },
            ],
        };
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: {
                    Customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            CustomerDetail: {
                                select: {
                                    dbName: true,
                                    dbCategory: true,
                                },
                            },
                        },
                    },
                    OrderStatusType: true,
                    Vehicle: {
                        select: {
                            vehicleNumber: true,
                            VehicleType: { select: { name: true } },
                        },
                    },
                    OrderItem: {
                        select: {
                            quantity: true,
                            productId: true,
                            schemeDiscountPercent: true,
                            pricingTier: true,
                            gstPercentage: true,
                            packetsPerCarton: true,
                            costPricePerCarton: true,
                            costPricePerPacket: true,
                            sellingPricePerCartonForDb: true,
                            sellingPricePerPacketForDb: true,
                            sellingPricePerCartonForRss: true,
                            sellingPricePerPacketForRss: true,
                            Product: {
                                select: {
                                    mrp: true,
                                    name: true,
                                    gstPercentage: true,
                                    packetsPerCarton: true,
                                    sellingPricePerCartonForRssWithGst: true,
                                    sellingPricePerCartonForRss: true,
                                    sellingPricePerPacketForRss: true,
                                    costPricePerCartonWithGst: true,
                                    costPricePerCarton: true,
                                    costPricePerPacket: true,
                                    sellingPricePerCartonForDbWithGst: true,
                                    sellingPricePerCartonForDb: true,
                                    sellingPricePerPacketForDb: true,
                                    Category: {
                                        select: {
                                            id: true,
                                            name: true,
                                            position: true,
                                        },
                                    },
                                },
                            },
                        },
                    },
                    OrderCreator: {
                        select: {
                            id: true,
                            name: true,
                            userType: true,
                        },
                    },
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching orders:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrders = getOrders;
/** Status types warehouse managers must never see (enforced server-side). */
const WAREHOUSE_MANAGER_HIDDEN_ORDER_STATUS_TYPE_IDS = [
    PENDING_ORDER_STATUS_TYPE_ID,
    MODIFYING_ORDER_STATUS_TYPE_ID,
    COMPLETED_ORDER_STATUS_TYPE_ID,
];
/** Warehouse orders page (board): only these OrderStatusType.name values. */
const WAREHOUSE_ORDERS_PAGE_STATUS_NAMES = ["FINALIZED", "PULLING", "LOADING", "LOADED"];
async function getWarehouseOrdersBoardAllowedStatusTypeIds() {
    const rows = await prisma_1.prisma.orderStatusType.findMany({
        where: { name: { in: [...WAREHOUSE_ORDERS_PAGE_STATUS_NAMES] } },
        select: { id: true },
    });
    return rows.map((r) => r.id);
}
const warehouseManagerOrdersListInclude = {
    Customer: {
        select: {
            id: true,
            name: true,
            email: true,
            CustomerDetail: {
                select: {
                    dbName: true,
                    dbCategory: true,
                },
            },
        },
    },
    OrderStatusType: true,
    Vehicle: {
        select: {
            vehicleNumber: true,
            VehicleType: { select: { name: true } },
        },
    },
    OrderItem: {
        select: {
            quantity: true,
            productId: true,
            Product: {
                select: {
                    mrp: true,
                    name: true,
                    sellingPricePerCartonForRssWithGst: true,
                    sellingPricePerCartonForRss: true,
                    costPricePerCartonWithGst: true,
                    costPricePerCarton: true,
                    sellingPricePerCartonForDbWithGst: true,
                    sellingPricePerCartonForDb: true,
                    Category: {
                        select: {
                            id: true,
                            name: true,
                            position: true,
                        },
                    },
                },
            },
        },
    },
    OrderCreator: {
        select: {
            id: true,
            name: true,
            userType: true,
        },
    },
};
/**
 * Orders for warehouse manager: excludes pending, modifying, and completed.
 * Optional query filters must not widen results into hidden statuses.
 */
const getOrdersForWarehouseManager = async (req, res) => {
    try {
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        const { page = 1, limit = 1000, orderStatusTypeId, customerId, startDate, endDate, } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        const where = {};
        if (orderStatusTypeId && typeof orderStatusTypeId === "string") {
            if (WAREHOUSE_MANAGER_HIDDEN_ORDER_STATUS_TYPE_IDS.includes(orderStatusTypeId)) {
                return res.status(400).json({
                    message: "This order status is not available in the warehouse manager list",
                });
            }
            where.orderStatusTypeId = orderStatusTypeId;
        }
        else {
            where.orderStatusTypeId = { notIn: WAREHOUSE_MANAGER_HIDDEN_ORDER_STATUS_TYPE_IDS };
        }
        if (customerId) {
            where.customerId = customerId;
        }
        if (startDate || endDate) {
            const orderDate = {};
            if (startDate) {
                orderDate.gte = new Date(startDate);
            }
            if (endDate) {
                orderDate.lte = new Date(endDate);
            }
            where.orderDate = orderDate;
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: warehouseManagerOrdersListInclude,
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching orders for warehouse manager:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrdersForWarehouseManager = getOrdersForWarehouseManager;
/**
 * Warehouse orders board: only Finalized, Pending, and Loading status types (by OrderStatusType.name).
 * Optional orderStatusTypeId must be one of those allowed IDs.
 */
const getWarehouseManagerOrdersForBoard = async (req, res) => {
    try {
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        const { page = 1, limit = 1000, orderStatusTypeId, customerId, startDate, endDate, } = req.query;
        const allowedIds = await getWarehouseOrdersBoardAllowedStatusTypeIds();
        if (allowedIds.length === 0) {
            console.warn("Warehouse orders board: no OrderStatusType rows for names", WAREHOUSE_ORDERS_PAGE_STATUS_NAMES.join(", "));
        }
        const skip = (Number(page) - 1) * Number(limit);
        if (allowedIds.length === 0) {
            return res.json({
                orders: [],
                pagination: {
                    currentPage: Number(page),
                    totalPages: 0,
                    totalItems: 0,
                    itemsPerPage: Number(limit),
                },
            });
        }
        const where = {
            orderStatusTypeId: { in: allowedIds },
        };
        if (orderStatusTypeId && typeof orderStatusTypeId === "string") {
            if (!allowedIds.includes(orderStatusTypeId)) {
                return res.status(400).json({
                    message: "This order status is not available on the warehouse orders board",
                });
            }
            where.orderStatusTypeId = orderStatusTypeId;
        }
        if (customerId) {
            where.customerId = customerId;
        }
        if (startDate || endDate) {
            const orderDate = {};
            if (startDate) {
                orderDate.gte = new Date(startDate);
            }
            if (endDate) {
                orderDate.lte = new Date(endDate);
            }
            where.orderDate = orderDate;
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: warehouseManagerOrdersListInclude,
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching warehouse manager orders board:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getWarehouseManagerOrdersForBoard = getWarehouseManagerOrdersForBoard;
// Get all orders for the logged-in sales officer (only orders from assigned distributors)
const getOrdersForSalesOfficer = async (req, res) => {
    try {
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        const salesOfficerId = user.id;
        const { page = 1, limit = 1000, orderStatusTypeId, customerId, startDate, endDate, } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        // Get distributor IDs assigned to this sales officer
        const assignments = await prisma_1.prisma.salesOfficerAssignment.findMany({
            where: { salesOfficerId },
            select: { distributorId: true },
        });
        const assignedDistributorIds = assignments.map((a) => a.distributorId);
        // No assigned distributors -> return empty result
        if (assignedDistributorIds.length === 0) {
            return res.json({
                orders: [],
                pagination: {
                    currentPage: Number(page),
                    totalPages: 0,
                    totalItems: 0,
                    itemsPerPage: Number(limit),
                },
            });
        }
        const where = {};
        if (orderStatusTypeId) {
            where.orderStatusTypeId = orderStatusTypeId;
        }
        else {
            // Default behavior mirrors `getOrders`: exclude completed orders.
            where.orderStatusTypeId = { not: COMPLETED_ORDER_STATUS_TYPE_ID };
        }
        // Always restrict to assigned distributors.
        where.customerId = { in: assignedDistributorIds };
        // If the caller requests a single customer, only honor it when it's assigned.
        if (customerId && assignedDistributorIds.includes(customerId)) {
            where.customerId = customerId;
        }
        if (startDate || endDate) {
            where.orderDate = {};
            if (startDate) {
                where.orderDate.gte = new Date(startDate);
            }
            if (endDate) {
                where.orderDate.lte = new Date(endDate);
            }
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: {
                    Customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            CustomerDetail: {
                                select: {
                                    dbName: true,
                                    dbCategory: true,
                                },
                            },
                        },
                    },
                    OrderStatusType: true,
                    Vehicle: {
                        select: {
                            vehicleNumber: true,
                            VehicleType: { select: { name: true } },
                        },
                    },
                    OrderItem: {
                        select: {
                            quantity: true,
                            productId: true,
                            Product: {
                                select: {
                                    mrp: true,
                                    name: true,
                                    sellingPricePerCartonForRssWithGst: true,
                                    sellingPricePerCartonForRss: true,
                                    costPricePerCartonWithGst: true,
                                    costPricePerCarton: true,
                                    sellingPricePerCartonForDbWithGst: true,
                                    sellingPricePerCartonForDb: true,
                                    Category: {
                                        select: {
                                            id: true,
                                            name: true,
                                            position: true,
                                        },
                                    },
                                },
                            },
                        },
                    },
                    OrderCreator: {
                        select: {
                            id: true,
                            name: true,
                            userType: true,
                        },
                    },
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching orders for sales officer:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrdersForSalesOfficer = getOrdersForSalesOfficer;
// Get sales history (completed orders only) with pagination and filtering
const getSalesHistory = async (req, res) => {
    try {
        const { page = 1, limit = 1000, customerId, startDate, endDate, deliveryStartDate, deliveryEndDate, } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        // Build where clause - filter by completed order status type
        const where = {
            orderStatusTypeId: COMPLETED_ORDER_STATUS_TYPE_ID,
        };
        if (customerId) {
            where.customerId = customerId;
        }
        // Interpret startDate/endDate as IST (start of day / end of day)
        if (startDate || endDate) {
            where.orderDate = {};
            if (startDate) {
                // Start of day IST (UTC+5:30)
                where.orderDate.gte = new Date(`${startDate}T00:00:00.000+05:30`);
            }
            if (endDate) {
                // End of day IST
                where.orderDate.lte = new Date(`${endDate}T23:59:59.999+05:30`);
            }
        }
        if (deliveryStartDate || deliveryEndDate) {
            where.deliveryDate = {};
            if (deliveryStartDate) {
                where.deliveryDate.gte = new Date(`${deliveryStartDate}T00:00:00.000+05:30`);
            }
            if (deliveryEndDate) {
                where.deliveryDate.lte = new Date(`${deliveryEndDate}T23:59:59.999+05:30`);
            }
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: {
                    Customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            CustomerDetail: {
                                select: {
                                    dbName: true,
                                    dbCategory: true,
                                },
                            },
                        },
                    },
                    OrderStatusType: true,
                    Vehicle: {
                        select: {
                            id: true,
                            vehicleName: true,
                            vehicleNumber: true,
                        },
                    },
                    OrderItem: {
                        select: {
                            quantity: true,
                            productId: true,
                            Product: {
                                select: {
                                    mrp: true,
                                    name: true,
                                    sellingPricePerCartonForRssWithGst: true,
                                    sellingPricePerCartonForRss: true,
                                    costPricePerCartonWithGst: true,
                                    costPricePerCarton: true,
                                    sellingPricePerCartonForDbWithGst: true,
                                    sellingPricePerCartonForDb: true,
                                },
                            },
                        },
                    },
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const ordersOut = await withSalesHistoryDriver(orders);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders: ordersOut,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching sales history:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getSalesHistory = getSalesHistory;
// Get sales history for the logged-in sales officer (only orders from assigned distributors)
const getSalesHistoryForSalesOfficer = async (req, res) => {
    try {
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        const salesOfficerId = user.id;
        const { page = 1, limit = 1000, customerId, startDate, endDate, deliveryStartDate, deliveryEndDate, } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        // Get distributor IDs assigned to this sales officer
        const assignments = await prisma_1.prisma.salesOfficerAssignment.findMany({
            where: { salesOfficerId },
            select: { distributorId: true },
        });
        const assignedDistributorIds = assignments.map((a) => a.distributorId);
        // No assigned distributors -> return empty result
        if (assignedDistributorIds.length === 0) {
            return res.json({
                orders: [],
                pagination: {
                    currentPage: Number(page),
                    totalPages: 0,
                    totalItems: 0,
                    itemsPerPage: Number(limit),
                },
            });
        }
        // Build where clause: completed order status type and customerId in assigned distributors
        const where = {
            orderStatusTypeId: COMPLETED_ORDER_STATUS_TYPE_ID,
            customerId: { in: assignedDistributorIds },
        };
        if (customerId && assignedDistributorIds.includes(customerId)) {
            where.customerId = customerId;
        }
        // Interpret startDate/endDate as IST (start of day / end of day)
        if (startDate || endDate) {
            where.orderDate = {};
            if (startDate) {
                where.orderDate.gte = new Date(`${startDate}T00:00:00.000+05:30`);
            }
            if (endDate) {
                where.orderDate.lte = new Date(`${endDate}T23:59:59.999+05:30`);
            }
        }
        if (deliveryStartDate || deliveryEndDate) {
            where.deliveryDate = {};
            if (deliveryStartDate) {
                where.deliveryDate.gte = new Date(`${deliveryStartDate}T00:00:00.000+05:30`);
            }
            if (deliveryEndDate) {
                where.deliveryDate.lte = new Date(`${deliveryEndDate}T23:59:59.999+05:30`);
            }
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: {
                    Customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                            CustomerDetail: {
                                select: {
                                    dbName: true,
                                    dbCategory: true,
                                },
                            },
                        },
                    },
                    OrderStatusType: true,
                    Vehicle: {
                        select: {
                            id: true,
                            vehicleName: true,
                            vehicleNumber: true,
                        },
                    },
                    OrderItem: {
                        select: {
                            quantity: true,
                            productId: true,
                            Product: {
                                select: {
                                    mrp: true,
                                    name: true,
                                    sellingPricePerCartonForRssWithGst: true,
                                    sellingPricePerCartonForRss: true,
                                    costPricePerCartonWithGst: true,
                                    costPricePerCarton: true,
                                    sellingPricePerCartonForDbWithGst: true,
                                    sellingPricePerCartonForDb: true,
                                },
                            },
                        },
                    },
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const ordersOut = await withSalesHistoryDriver(orders);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders: ordersOut,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching sales history for sales officer:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getSalesHistoryForSalesOfficer = getSalesHistoryForSalesOfficer;
// Get orders by driver ID with pagination
const getOrdersByDriverId = async (req, res) => {
    try {
        const { driverId } = req.params;
        const { page = 1, limit = 100, orderStatusTypeId } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        const where = {
            driverId,
        };
        if (orderStatusTypeId) {
            where.orderStatusTypeId = orderStatusTypeId;
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                include: {
                    Customer: true,
                    Vehicle: { include: { VehicleType: true } },
                    DeliveryAddress: true,
                    OrderStatusType: true,
                    OrderItem: {
                        include: {
                            Product: true,
                            Customer: true,
                        },
                    },
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching orders by driver ID:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrdersByDriverId = getOrdersByDriverId;
// Get order statistics
const getOrderStats = async (req, res) => {
    try {
        const [totalOrders, pendingOrders, completedOrders, totalRevenue] = await Promise.all([
            prisma_1.prisma.order.count(),
            prisma_1.prisma.order.count({ where: { orderStatusTypeId: PENDING_ORDER_STATUS_TYPE_ID } }),
            prisma_1.prisma.order.count({ where: { orderStatusTypeId: COMPLETED_ORDER_STATUS_TYPE_ID } }),
            prisma_1.prisma.order.aggregate({
                _sum: {
                    totalPrice: true,
                },
            }),
        ]);
        res.json({
            totalOrders,
            pendingOrders,
            completedOrders,
            totalRevenue: totalRevenue._sum.totalPrice || 0,
        });
    }
    catch (error) {
        console.error("Error fetching order statistics:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrderStats = getOrderStats;
function buildOrderDetailInclude(query) {
    const { includeCustomer = "true", includeVehicle = "true", includeDeliveryAddress = "true", includeOrderItems = "true", } = query;
    const include = {};
    if (includeCustomer === "true") {
        include.Customer = {
            include: {
                CustomerDetail: { select: { dbName: true, dbCategory: true } },
            },
        };
    }
    if (includeVehicle === "true") {
        include.Vehicle = { include: { VehicleType: true } };
    }
    if (includeDeliveryAddress === "true") {
        include.DeliveryAddress = true;
    }
    if (includeOrderItems === "true") {
        include.OrderItem = {
            include: {
                Product: {
                    select: {
                        id: true,
                        name: true,
                        productCode: true,
                        imageUrl: true,
                        mrp: true,
                        gstPercentage: true,
                        packetsPerCarton: true,
                        costPricePerCarton: true,
                        costPricePerPacket: true,
                        sellingPricePerCartonForDb: true,
                        sellingPricePerPacketForDb: true,
                        sellingPricePerCartonForRss: true,
                        sellingPricePerPacketForRss: true,
                        Category: {
                            select: {
                                id: true,
                                name: true,
                                position: true,
                            },
                        },
                        ForecastItem: true,
                    },
                },
            },
        };
    }
    include.OrderStatusType = true;
    include.StockRecord = { select: { id: true, reason: true } };
    return include;
}
// Get a single order by ID (with optional include filters)
const getOrderById = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { orderStatusTypeId } = req.query;
        const include = buildOrderDetailInclude(req.query);
        const where = {
            id: orderId,
        };
        if (orderStatusTypeId) {
            where.orderStatusTypeId = orderStatusTypeId;
        }
        const order = await prisma_1.prisma.order.findFirst({
            where,
            include,
        });
        res.json({ order });
    }
    catch (error) {
        console.error("Error fetching order by ID:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrderById = getOrderById;
/** Single order for warehouse manager; only statuses allowed on the warehouse orders board. */
const getWarehouseManagerOrderById = async (req, res) => {
    try {
        const { orderId } = req.params;
        const include = buildOrderDetailInclude(req.query);
        const order = await prisma_1.prisma.order.findFirst({
            where: { id: orderId },
            include,
        });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        const allowedIds = await getWarehouseOrdersBoardAllowedStatusTypeIds();
        if (!order.orderStatusTypeId ||
            !allowedIds.includes(order.orderStatusTypeId)) {
            return res.status(403).json({
                message: "This order is not available in the warehouse portal",
            });
        }
        res.json({ order });
    }
    catch (error) {
        console.error("Error fetching order for warehouse manager:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getWarehouseManagerOrderById = getWarehouseManagerOrderById;
// Get orders by original order ID (for tracking order modifications)
const getOrdersByOriginalOrderId = async (req, res) => {
    try {
        const { originalOrderId } = req.params;
        const { page = 1, limit = 10 } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where: { originalOrderId },
                skip,
                take: Number(limit),
                include: {
                    Customer: true,
                    Vehicle: { include: { VehicleType: true } },
                    DeliveryAddress: true,
                    OrderStatusType: true,
                    StockRecord: true,
                    OrderItem: {
                        include: {
                            Product: true,
                            Customer: true,
                        },
                    },
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where: { originalOrderId } }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching orders by original order ID:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrdersByOriginalOrderId = getOrdersByOriginalOrderId;
/**
 * Update the associated vehicle of an order.
 * PATCH body: { vehicleId: string | null } — null to remove vehicle assignment.
 */
const updateOrderVehicle = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { vehicleId } = req.body;
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (vehicleId !== null && vehicleId !== undefined) {
            const vehicle = await prisma_1.prisma.vehicle.findUnique({
                where: { id: vehicleId },
            });
            if (!vehicle) {
                return res.status(404).json({ message: "Vehicle not found" });
            }
        }
        const updatedOrder = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: { vehicleId: vehicleId ?? null },
            include: {
                Customer: {
                    select: {
                        id: true,
                    },
                },
                OrderStatusType: true,
                Vehicle: { select: { vehicleNumber: true } },
            },
        });
        res.status(200).json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error updating order vehicle:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderVehicle = updateOrderVehicle;
/**
 * Update the associated driver of an order.
 * PATCH body: { driverId: string | null } — null to remove driver assignment.
 * Only allows assigning users with userType DRIVER.
 */
const updateOrderDriver = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { driverId } = req.body;
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (driverId !== null && driverId !== undefined) {
            const driver = await prisma_1.prisma.user.findUnique({
                where: { id: driverId },
                select: { id: true, userType: true, name: true },
            });
            if (!driver) {
                return res.status(404).json({ message: "Driver not found" });
            }
            if (driver.userType !== "DRIVER") {
                return res.status(400).json({ message: "Selected user is not a driver" });
            }
        }
        const updatedOrder = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: { driverId: driverId ?? null },
            include: {
                Customer: {
                    select: {
                        id: true,
                    },
                },
                OrderStatusType: true,
                Vehicle: { select: { vehicleNumber: true } },
            },
        });
        res.status(200).json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error updating order driver:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderDriver = updateOrderDriver;
/**
 * Update the delivery date of an order.
 * PATCH body: { deliveryDate: string | null } — ISO date string, or null to clear.
 */
const updateOrderDeliveryDate = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { deliveryDate } = req.body;
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        const updatedOrder = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: {
                deliveryDate: deliveryDate === null || deliveryDate === undefined
                    ? null
                    : new Date(deliveryDate),
            },
            include: {
                Customer: {
                    select: {
                        id: true,
                    },
                },
                OrderStatusType: true,
                Vehicle: { select: { vehicleNumber: true } },
            },
        });
        //update the delivery date in order items table
        await prisma_1.prisma.orderItem.updateMany({
            where: { orderId },
            data: {
                deliveryDate: deliveryDate === null || deliveryDate === undefined ? null : new Date(deliveryDate),
            },
        });
        res.status(200).json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error updating order delivery date:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderDeliveryDate = updateOrderDeliveryDate;
/**
 * Apply discount (percentage 0–100) to a single order. Admin only.
 * PATCH body: { discountPercent: number }.
 * Discount applies to this order only; final amount is computed on the frontend from Total w.GST.
 */
const applyOrderDiscount = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { discountPercent } = req.body;
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        const updatedOrder = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: {
                // If admin sets 0%, treat it as \"no discount\" and clear the field.
                discountPercent: discountPercent === 0 ? null : discountPercent,
            },
        });
        res.status(200).json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error applying order discount:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.applyOrderDiscount = applyOrderDiscount;
/**
 * Update order status (orderStatusTypeId) only.
 * PATCH body: { orderStatusTypeId: string }.
 */
const updateOrderStatus = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { orderStatusTypeId } = req.body;
        const user = req.user;
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        const statusType = await prisma_1.prisma.orderStatusType.findUnique({
            where: { id: orderStatusTypeId },
        });
        if (!statusType) {
            return res.status(404).json({ message: "Order status type not found" });
        }
        if (user?.userType === "WAREHOUSE_MANAGER" &&
            !WAREHOUSE_ORDERS_PAGE_STATUS_NAMES.includes(statusType.name)) {
            return res.status(403).json({
                message: "Warehouse manager can only set Finalized, Pulling, Loading, or Loaded status",
            });
        }
        const orderInclude = {
            Customer: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    CustomerDetail: { select: { dbName: true, dbCategory: true } },
                },
            },
            OrderStatusType: true,
            Vehicle: { select: { vehicleNumber: true } },
            OrderItem: {
                select: {
                    quantity: true,
                    productId: true,
                    orderCompleted: true,
                    Product: {
                        select: {
                            mrp: true,
                            name: true,
                            sellingPricePerCartonForRssWithGst: true,
                            sellingPricePerCartonForRss: true,
                            costPricePerCartonWithGst: true,
                            costPricePerCarton: true,
                            sellingPricePerCartonForDbWithGst: true,
                            sellingPricePerCartonForDb: true,
                        },
                    },
                },
            },
        };
        const updatedOrder = await prisma_1.prisma.$transaction(async (tx) => {
            const order = await tx.order.update({
                where: { id: orderId },
                data: {
                    orderStatusTypeId,
                    completionDate: statusType.name === "COMPLETE" ? new Date() : null,
                },
                include: orderInclude,
            });
            switch (statusType.name) {
                case "COMPLETE":
                    await tx.orderItem.updateMany({
                        where: { orderId },
                        data: {
                            orderCompleted: true,
                        },
                    });
                    break;
                case "PENDING":
                case "MODIFYING":
                case "FINALIZED":
                case "PULLING":
                case "LOADING":
                case "LOADED":
                case "OUT_FOR_DELIVERY":
                case "REACHED_DESTINATION":
                case "UNLOADING":
                case "UNLOADED":
                case "VEHICLE_COMING_BACK":
                case "VEHICLE_CAME_BACK":
                default:
                    break;
            }
            return order;
        });
        res.status(200).json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error updating order status:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderStatus = updateOrderStatus;
/**
 * Update an order (metadata and/or line items with correct stock handling).
 * For MODIFICATION only - order must already be verified. Initial stock deduction is done via verify endpoint.
 *
 * Delta-based update: the request body only contains items that changed.
 * - quantity > 0  : upsert (update or add) — restore old stock for that product if it existed, then deduct new quantity.
 * - quantity === 0 : remove — restore old stock for that product and delete the order item.
 * - Items NOT in the request body are left completely untouched (no stock/item changes).
 */
const updateOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { orderStatusTypeId, customerId, vehicleId, driverId, orderUpdaterId, deliveryAddressId, orderItems, orderDate, } = req.body;
        const hasItemChanges = orderItems && orderItems.length > 0;
        if (hasItemChanges) {
            const productIds = orderItems.map((i) => i.productId);
            const uniqueProductIds = [...new Set(productIds)];
            if (uniqueProductIds.length !== productIds.length) {
                return res.status(400).json({ message: "Duplicate product IDs in order items" });
            }
            for (const item of orderItems) {
                if (!Number.isInteger(item.quantity) || item.quantity < 0) {
                    return res.status(400).json({ message: `Invalid quantity for product ${item.productId}` });
                }
            }
        }
        // --- Phase 1: All reads OUTSIDE the transaction ---
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                customerId: true,
                orderDate: true,
                orderStatusTypeId: true,
                isVerifiedByAdmin: true,
                OrderItem: { select: { productId: true, quantity: true } },
            },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (hasItemChanges && !existingOrder.isVerifiedByAdmin) {
            return res.status(400).json({
                message: "Order must be verified first. Use the verify endpoint to verify and deduct stock.",
            });
        }
        const effectiveStatusId = (orderStatusTypeId !== undefined && orderStatusTypeId !== null)
            ? orderStatusTypeId
            : existingOrder.orderStatusTypeId;
        const isCompleted = effectiveStatusId === COMPLETED_ORDER_STATUS_TYPE_ID;
        const createdBy = req.user
            ? req.user?.id ?? orderUpdaterId
            : orderUpdaterId;
        const effectiveOrderDate = orderDate ? new Date(orderDate) : existingOrder.orderDate;
        const customerIdToUse = customerId ?? existingOrder.customerId;
        // If a delivery address is provided, ensure it belongs to the (possibly updated) customer.
        if (deliveryAddressId) {
            const deliveryAddress = await prisma_1.prisma.deliveryAddress.findFirst({
                where: { id: deliveryAddressId, userId: customerIdToUse },
                select: { id: true },
            });
            if (!deliveryAddress) {
                return res.status(400).json({
                    message: "Delivery address not found for the selected customer",
                });
            }
        }
        if (driverId) {
            const driver = await prisma_1.prisma.user.findUnique({
                where: { id: driverId },
                select: { id: true, userType: true },
            });
            if (!driver) {
                return res.status(404).json({ message: "Driver not found" });
            }
            if (driver.userType !== "DRIVER") {
                return res.status(400).json({ message: "Selected user is not a driver" });
            }
        }
        // For metadata-only updates (no item changes), skip the heavy lifting
        if (!hasItemChanges) {
            const updateData = {};
            if (orderStatusTypeId !== undefined)
                updateData.orderStatusTypeId = orderStatusTypeId;
            if (customerId !== undefined)
                updateData.customerId = customerId;
            if (vehicleId !== undefined)
                updateData.vehicleId = vehicleId;
            if (driverId !== undefined)
                updateData.driverId = driverId;
            if (orderDate !== undefined)
                updateData.orderDate = effectiveOrderDate;
            if (deliveryAddressId !== undefined)
                updateData.deliveryAddressId = deliveryAddressId;
            if (Object.keys(updateData).length > 0) {
                const include = buildOrderDetailInclude({});
                const updatedOrder = await prisma_1.prisma.order.update({
                    where: { id: orderId },
                    data: updateData,
                    include,
                });
                return res.json({ order: updatedOrder });
            }
            const include = buildOrderDetailInclude({});
            const updatedOrder = await prisma_1.prisma.order.findUnique({
                where: { id: orderId },
                include,
            });
            return res.json({ order: updatedOrder });
        }
        // --- Delta logic: split items into removals (qty=0) and upserts (qty>0) ---
        const itemsToRemove = orderItems.filter((i) => i.quantity === 0);
        const itemsToUpsert = orderItems.filter((i) => i.quantity > 0);
        const changedProductIds = orderItems.map((i) => i.productId);
        const upsertProductIds = [...new Set(itemsToUpsert.map((i) => i.productId))];
        // Build a map of existing order items for the changed products
        const existingItemMap = new Map(existingOrder.OrderItem
            .filter((oi) => changedProductIds.includes(oi.productId))
            .map((oi) => [oi.productId, oi.quantity]));
        // After the update we need at least one order item remaining
        const unchangedItemCount = existingOrder.OrderItem.filter((oi) => !changedProductIds.includes(oi.productId)).length;
        if (unchangedItemCount + itemsToUpsert.length === 0) {
            return res.status(400).json({ message: "Cannot remove all items from an order" });
        }
        // --- Pre-fetch stock data only for changed products (parallel, outside tx) ---
        const [existingStockRecords, existingBatchesForRestore, freshBatchesForDeduction] = await Promise.all([
            prisma_1.prisma.stockRecord.findMany({
                where: {
                    orderId,
                    reason: "ASSIGNED_TO_ORDER",
                    productId: { in: changedProductIds },
                },
                select: { id: true, productId: true, changeInStock: true, stockBatchId: true },
            }),
            prisma_1.prisma.stockBatch.findMany({
                where: {
                    StockRecord: {
                        some: {
                            orderId,
                            reason: "ASSIGNED_TO_ORDER",
                            productId: { in: changedProductIds },
                        },
                    },
                },
            }),
            upsertProductIds.length > 0
                ? prisma_1.prisma.stockBatch.findMany({
                    where: {
                        productId: { in: upsertProductIds },
                        isArchived: false,
                    },
                    orderBy: { arrivalDate: "asc" },
                })
                : Promise.resolve([]),
        ]);
        // --- Phase 2: Pre-compute restore plan (only for changed products) ---
        const restoreBatchMap = new Map(existingBatchesForRestore.map((b) => [b.id, { ...b }]));
        const restorePlan = [];
        for (const record of existingStockRecords) {
            const batch = restoreBatchMap.get(record.stockBatchId);
            if (!batch)
                continue;
            const addBack = Math.abs(record.changeInStock);
            const newQty = batch.stockQuantity + addBack;
            restorePlan.push({
                batchId: batch.id,
                newQty,
                unarchive: batch.isArchived,
                productId: record.productId,
                addBack,
            });
            batch.stockQuantity = newQty;
            batch.isArchived = false;
        }
        // --- Phase 3: Pre-compute deduction plan (only for upsert items) ---
        const batchSnapshotMap = new Map();
        for (const b of freshBatchesForDeduction) {
            batchSnapshotMap.set(b.id, { id: b.id, productId: b.productId, stockQuantity: b.stockQuantity, isArchived: b.isArchived });
        }
        for (const plan of restorePlan) {
            const existing = batchSnapshotMap.get(plan.batchId);
            if (existing) {
                existing.stockQuantity = plan.newQty;
                existing.isArchived = false;
            }
            else {
                const restored = restoreBatchMap.get(plan.batchId);
                if (restored) {
                    batchSnapshotMap.set(plan.batchId, {
                        id: restored.id,
                        productId: restored.productId,
                        stockQuantity: plan.newQty,
                        isArchived: false,
                    });
                }
            }
        }
        const batchesByProduct = new Map();
        for (const b of freshBatchesForDeduction) {
            const snapshot = batchSnapshotMap.get(b.id);
            if (snapshot.stockQuantity <= 0 || snapshot.isArchived)
                continue;
            const arr = batchesByProduct.get(snapshot.productId) ?? [];
            arr.push({ id: snapshot.id, stockQuantity: snapshot.stockQuantity });
            batchesByProduct.set(snapshot.productId, arr);
        }
        for (const plan of restorePlan) {
            if (!batchesByProduct.has(plan.productId)) {
                batchesByProduct.set(plan.productId, []);
            }
            const arr = batchesByProduct.get(plan.productId);
            if (!arr.some((b) => b.id === plan.batchId)) {
                const snapshot = batchSnapshotMap.get(plan.batchId);
                if (snapshot && snapshot.stockQuantity > 0) {
                    arr.push({ id: snapshot.id, stockQuantity: snapshot.stockQuantity });
                }
            }
        }
        const deductionPlan = [];
        for (const item of itemsToUpsert) {
            const batches = batchesByProduct.get(item.productId) ?? [];
            const stockAvailable = batches.reduce((sum, b) => sum + b.stockQuantity, 0);
            if (stockAvailable < item.quantity) {
                return res.status(400).json({
                    message: `Insufficient stock for product ${item.productId}. Available: ${stockAvailable}, Required: ${item.quantity}`,
                });
            }
            let remaining = item.quantity;
            for (const batch of batches) {
                if (remaining <= 0)
                    break;
                if (batch.stockQuantity <= 0)
                    continue;
                const deduction = Math.min(batch.stockQuantity, remaining);
                const newQty = batch.stockQuantity - deduction;
                deductionPlan.push({
                    batchId: batch.id,
                    newQty,
                    archive: newQty === 0,
                    productId: item.productId,
                    deduction,
                });
                batch.stockQuantity = newQty;
                remaining -= deduction;
            }
        }
        // --- Phase 4: Transaction — writes only ---
        // customerIdToUse is derived above (possibly from incoming customerId)
        const updateOrderPriceSelect = {
            id: true,
            gstPercentage: true,
            packetsPerCarton: true,
            costPricePerCarton: true,
            costPricePerPacket: true,
            sellingPricePerCartonForDb: true,
            sellingPricePerPacketForDb: true,
            sellingPricePerCartonForRss: true,
            sellingPricePerPacketForRss: true,
        };
        let updateOrderPriceSnapshotByProductId = new Map();
        if (itemsToUpsert.length > 0 && upsertProductIds.length > 0) {
            const [updateOrderCustomer, updateOrderProducts] = await Promise.all([
                prisma_1.prisma.user.findUnique({
                    where: { id: customerIdToUse },
                    select: { CustomerDetail: { select: { dbCategory: true } } },
                }),
                prisma_1.prisma.product.findMany({
                    where: { id: { in: upsertProductIds } },
                    select: { ...updateOrderPriceSelect },
                }),
            ]);
            if (updateOrderProducts.length !== upsertProductIds.length) {
                return res.status(404).json({ message: "One or more products not found for order update" });
            }
            const updDbCategory = (0, orderItemPriceSnapshot_1.resolveDbCategory)(updateOrderCustomer);
            updateOrderPriceSnapshotByProductId = new Map(updateOrderProducts.map((p) => [p.id, (0, orderItemPriceSnapshot_1.buildOrderItemPriceSnapshot)(p, updDbCategory)]));
        }
        await prisma_1.prisma.$transaction(async (tx) => {
            const writeOps = [];
            // Update order metadata
            const updateData = {};
            if (orderStatusTypeId !== undefined)
                updateData.orderStatusTypeId = orderStatusTypeId;
            if (customerId !== undefined)
                updateData.customerId = customerId;
            if (vehicleId !== undefined)
                updateData.vehicleId = vehicleId;
            if (driverId !== undefined)
                updateData.driverId = driverId;
            if (orderDate !== undefined)
                updateData.orderDate = effectiveOrderDate;
            if (deliveryAddressId !== undefined)
                updateData.deliveryAddressId = deliveryAddressId;
            if (Object.keys(updateData).length > 0) {
                writeOps.push(tx.order.update({ where: { id: orderId }, data: updateData }));
            }
            // Restore stock batch updates (only for changed products)
            for (const plan of restorePlan) {
                writeOps.push(tx.stockBatch.update({
                    where: { id: plan.batchId },
                    data: {
                        stockQuantity: plan.newQty,
                        ...(plan.unarchive ? { isArchived: false } : {}),
                    },
                }));
            }
            // Deduction stock batch updates (only for upsert products)
            for (const plan of deductionPlan) {
                writeOps.push(tx.stockBatch.update({
                    where: { id: plan.batchId },
                    data: {
                        stockQuantity: plan.newQty,
                        ...(plan.archive ? { isArchived: true } : {}),
                    },
                }));
            }
            // Delete order items + stock records ONLY for changed products (not all)
            writeOps.push(tx.orderItem.deleteMany({
                where: { orderId, productId: { in: changedProductIds } },
            }));
            if (existingStockRecords.length > 0) {
                writeOps.push(tx.stockRecord.deleteMany({
                    // where: { orderId, reason: "ASSIGNED_TO_ORDER", productId: { in: changedProductIds } },
                    where: { orderId, productId: { in: changedProductIds } },
                }));
            }
            await Promise.all(writeOps);
            // Insert new order items for upsert products (qty > 0 only) and create stock records
            const insertOps = [];
            if (itemsToUpsert.length > 0) {
                insertOps.push(tx.orderItem.createMany({
                    data: itemsToUpsert.map((item) => {
                        const snap = updateOrderPriceSnapshotByProductId.get(item.productId);
                        return {
                            orderId,
                            productId: item.productId,
                            quantity: item.quantity,
                            customerId: customerIdToUse,
                            orderCompleted: isCompleted,
                            orderDate: effectiveOrderDate,
                            ...(snap ? { ...snap } : {}),
                        };
                    }),
                }));
            }
            // Also update orderDate on unchanged order items if orderDate changed
            if (orderDate !== undefined) {
                const unchangedProductIds = existingOrder.OrderItem
                    .filter((oi) => !changedProductIds.includes(oi.productId))
                    .map((oi) => oi.productId);
                if (unchangedProductIds.length > 0) {
                    insertOps.push(tx.orderItem.updateMany({
                        where: { orderId, productId: { in: unchangedProductIds } },
                        data: { orderDate: effectiveOrderDate },
                    }));
                }
            }
            if (deductionPlan.length > 0) {
                insertOps.push(tx.stockRecord.createMany({
                    data: deductionPlan.map((plan) => ({
                        productId: plan.productId,
                        changeInStock: -plan.deduction,
                        createdBy,
                        orderId,
                        stockBatchId: plan.batchId,
                        reason: "ASSIGNED_TO_ORDER",
                        ...(0, stockRecordChangeMeta_1.buildStockRecordChangeFields)({
                            changeInStock: -plan.deduction,
                            changeDate: effectiveOrderDate,
                        }),
                    })),
                }));
            }
            if (insertOps.length > 0) {
                await Promise.all(insertOps);
            }
        }, { timeout: 90000 });
        const include = buildOrderDetailInclude({});
        const updatedOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            include,
        });
        return res.json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error updating order:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrder = updateOrder;
/**
 * Distributor-only: replace line items on an unverified draft order (no stock / FIFO).
 * Separate from `updateOrder` so admin flows stay on PUT /:orderId without requiring distributor JWT there.
 */
const updateDistributorDraftOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        if (user.userType !== "CUSTOMER") {
            return res.status(403).json({ message: "Forbidden" });
        }
        const { orderItems, vehicleId, deliveryAddressId, orderDate, orderStatusTypeId, } = req.body;
        const productIds = orderItems.map((i) => i.productId);
        const uniqueProductIds = [...new Set(productIds)];
        if (uniqueProductIds.length !== productIds.length) {
            return res.status(400).json({ message: "Duplicate product IDs in order items" });
        }
        for (const item of orderItems) {
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
                return res.status(400).json({
                    message: "Each order item must have a positive quantity.",
                });
            }
        }
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                customerId: true,
                orderDate: true,
                orderStatusTypeId: true,
                isVerifiedByAdmin: true,
                isFinalizedByDistributor: true,
                orderCreatorId: true,
            },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (existingOrder.customerId !== user.id) {
            return res.status(403).json({ message: "Forbidden" });
        }
        if (existingOrder.orderCreatorId != null && existingOrder.orderCreatorId !== user.id) {
            return res.status(403).json({ message: "Forbidden" });
        }
        if (existingOrder.isVerifiedByAdmin) {
            return res.status(400).json({ message: "Verified orders cannot be edited here." });
        }
        if (existingOrder.isFinalizedByDistributor !== false) {
            return res.status(400).json({
                message: "Only draft orders awaiting submission can be edited.",
            });
        }
        const effectiveStatusId = orderStatusTypeId !== undefined && orderStatusTypeId !== null
            ? orderStatusTypeId
            : existingOrder.orderStatusTypeId;
        const isCompleted = effectiveStatusId === COMPLETED_ORDER_STATUS_TYPE_ID;
        const effectiveOrderDate = orderDate ? new Date(orderDate) : existingOrder.orderDate;
        const customerIdToUse = existingOrder.customerId;
        if (deliveryAddressId) {
            const deliveryAddress = await prisma_1.prisma.deliveryAddress.findFirst({
                where: { id: deliveryAddressId, userId: customerIdToUse },
                select: { id: true },
            });
            if (!deliveryAddress) {
                return res.status(400).json({
                    message: "Delivery address not found for the selected customer",
                });
            }
        }
        if (vehicleId) {
            const v = await prisma_1.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } });
            if (!v) {
                return res.status(404).json({ message: "Vehicle not found" });
            }
        }
        const draftProducts = await prisma_1.prisma.product.findMany({
            where: { id: { in: uniqueProductIds } },
            select: {
                id: true,
                name: true,
                productCode: true,
                isDiscontinued: true,
            },
        });
        if (draftProducts.length !== uniqueProductIds.length) {
            const found = new Set(draftProducts.map((p) => p.id));
            const missing = uniqueProductIds.filter((id) => !found.has(id));
            return res.status(404).json({ message: `Products not found: ${missing.join(", ")}` });
        }
        const discontinuedDraft = draftProducts.filter((p) => p.isDiscontinued === true);
        if (discontinuedDraft.length > 0) {
            const labels = discontinuedDraft.map((p) => `${p.name} (${p.productCode})`).join(", ");
            return res.status(400).json({
                message: `Discontinued products cannot be ordered: ${labels}`,
            });
        }
        await prisma_1.prisma.$transaction(async (tx) => {
            const updateData = {};
            if (orderStatusTypeId !== undefined)
                updateData.orderStatusTypeId = orderStatusTypeId;
            if (vehicleId !== undefined)
                updateData.vehicleId = vehicleId;
            if (orderDate !== undefined)
                updateData.orderDate = effectiveOrderDate;
            if (deliveryAddressId !== undefined)
                updateData.deliveryAddressId = deliveryAddressId;
            if (Object.keys(updateData).length > 0) {
                await tx.order.update({ where: { id: orderId }, data: updateData });
            }
            await tx.orderItem.deleteMany({ where: { orderId } });
            await tx.orderItem.createMany({
                data: orderItems.map((item) => ({
                    orderId,
                    productId: item.productId,
                    quantity: item.quantity,
                    customerId: customerIdToUse,
                    orderCompleted: isCompleted,
                    orderDate: effectiveOrderDate,
                })),
            });
        }, { timeout: 90000 });
        const includeDraft = buildOrderDetailInclude({});
        const updatedDraftOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            include: includeDraft,
        });
        return res.json({ order: updatedDraftOrder });
    }
    catch (error) {
        console.error("Error updating distributor draft order:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateDistributorDraftOrder = updateDistributorDraftOrder;
/**
 * Admin-only: replace line items on an order not yet verified by admin (no stock / FIFO).
 * Verified orders must use PUT /:orderId (`updateOrder`).
 */
const updateAdminUnverifiedOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const currentUser = req.user;
        const isAdmin = currentUser?.userType === "ADMIN" || currentUser?.userType === "SUPER_ADMIN";
        if (!isAdmin || !currentUser?.id) {
            return res.status(403).json({ message: "Admin access required" });
        }
        const { orderItems, vehicleId, driverId, deliveryAddressId, orderDate, orderStatusTypeId, customerId, } = req.body;
        const productIds = orderItems.map((i) => i.productId);
        const uniqueProductIds = [...new Set(productIds)];
        if (uniqueProductIds.length !== productIds.length) {
            return res.status(400).json({ message: "Duplicate product IDs in order items" });
        }
        for (const item of orderItems) {
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
                return res.status(400).json({
                    message: "Each order item must have a positive quantity.",
                });
            }
        }
        const existingOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                customerId: true,
                orderDate: true,
                orderStatusTypeId: true,
                isVerifiedByAdmin: true,
            },
        });
        if (!existingOrder) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (existingOrder.orderStatusTypeId === COMPLETED_ORDER_STATUS_TYPE_ID) {
            return res.status(400).json({
                message: "Cannot update line items for completed orders",
            });
        }
        if (existingOrder.isVerifiedByAdmin === true) {
            return res.status(400).json({
                message: "Order is already verified. Use PUT /orders/:orderId to modify line items with stock adjustments.",
            });
        }
        const effectiveStatusId = orderStatusTypeId !== undefined && orderStatusTypeId !== null
            ? orderStatusTypeId
            : existingOrder.orderStatusTypeId;
        const isCompleted = effectiveStatusId === COMPLETED_ORDER_STATUS_TYPE_ID;
        const effectiveOrderDate = orderDate ? new Date(orderDate) : existingOrder.orderDate;
        const customerIdToUse = customerId ?? existingOrder.customerId;
        if (customerId !== undefined) {
            const customer = await prisma_1.prisma.user.findUnique({
                where: { id: customerIdToUse },
                select: { id: true },
            });
            if (!customer) {
                return res.status(400).json({ message: "Customer not found" });
            }
        }
        if (deliveryAddressId) {
            const deliveryAddress = await prisma_1.prisma.deliveryAddress.findFirst({
                where: { id: deliveryAddressId, userId: customerIdToUse },
                select: { id: true },
            });
            if (!deliveryAddress) {
                return res.status(400).json({
                    message: "Delivery address not found for the selected customer",
                });
            }
        }
        if (vehicleId) {
            const v = await prisma_1.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } });
            if (!v) {
                return res.status(404).json({ message: "Vehicle not found" });
            }
        }
        if (driverId) {
            const driver = await prisma_1.prisma.user.findUnique({
                where: { id: driverId },
                select: { id: true, userType: true },
            });
            if (!driver) {
                return res.status(404).json({ message: "Driver not found" });
            }
            if (driver.userType !== "DRIVER") {
                return res.status(400).json({ message: "Selected user is not a driver" });
            }
        }
        const adminUnverifiedProducts = await prisma_1.prisma.product.findMany({
            where: { id: { in: uniqueProductIds } },
            select: {
                id: true,
                name: true,
                productCode: true,
                isDiscontinued: true,
            },
        });
        if (adminUnverifiedProducts.length !== uniqueProductIds.length) {
            const found = new Set(adminUnverifiedProducts.map((p) => p.id));
            const missing = uniqueProductIds.filter((id) => !found.has(id));
            return res.status(404).json({ message: `Products not found: ${missing.join(", ")}` });
        }
        const discontinuedAdmin = adminUnverifiedProducts.filter((p) => p.isDiscontinued === true);
        if (discontinuedAdmin.length > 0) {
            const labels = discontinuedAdmin.map((p) => `${p.name} (${p.productCode})`).join(", ");
            return res.status(400).json({
                message: `Discontinued products cannot be ordered: ${labels}`,
            });
        }
        await prisma_1.prisma.$transaction(async (tx) => {
            const updateData = {};
            if (orderStatusTypeId !== undefined)
                updateData.orderStatusTypeId = orderStatusTypeId;
            if (vehicleId !== undefined)
                updateData.vehicleId = vehicleId;
            if (driverId !== undefined)
                updateData.driverId = driverId;
            if (orderDate !== undefined)
                updateData.orderDate = effectiveOrderDate;
            if (deliveryAddressId !== undefined)
                updateData.deliveryAddressId = deliveryAddressId;
            if (customerId !== undefined)
                updateData.customerId = customerIdToUse;
            if (Object.keys(updateData).length > 0) {
                await tx.order.update({ where: { id: orderId }, data: updateData });
            }
            await tx.orderItem.deleteMany({ where: { orderId } });
            await tx.orderItem.createMany({
                data: orderItems.map((item) => ({
                    orderId,
                    productId: item.productId,
                    quantity: item.quantity,
                    customerId: customerIdToUse,
                    orderCompleted: isCompleted,
                    orderDate: effectiveOrderDate,
                })),
            });
        }, { timeout: 90000 });
        const includeAdminUnverified = buildOrderDetailInclude({});
        const updatedOrder = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            include: includeAdminUnverified,
        });
        return res.json({ order: updatedOrder });
    }
    catch (error) {
        console.error("Error updating admin unverified order:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateAdminUnverifiedOrder = updateAdminUnverifiedOrder;
/** Distributor-only: mark draft order as finalized ("Send to SS") so admin can see it. */
const finalizeDistributorOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        if (user.userType !== "CUSTOMER") {
            return res.status(403).json({ message: "Forbidden" });
        }
        const order = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                customerId: true,
                orderCreatorId: true,
                isFinalizedByDistributor: true,
            },
        });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (order.customerId !== user.id) {
            return res.status(403).json({ message: "Forbidden" });
        }
        if (order.orderCreatorId != null && order.orderCreatorId !== user.id) {
            return res.status(403).json({ message: "Forbidden" });
        }
        if (order.isFinalizedByDistributor !== false) {
            return res.status(400).json({
                message: "Order is already finalized or not awaiting distributor submission.",
            });
        }
        const include = buildOrderDetailInclude({});
        const updated = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: { isFinalizedByDistributor: true },
            include,
        });
        return res.json({ order: updated });
    }
    catch (error) {
        console.error("Error finalizing distributor order:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
exports.finalizeDistributorOrder = finalizeDistributorOrder;
// Get orders by distributor ID with minimal info (no order details)
const getOrdersByDistributorId = async (req, res) => {
    try {
        const { distributorId } = req.params;
        const { page = 1, limit = 1000, orderStatusTypeId, startDate, endDate } = req.query;
        const skip = (Number(page) - 1) * Number(limit);
        const where = {
            customerId: distributorId,
        };
        if (orderStatusTypeId) {
            where.orderStatusTypeId = orderStatusTypeId;
        }
        // Optional date range filter (inclusive). Expect ISO strings; ignore invalid values.
        const start = typeof startDate === "string" ? new Date(startDate) : null;
        const end = typeof endDate === "string" ? new Date(endDate) : null;
        if ((start && !Number.isNaN(start.getTime())) || (end && !Number.isNaN(end.getTime()))) {
            where.orderDate = {
                ...(start && !Number.isNaN(start.getTime()) ? { gte: start } : {}),
                ...(end && !Number.isNaN(end.getTime()) ? { lte: end } : {}),
            };
        }
        const [orders, total] = await Promise.all([
            prisma_1.prisma.order.findMany({
                where,
                skip,
                take: Number(limit),
                select: {
                    id: true,
                    customeOrderId: true,
                    totalPrice: true,
                    orderDate: true,
                    status: true,
                    orderStatusTypeId: true,
                    customerId: true,
                    vehicleId: true,
                    deliveryAddressId: true,
                    driverId: true,
                    createdAt: true,
                    updatedAt: true,
                    isFinalizedByDistributor: true,
                    Customer: {
                        select: {
                            id: true,
                            name: true,
                            email: true,
                        },
                    },
                    Vehicle: {
                        select: {
                            id: true,
                            vehicleName: true,
                            vehicleNumber: true,
                            VehicleType: { select: { id: true, name: true } },
                        },
                    },
                    OrderStatusType: true,
                },
                orderBy: {
                    orderDate: "desc",
                },
            }),
            prisma_1.prisma.order.count({ where }),
        ]);
        const totalPages = Math.ceil(total / Number(limit));
        res.json({
            orders,
            pagination: {
                currentPage: Number(page),
                totalPages,
                totalItems: total,
                itemsPerPage: Number(limit),
            },
        });
    }
    catch (error) {
        console.error("Error fetching orders by distributor ID:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrdersByDistributorId = getOrdersByDistributorId;
/** Shared deletion: restore stock when not completed, then remove records and order. */
async function deleteOrderWithStockCleanup(orderId, orderStatusTypeId) {
    const shouldRestoreStock = orderStatusTypeId !== COMPLETED_ORDER_STATUS_TYPE_ID;
    await prisma_1.prisma.$transaction(async (tx) => {
        if (shouldRestoreStock) {
            const toRestore = await tx.stockRecord.findMany({
                where: {
                    orderId,
                    reason: "ASSIGNED_TO_ORDER",
                },
            });
            for (const record of toRestore) {
                if (!record.stockBatchId)
                    continue;
                const batch = await tx.stockBatch.findUnique({
                    where: { id: record.stockBatchId },
                });
                if (!batch)
                    continue;
                const addBack = Math.abs(record.changeInStock);
                const newBatchQty = batch.stockQuantity + addBack;
                await tx.stockBatch.update({
                    where: { id: record.stockBatchId },
                    data: {
                        stockQuantity: newBatchQty,
                        ...(batch.isArchived ? { isArchived: false } : {}),
                    },
                });
            }
        }
        await tx.stockRecord.deleteMany({
            where: {
                orderId,
            },
        });
        await tx.orderItem.deleteMany({
            where: { orderId },
        });
        await tx.order.delete({
            where: { id: orderId },
        });
    }, {
        timeout: 90000,
    });
}
// Delete an order
const deleteOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            include: {
                OrderItem: true,
            },
        });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        await deleteOrderWithStockCleanup(orderId, order.orderStatusTypeId);
        res.json({ message: "Order deleted successfully" });
    }
    catch (error) {
        console.error("Error deleting order:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.deleteOrder = deleteOrder;
/** Distributor-only: delete own unfinalized draft (no admin middleware). */
const deleteDistributorDraftOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const user = req.user;
        if (!user?.id) {
            return res.status(401).json({ message: "Authentication required" });
        }
        if (user.userType !== "CUSTOMER") {
            return res.status(403).json({ message: "Forbidden" });
        }
        const order = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                customerId: true,
                orderCreatorId: true,
                isFinalizedByDistributor: true,
                isVerifiedByAdmin: true,
                orderStatusTypeId: true,
            },
        });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (order.customerId !== user.id) {
            return res.status(403).json({ message: "Forbidden" });
        }
        if (order.orderCreatorId != null && order.orderCreatorId !== user.id) {
            return res.status(403).json({ message: "Forbidden" });
        }
        if (order.isFinalizedByDistributor !== false) {
            return res.status(400).json({
                message: "Only draft orders that have not been sent to SS can be deleted.",
            });
        }
        if (order.isVerifiedByAdmin) {
            return res.status(400).json({ message: "Verified orders cannot be deleted here." });
        }
        await deleteOrderWithStockCleanup(orderId, order.orderStatusTypeId);
        res.json({ message: "Order deleted successfully" });
    }
    catch (error) {
        console.error("Error deleting distributor draft order:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.deleteDistributorDraftOrder = deleteDistributorDraftOrder;
/**
 * GET /api/orders/:orderId/schemes
 * Fetches active product schemes for all items in the order.
 * Open orders use today's date (matches product "Active" scheme UI).
 * Completed orders use the order date for historical accuracy.
 */
const getOrderSchemes = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await prisma_1.prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                orderDate: true,
                orderStatusTypeId: true,
                OrderItem: {
                    select: {
                        id: true,
                        productId: true,
                        quantity: true,
                    },
                },
            },
        });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        const isCompleted = order.orderStatusTypeId === COMPLETED_ORDER_STATUS_TYPE_ID;
        const schemeReferenceDate = isCompleted ? order.orderDate : new Date();
        const productIds = order.OrderItem.map((item) => item.productId);
        const activeSchemes = await prisma_1.prisma.productScheme.findMany({
            where: {
                productId: { in: productIds },
                isActive: true,
                startDate: { lte: schemeReferenceDate },
                endDate: { gte: schemeReferenceDate },
            },
            orderBy: { createdAt: "desc" },
        });
        const schemesByProductId = {};
        for (const scheme of activeSchemes) {
            if (!schemesByProductId[scheme.productId]) {
                schemesByProductId[scheme.productId] = scheme;
            }
        }
        const getEffectivePercentage = (scheme, cbCount) => {
            const slabs = [
                { minCb: scheme.slab1MinCb, maxCb: scheme.slab1MaxCb, percent: scheme.slab1Percent },
                { minCb: scheme.slab2MinCb, maxCb: scheme.slab2MaxCb, percent: scheme.slab2Percent },
                { minCb: scheme.slab3MinCb, maxCb: scheme.slab3MaxCb, percent: scheme.slab3Percent },
                { minCb: scheme.slab4MinCb, maxCb: scheme.slab4MaxCb, percent: scheme.slab4Percent },
            ]
                .filter((s) => s.minCb !== null && s.minCb !== undefined &&
                s.maxCb !== null && s.maxCb !== undefined &&
                s.percent !== null && s.percent !== undefined)
                .sort((a, b) => a.minCb - b.minCb);
            if (slabs.length === 0)
                return scheme.schemePercentage ?? 0;
            const match = slabs.find((s) => cbCount >= s.minCb && cbCount <= s.maxCb);
            if (match)
                return match.percent;
            const first = slabs[0];
            const last = slabs[slabs.length - 1];
            // Do not apply scheme when order quantity is below the first slab minimum.
            if (cbCount < first.minCb)
                return 0;
            if (cbCount > last.maxCb)
                return last.percent;
            return 0;
        };
        const result = order.OrderItem.map((item) => {
            const scheme = schemesByProductId[item.productId] ?? null;
            return {
                orderItemId: item.id,
                productId: item.productId,
                quantity: item.quantity,
                scheme: scheme
                    ? {
                        id: scheme.id,
                        schemePercentage: scheme.schemePercentage,
                        effectivePercentage: getEffectivePercentage(scheme, item.quantity),
                        startDate: scheme.startDate,
                        endDate: scheme.endDate,
                        slab1MinCb: scheme.slab1MinCb, slab1MaxCb: scheme.slab1MaxCb, slab1Percent: scheme.slab1Percent,
                        slab2MinCb: scheme.slab2MinCb, slab2MaxCb: scheme.slab2MaxCb, slab2Percent: scheme.slab2Percent,
                        slab3MinCb: scheme.slab3MinCb, slab3MaxCb: scheme.slab3MaxCb, slab3Percent: scheme.slab3Percent,
                        slab4MinCb: scheme.slab4MinCb, slab4MaxCb: scheme.slab4MaxCb, slab4Percent: scheme.slab4Percent,
                    }
                    : null,
            };
        });
        res.json({ schemes: result });
    }
    catch (error) {
        console.error("Error fetching order schemes:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getOrderSchemes = getOrderSchemes;
/**
 * PATCH /api/orders/:orderId/items/:itemId/scheme-discount
 * Body: { schemeDiscountPercent: number }
 * Stores the applied scheme discount percentage on the order item.
 */
const applyItemSchemeDiscount = async (req, res) => {
    try {
        const { orderId, itemId } = req.params;
        const { schemeDiscountPercent } = req.body;
        const item = await prisma_1.prisma.orderItem.findFirst({
            where: { id: itemId, orderId },
        });
        if (!item) {
            return res.status(404).json({ message: "Order item not found" });
        }
        const updated = await prisma_1.prisma.orderItem.update({
            where: { id: itemId },
            data: {
                schemeDiscountPercent: schemeDiscountPercent === 0 ? null : schemeDiscountPercent,
            },
        });
        res.json({ orderItem: updated });
    }
    catch (error) {
        console.error("Error applying item scheme discount:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.applyItemSchemeDiscount = applyItemSchemeDiscount;
/**
 * PATCH /api/orders/:orderId/cash-discount
 * Body: { cashDiscountPercent: number } — must be 0, 0.5, or 1
 */
const applyCashDiscount = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { cashDiscountPercent } = req.body;
        if (![0, 0.5, 1].includes(cashDiscountPercent)) {
            return res.status(400).json({ message: "Cash discount must be 0, 0.5, or 1" });
        }
        const order = await prisma_1.prisma.order.findUnique({ where: { id: orderId } });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        const updated = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: {
                cashDiscountPercent: cashDiscountPercent === 0 ? null : cashDiscountPercent,
            },
        });
        res.json({ order: updated });
    }
    catch (error) {
        console.error("Error applying cash discount:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.applyCashDiscount = applyCashDiscount;
/**
 * PATCH /api/orders/:orderId/ledger-balance
 * Body: { ledgerBalance: number | null } — finite number (positive adds, negative subtracts from invoice base); null clears.
 */
const applyLedgerBalance = async (req, res) => {
    try {
        const { orderId } = req.params;
        const body = req.body;
        if (body.ledgerBalance !== null &&
            body.ledgerBalance !== undefined &&
            (typeof body.ledgerBalance !== "number" || !Number.isFinite(body.ledgerBalance))) {
            return res.status(400).json({ message: "ledgerBalance must be a finite number or null" });
        }
        const order = await prisma_1.prisma.order.findUnique({ where: { id: orderId } });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        const value = body.ledgerBalance === null || body.ledgerBalance === undefined ? null : body.ledgerBalance;
        const updated = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: { ledgerBalance: value },
        });
        res.json({ order: updated });
    }
    catch (error) {
        console.error("Error applying ledger balance:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.applyLedgerBalance = applyLedgerBalance;
/**
 * PATCH /api/orders/:orderId/narration
 * Admin only. Body: { narration: string | null } — null or empty string clears.
 */
const updateOrderNarration = async (req, res) => {
    try {
        const { orderId } = req.params;
        const body = req.body;
        const order = await prisma_1.prisma.order.findUnique({ where: { id: orderId } });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        const raw = body.narration;
        const value = raw === null || raw === undefined
            ? null
            : raw.trim() === ""
                ? null
                : raw.trim();
        const updated = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: { narration: value },
        });
        res.json({ order: updated });
    }
    catch (error) {
        console.error("Error updating order narration:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderNarration = updateOrderNarration;
/**
 * PATCH /api/orders/:orderId/receiving-status
 * Admin only. Body: { receivingStatus: "PENDING" | "RECEIVED" }
 * Only allowed for completed sales-history orders.
 */
const updateOrderReceivingStatus = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { receivingStatus } = req.body;
        const order = await prisma_1.prisma.order.findUnique({ where: { id: orderId } });
        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }
        if (order.orderStatusTypeId !== COMPLETED_ORDER_STATUS_TYPE_ID) {
            return res.status(400).json({
                message: "Receiving status can only be updated for completed sales history orders",
            });
        }
        const updated = await prisma_1.prisma.order.update({
            where: { id: orderId },
            data: { receivingStatus },
        });
        res.json({ order: updated });
    }
    catch (error) {
        console.error("Error updating order receiving status:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateOrderReceivingStatus = updateOrderReceivingStatus;
//# sourceMappingURL=order.controller.js.map